import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { grantFeatureLabel, grantNeedsOrgOrDepartment, parseGrantFeature, permissionKeys } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { AccessService } from '../common/access.service';
import { ManagerSyncService } from '../common/manager-sync.service';
import { RbacService } from './rbac.service';
import { AccessLogService } from './access-log.service';

class SetDepartmentDto {
  @IsUUID()
  department_id!: string;
}

class SetOverrideDto {
  @IsString()
  permission_key!: string;

  @IsIn(['grant', 'deny'])
  effect!: 'grant' | 'deny';
}

class AddGrantDto {
  @IsString()
  feature!: string;

  @IsIn(['org', 'department', 'person'])
  scope_type!: 'org' | 'department' | 'person';

  @IsOptional()
  @IsUUID()
  scope_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @IsOptional()
  @IsDateString()
  expires_at?: string;
}

class SuspendDto {
  @IsOptional()
  @IsDateString()
  until?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

/**
 * Everything an admin can do to one person's access, in one place: which departments they belong to,
 * what role they hold in each, who heads which department, extra or blocked permissions, and a
 * temporary suspension. The Users page's "Manage access" panel is built on these.
 */
@ApiTags('user-access')
@Controller('users/:id')
export class UserAccessController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly rbac: RbacService,
    private readonly managerSync: ManagerSyncService,
    private readonly accessLog: AccessLogService,
  ) {}

  private async deptName(id: string) {
    return (await this.prisma.department.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'a department';
  }

  private async touch(userId: string) {
    // Stamp updatedAt so an open session can tell its permissions changed, and refresh reporting lines.
    await this.prisma.user.update({ where: { id: userId }, data: { updatedAt: new Date() } }).catch(() => undefined);
    await this.managerSync.sync();
  }

  @Get('access')
  @RequirePermission('user.view')
  async get(@Param('id') id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        departments: true,
        roles: { include: { role: true } },
        permissionOverrides: true,
      },
    });
    if (!user) throw new NotFoundException('User not found');

    const deptIds = [...new Set([user.primaryDepartmentId, ...user.departments.map((d) => d.departmentId)])];
    const departments = await this.prisma.department.findMany({ where: { id: { in: deptIds } } });
    const byDept = (deptId: string) => user.roles.filter((r) => (r.departmentOverride ?? r.role.departmentId) === deptId);
    const orgRoles = user.roles.filter((r) => (r.departmentOverride ?? r.role.departmentId) === null);
    const effective = await this.rbac.getEffectivePermissions(id);

    return {
      user: { id: user.id, full_name: user.fullName, email: user.email, is_active: user.isActive },
      primary_department_id: user.primaryDepartmentId,
      departments: departments
        .map((d) => ({
          department_id: d.id,
          name: d.name,
          is_primary: d.id === user.primaryDepartmentId,
          is_head: d.headUserId === id,
          roles: byDept(d.id).map((r) => ({ role_id: r.role.id, name: r.role.name })),
        }))
        .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.name.localeCompare(b.name)),
      org_roles: orgRoles.map((r) => ({ role_id: r.role.id, name: r.role.name })),
      overrides: user.permissionOverrides.map((o) => ({ permission_key: o.permissionKey, effect: o.effect })),
      grants: await this.grantList(id),
      suspension: {
        is_suspended: AccessService.isSuspended(user),
        at: user.accessSuspendedAt,
        until: user.accessSuspendedUntil,
        reason: user.accessSuspendedReason,
      },
      effective_permissions: effective.permissionKeys.sort(),
    };
  }

  private async grantList(userId: string) {
    const rows = await this.prisma.userAccessGrant.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
    const deptIds = rows.filter((r) => r.scopeType === 'department' && r.scopeId).map((r) => r.scopeId!);
    const personIds = rows.filter((r) => r.scopeType === 'person' && r.scopeId).map((r) => r.scopeId!);
    const creatorIds = rows.map((r) => r.createdById).filter(Boolean) as string[];
    const [depts, people] = await Promise.all([
      this.prisma.department.findMany({ where: { id: { in: deptIds } }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { id: { in: [...personIds, ...creatorIds] } }, select: { id: true, fullName: true } }),
    ]);
    const dn = new Map(depts.map((d) => [d.id, d.name]));
    const pn = new Map(people.map((p) => [p.id, p.fullName]));
    return rows.map((r) => ({
      id: r.id,
      feature: r.feature,
      scope_type: r.scopeType,
      scope_id: r.scopeId,
      scope_name: r.scopeType === 'org' ? 'Everyone' : r.scopeType === 'department' ? dn.get(r.scopeId ?? '') ?? 'A department' : pn.get(r.scopeId ?? '') ?? 'A person',
      note: r.note,
      expires_at: r.expiresAt,
      is_expired: !!r.expiresAt && r.expiresAt.getTime() <= Date.now(),
      created_at: r.createdAt,
      created_by_name: r.createdById ? pn.get(r.createdById) ?? null : null,
    }));
  }

  // ── access grants: a feature for everyone, a department or a person ─────────
  @Post('access-grants')
  @RequirePermission('role.manage')
  async addGrant(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Body() dto: AddGrantDto) {
    if (!parseGrantFeature(dto.feature)) throw new BadRequestException('Unknown feature.');
    if (grantNeedsOrgOrDepartment(dto.feature) && dto.scope_type === 'person') throw new BadRequestException('An ability can be given for everyone or for one department, not for one person.');
    if (dto.scope_type !== 'org' && !dto.scope_id) throw new BadRequestException('Choose the department or the person this covers.');
    if (dto.expires_at && new Date(dto.expires_at) <= new Date()) throw new BadRequestException('The end date must be in the future.');
    let scopeName = 'everyone';
    if (dto.scope_type === 'department') {
      const d = await this.prisma.department.findUnique({ where: { id: dto.scope_id }, select: { name: true } });
      if (!d) throw new NotFoundException('Department not found');
      scopeName = d.name;
    } else if (dto.scope_type === 'person') {
      const p = await this.prisma.user.findUnique({ where: { id: dto.scope_id }, select: { fullName: true } });
      if (!p) throw new NotFoundException('Person not found');
      scopeName = p.fullName;
    }
    const scopeId = dto.scope_type === 'org' ? null : dto.scope_id!;
    const dup = await this.prisma.userAccessGrant.findFirst({ where: { userId: id, feature: dto.feature, scopeType: dto.scope_type, scopeId } });
    if (dup) {
      await this.prisma.userAccessGrant.update({ where: { id: dup.id }, data: { note: dto.note?.trim() || null, expiresAt: dto.expires_at ? new Date(dto.expires_at) : null } });
    } else {
      await this.prisma.userAccessGrant.create({
        data: { userId: id, feature: dto.feature, scopeType: dto.scope_type, scopeId, note: dto.note?.trim() || null, expiresAt: dto.expires_at ? new Date(dto.expires_at) : null, createdById: caller.sub },
      });
    }
    const label = grantFeatureLabel(dto.feature);
    await this.accessLog.record(caller.sub, id, 'access_grant_added', `${label} for ${scopeName}${dto.expires_at ? ` until ${dto.expires_at.slice(0, 10)}` : ''}`);
    await this.touch(id);
    return { success: true };
  }

  @Delete('access-grants/:grantId')
  @RequirePermission('role.manage')
  async removeGrant(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Param('grantId') grantId: string) {
    const g = await this.prisma.userAccessGrant.findFirst({ where: { id: grantId, userId: id } });
    if (!g) throw new NotFoundException('Grant not found');
    await this.prisma.userAccessGrant.delete({ where: { id: grantId } });
    const label = grantFeatureLabel(g.feature);
    await this.accessLog.record(caller.sub, id, 'access_grant_removed', `Removed: ${label}`);
    await this.touch(id);
    return { success: true };
  }

  // ── departments ──────────────────────────────────────────────────────────
  @Put('departments/:departmentId')
  @RequirePermission('user.manage')
  async addDepartment(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Param('departmentId') departmentId: string) {
    await this.access.addMembership(id, departmentId);
    await this.accessLog.record(caller.sub, id, 'department_added', `Added to ${await this.deptName(departmentId)}`);
    await this.touch(id);
    return { success: true };
  }

  @Delete('departments/:departmentId')
  @RequirePermission('user.manage')
  async removeDepartment(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Param('departmentId') departmentId: string) {
    await this.access.removeMembership(id, departmentId);
    await this.accessLog.record(caller.sub, id, 'department_removed', `Removed from ${await this.deptName(departmentId)}`);
    await this.touch(id);
    return { success: true };
  }

  @Put('primary-department')
  @RequirePermission('user.manage')
  async primary(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Body() dto: SetDepartmentDto) {
    await this.access.setPrimaryDepartment(id, dto.department_id);
    await this.accessLog.record(caller.sub, id, 'primary_department_changed', `Primary department is now ${await this.deptName(dto.department_id)}`);
    await this.touch(id);
    return { success: true };
  }

  // ── head of department ───────────────────────────────────────────────────
  @Put('head/:departmentId')
  @RequirePermission('department.manage')
  async makeHead(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Param('departmentId') departmentId: string) {
    await this.access.setHead(departmentId, id);
    await this.accessLog.record(caller.sub, id, 'head_set', `Made head of ${await this.deptName(departmentId)}`);
    await this.touch(id);
    return { success: true };
  }

  @Delete('head/:departmentId')
  @RequirePermission('department.manage')
  async stepDown(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Param('departmentId') departmentId: string) {
    const dept = await this.prisma.department.findUnique({ where: { id: departmentId } });
    if (dept?.headUserId === id) await this.access.setHead(departmentId, null);
    await this.accessLog.record(caller.sub, id, 'head_removed', `No longer head of ${dept?.name ?? 'a department'}`);
    await this.touch(id);
    return { success: true };
  }

  // ── extra / blocked permissions ──────────────────────────────────────────
  @Put('permission-overrides')
  @RequirePermission('role.manage')
  async setOverride(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Body() dto: SetOverrideDto) {
    if (!(permissionKeys as readonly string[]).includes(dto.permission_key)) throw new BadRequestException('Unknown permission.');
    if (dto.effect === 'deny' && caller.sub === id && ['role.manage', 'user.manage'].includes(dto.permission_key)) {
      throw new BadRequestException('You cannot block your own admin permissions.');
    }
    await this.prisma.userPermissionOverride.upsert({
      where: { userId_permissionKey: { userId: id, permissionKey: dto.permission_key } },
      update: { effect: dto.effect },
      create: { userId: id, permissionKey: dto.permission_key, effect: dto.effect },
    });
    await this.accessLog.record(caller.sub, id, 'permission_override', `${dto.effect === 'grant' ? 'Extra access' : 'Blocked'}: ${dto.permission_key}`);
    await this.touch(id);
    return { success: true };
  }

  @Delete('permission-overrides/:key')
  @RequirePermission('role.manage')
  async clearOverride(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Param('key') key: string) {
    await this.prisma.userPermissionOverride.deleteMany({ where: { userId: id, permissionKey: key } });
    await this.accessLog.record(caller.sub, id, 'permission_override_cleared', `Back to the role default: ${key}`);
    await this.touch(id);
    return { success: true };
  }

  // ── suspension ───────────────────────────────────────────────────────────
  @Post('suspend')
  @RequirePermission('user.manage')
  async suspend(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Body() dto: SuspendDto) {
    if (caller.sub === id) throw new BadRequestException('You cannot suspend your own access.');
    const target = await this.prisma.user.findUnique({ where: { id }, include: { roles: { include: { role: true } } } });
    if (!target) throw new NotFoundException('User not found');
    if (dto.until && new Date(dto.until) <= new Date()) throw new BadRequestException('The end date must be in the future.');
    if (target.roles.some((r) => r.role.name === 'Admin')) {
      const others = await this.prisma.user.count({
        where: { isActive: true, id: { not: id }, accessSuspendedAt: null, roles: { some: { role: { name: 'Admin' } } } },
      });
      if (others === 0) throw new BadRequestException('You cannot suspend the last active Admin.');
    }
    await this.prisma.user.update({
      where: { id },
      data: {
        accessSuspendedAt: new Date(),
        accessSuspendedUntil: dto.until ? new Date(dto.until) : null,
        accessSuspendedReason: dto.reason?.trim() || null,
        pushToken: null,
      },
    });
    // Their running timers stop — nobody should accrue time while locked out.
    await this.prisma.task.updateMany({ where: { assigneeId: id, timerStartedAt: { not: null } }, data: { timerStartedAt: null } });
    await this.prisma.taskCollaborator.updateMany({ where: { userId: id, timerStartedAt: { not: null } }, data: { timerStartedAt: null } });
    this.access.invalidateSuspensionCache();
    await this.accessLog.record(caller.sub, id, 'access_suspended', dto.reason?.trim() || (dto.until ? `Until ${dto.until}` : 'Until restored'));
    return { success: true };
  }

  @Post('restore-access')
  @RequirePermission('user.manage')
  async restore(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string) {
    await this.prisma.user.update({ where: { id }, data: { accessSuspendedAt: null, accessSuspendedUntil: null, accessSuspendedReason: null } });
    this.access.invalidateSuspensionCache();
    await this.accessLog.record(caller.sub, id, 'access_restored', 'Access restored');
    return { success: true };
  }
}
