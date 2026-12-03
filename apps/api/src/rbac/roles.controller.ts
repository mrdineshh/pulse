import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Query,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ORG_WIDE_ROLE_NAMES, SYSTEM_ROLE_NAMES } from '@taskapp/shared-types';
import { AccessService } from '../common/access.service';
import { ManagerSyncService } from '../common/manager-sync.service';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CreateRoleDto, UpdateRoleDto, AssignRoleDto } from './dto/rbac.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { AccessLogService } from './access-log.service';

/** Roles & Permissions — the RBAC configuration surface (docs/04-API-SPEC.md §4). */
@ApiTags('rbac')
@Controller()
export class RolesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly managerSync: ManagerSyncService,
    private readonly access: AccessService,
    private readonly accessLog: AccessLogService,
  ) {}

  /** Admin: the history of who changed whose access. */
  @Get('access-log')
  @RequirePermission('role.manage')
  async accessHistory(@Query('user_id') userId?: string, @Query('limit') limit?: string) {
    const rows = await this.prisma.accessChangeLog.findMany({
      where: userId ? { targetId: userId } : {},
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(limit) || 200, 500),
    });
    return rows.map((r) => ({ id: r.id, actor_name: r.actorName, target_id: r.targetId, target_name: r.targetName, action: r.action, detail: r.detail, created_at: r.createdAt }));
  }

  @Get('roles')
  @RequirePermission('role.manage')
  async list() {
    const roles = await this.prisma.role.findMany({
      include: { permissions: { include: { permission: true } } },
    });
    return roles.map(this.toDto);
  }

  @Get('roles/:id')
  @RequirePermission('role.manage')
  async get(@Param('id') id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: { permissions: { include: { permission: true } } },
    });
    if (!role) throw new NotFoundException('Role not found');
    return this.toDto(role);
  }

  @Post('roles')
  @RequirePermission('role.manage')
  async create(@Body() dto: CreateRoleDto) {
    const clash = await this.prisma.role.findFirst({ where: { name: { equals: dto.name.trim(), mode: 'insensitive' }, departmentId: dto.department_id ?? null } });
    if (clash) throw new BadRequestException(`A role named "${dto.name}" already exists.`);
    const role = await this.prisma.role.create({
      data: {
        name: dto.name.trim(),
        description: dto.description,
        departmentId: dto.department_id ?? null,
      },
    });
    if (dto.permission_keys?.length) {
      await this.setPermissions(role.id, dto.permission_keys);
    }
    return this.get(role.id);
  }

  @Patch('roles/:id')
  @RequirePermission('role.manage')
  async update(@Param('id') id: string, @Body() dto: UpdateRoleDto) {
    const existing = await this.prisma.role.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Role not found');
    const isSystem = (SYSTEM_ROLE_NAMES as readonly string[]).includes(existing.name);
    if (isSystem && dto.name && dto.name !== existing.name) {
      throw new BadRequestException('System roles cannot be renamed.');
    }
    // The Admin role must always keep every permission, or the org could lock itself out.
    if (existing.name === 'Admin' && dto.permission_keys) {
      throw new BadRequestException('The Admin role always has every permission and cannot be edited.');
    }
    // a Viewer only looks: what the role may do is fixed
    if (existing.name === 'Viewer' && (dto.permission_keys || dto.department_id !== undefined)) {
      throw new BadRequestException('The Viewer role only looks, so what it may do cannot be changed.');
    }

    await this.prisma.role.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description,
        departmentId: dto.department_id === undefined ? undefined : dto.department_id,
      },
    });
    if (dto.permission_keys) {
      await this.setPermissions(id, dto.permission_keys);
    }
    return this.get(id);
  }

  @Delete('roles/:id')
  @RequirePermission('role.manage')
  async remove(@Param('id') id: string) {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) throw new NotFoundException('Role not found');
    if (role.isSystemRole || (SYSTEM_ROLE_NAMES as readonly string[]).includes(role.name)) {
      throw new BadRequestException('System roles (Admin, Management, Viewer, Head, Manager, Employee) cannot be deleted.');
    }
    const inUse = await this.prisma.userRole.count({ where: { roleId: id } });
    if (inUse > 0) {
      throw new BadRequestException(`This role is assigned to ${inUse} user(s). Reassign them before deleting it.`);
    }
    await this.prisma.role.delete({ where: { id } });
    return { success: true };
  }

  @Get('permissions')
  @RequirePermission('role.manage')
  async listPermissions() {
    return this.prisma.permission.findMany({ orderBy: { key: 'asc' } });
  }

  @Post('users/:id/roles')
  @RequirePermission('role.manage')
  async assignToUser(@CurrentUser() caller: AccessTokenPayload, @Param('id') userId: string, @Body() dto: AssignRoleDto) {
    const role = await this.prisma.role.findUnique({ where: { id: dto.role_id } });
    if (!role) throw new NotFoundException('Role not found');

    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { primaryDepartmentId: true } });
    if (!user) throw new NotFoundException('User not found');

    // Admin and Management are genuinely org-wide: no department override. Every other role is
    // scoped to the given department, defaulting to the user's own.
    const departmentOverride =
      role.departmentId === null && (ORG_WIDE_ROLE_NAMES as readonly string[]).includes(role.name)
        ? null
        : (dto.department_id ?? user.primaryDepartmentId);

    const userRole = await this.access.addRole(userId, dto.role_id, departmentOverride);

    // A person can hold any number of roles (including all five); permissions are the union of them.
    const deptForLog = departmentOverride ? (await this.prisma.department.findUnique({ where: { id: departmentOverride }, select: { name: true } }))?.name : null;
    await this.accessLog.record(caller.sub, userId, 'role_assigned', `${role.name}${deptForLog ? ` in ${deptForLog}` : ' (organisation-wide)'}`);

    // Stamp the user's role_changed_at so the frontend can detect a stale session
    // and prompt a re-login to pick up the new permissions in the JWT.
    await this.prisma.user.update({
      where: { id: userId },
      data: { updatedAt: new Date() },
    }).catch(() => {});

    // Notify the affected user of their new role.
    const department = departmentOverride
      ? await this.prisma.department.findUnique({ where: { id: departmentOverride }, select: { name: true } })
      : null;
    await this.notifications
      .notify(userId, 'role_assigned', {
        roleName: role.name,
        departmentName: department?.name ?? null,
      })
      .catch(() => {});

    await this.managerSync.sync();
    return userRole;
  }

  @Delete('users/:id/roles/:roleId')
  @RequirePermission('role.manage')
  async removeFromUser(
    @CurrentUser() caller: AccessTokenPayload,
    @Param('id') userId: string,
    @Param('roleId') roleId: string,
    @Query('department_id') departmentId?: string,
  ) {
    const target = await this.prisma.role.findUnique({ where: { id: roleId }, select: { name: true } });
    if (target?.name === 'Employee') {
      throw new BadRequestException('Everyone keeps the Employee role; add or remove the other roles instead.');
    }
    if (target?.name === 'Admin') {
      if (caller.sub === userId) throw new BadRequestException('You cannot remove your own Admin role.');
      const otherAdmins = await this.prisma.user.count({
        where: { isActive: true, id: { not: userId }, roles: { some: { role: { name: 'Admin' } } } },
      });
      if (otherAdmins === 0) throw new BadRequestException('You cannot remove the Admin role from the last active Admin.');
    }
    // With ?department_id= only that department's assignment goes; without it the role is removed everywhere.
    await this.access.removeRole(userId, roleId, departmentId);
    await this.accessLog.record(caller.sub, userId, 'role_removed', `${target?.name ?? 'A role'}${departmentId ? ' in one department' : ' everywhere'}`);
    await this.managerSync.sync();

    // Notify the affected user that their role was revoked.
    const revokedRole = await this.prisma.role.findUnique({ where: { id: roleId }, select: { name: true } }).catch(() => null);
    if (revokedRole) {
      await this.notifications
        .notify(userId, 'role_revoked', { roleName: revokedRole.name })
        .catch(() => {});
    }

    // Stamp updatedAt so the frontend can detect a stale session.
    await this.prisma.user.update({ where: { id: userId }, data: { updatedAt: new Date() } }).catch(() => {});

    return { success: true };
  }

  private async setPermissions(roleId: string, permissionKeys: string[]) {
    const permissions = await this.prisma.permission.findMany({ where: { key: { in: permissionKeys } } });
    await this.prisma.rolePermission.deleteMany({ where: { roleId } });
    await this.prisma.rolePermission.createMany({
      data: permissions.map((p) => ({ roleId, permissionId: p.id })),
      skipDuplicates: true,
    });
  }

  private toDto(role: {
    id: string;
    name: string;
    description: string | null;
    isSystemRole: boolean;
    departmentId: string | null;
    permissions: { permission: { key: string } }[];
  }) {
    return {
      id: role.id,
      name: role.name,
      description: role.description,
      is_system_role: role.isSystemRole,
      department_id: role.departmentId,
      permission_keys: role.permissions.map((p) => p.permission.key),
    };
  }
}
