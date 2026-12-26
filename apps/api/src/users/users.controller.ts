import { stopClocksOf } from '../tasks/stop-clocks';
import {
  BadRequestException,
  ForbiddenException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AccessLogService } from '../rbac/access-log.service';
import { AccessService } from '../common/access.service';
import { ManagerSyncService } from '../common/manager-sync.service';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { InviteUserDto, UpdateUserDto } from './dto/user.dto';
import { NotificationsService } from '../notifications/notifications.service';


@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly managerSync: ManagerSyncService,
    private readonly access: AccessService,
    private readonly accessLog: AccessLogService,
  ) {}

  @Get()
  @RequirePermission('user.view')
  async list(
    @Query('department_id') departmentId?: string,
    @Query('is_active') isActive?: string,
  ) {
    const users = await this.prisma.user.findMany({
      where: {
        ...(departmentId
          ? {
              OR: [
                { primaryDepartmentId: departmentId },
                { departments: { some: { departmentId } } },
              ],
            }
          : {}),
        ...(isActive !== undefined ? { isActive: isActive === 'true' } : {}),
      },
      include: { departments: true, roles: { include: { role: true } } },
      orderBy: { fullName: 'asc' },
    });
    return users.map(this.toDto);
  }

  /** Everybody's profile picture (only people who set one), so every avatar in the app can show it. Signed-in people only. */
  @Get('avatars')
  async avatars() {
    const rows = await this.prisma.user.findMany({ where: { avatarUrl: { not: null } }, select: { id: true, fullName: true, avatarUrl: true } });
    return rows.map((r) => ({ id: r.id, full_name: r.fullName, avatar_url: r.avatarUrl }));
  }

  @Get(':id')
  @RequirePermission('user.view')
  async get(@Param('id') id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: { departments: true, roles: { include: { role: true } } },
    });
    if (!user) throw new NotFoundException('User not found');
    return this.toDto(user);
  }

  /** A manager must be an active user other than the person being edited. */
  private async assertValidManager(managerId: string | null | undefined, subjectUserId?: string) {
    if (!managerId) return;
    if (subjectUserId && managerId === subjectUserId) {
      throw new BadRequestException('A person cannot report to themselves.');
    }
    const manager = await this.prisma.user.findUnique({
      where: { id: managerId },
      select: { id: true, isActive: true, fullName: true, roles: { select: { role: { select: { name: true } } } } },
    });
    if (!manager) throw new BadRequestException('manager_id does not match an existing user.');
    if (!manager.isActive) throw new BadRequestException('The selected manager has been deactivated.');
    // Only someone with the Manager or Head role can be a reporting manager. Keeping a manager that was already chosen is always fine.
    const current = subjectUserId ? await this.prisma.user.findUnique({ where: { id: subjectUserId }, select: { managerId: true } }) : null;
    if (current?.managerId !== managerId && !manager.roles.some((r) => ['Manager', 'Head'].includes(r.role.name))) {
      throw new BadRequestException(`${manager.fullName} does not have the Manager or Head role. Give them the role first, then choose them as a manager.`);
    }

    // Walk up the chain: the new manager must not (transitively) report to the subject.
    if (subjectUserId) {
      let cursor: string | null = manager.id;
      for (let hops = 0; cursor && hops < 50; hops++) {
        const up: { managerId: string | null } | null = await this.prisma.user.findUnique({
          where: { id: cursor },
          select: { managerId: true },
        });
        cursor = up?.managerId ?? null;
        if (cursor === subjectUserId) {
          throw new BadRequestException('That would create a circular reporting line.');
        }
      }
    }
  }

  private async assertActiveDepartments(ids: string[]) {
    if (ids.length === 0) return;
    const found = await this.prisma.department.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
    if (found.length !== ids.length) throw new BadRequestException('Choose active departments.');
  }

  @Post()
  @RequirePermission('user.manage')
  async invite(@Body() dto: InviteUserDto) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
    if (existing) throw new ConflictException('A user with this email already exists.');

    const department = await this.prisma.department.findUnique({ where: { id: dto.primary_department_id } });
    if (!department || !department.isActive) throw new BadRequestException('Choose an active department.');
    await this.assertValidManager(dto.manager_id);

    const extraDepartments = [...new Set(dto.department_ids ?? [])].filter((d) => d !== dto.primary_department_id);
    await this.assertActiveDepartments(extraDepartments);

    const user = await this.prisma.user.create({
      data: {
        email,
        fullName: dto.full_name.trim(),
        primaryDepartmentId: dto.primary_department_id,
        workCountry: dto.work_country,
        workState: dto.work_state,
        managerId: dto.manager_id,
        authProvider: 'google',
      },
    });
    // Everyone is an Employee in each department they belong to; extra roles are held per department.
    await this.access.addMembership(user.id, dto.primary_department_id);
    for (const departmentId of extraDepartments) await this.access.addMembership(user.id, departmentId);
    for (const roleId of dto.role_ids?.filter(Boolean) ?? []) {
      await this.access.addRole(user.id, roleId, dto.primary_department_id);
    }
    await this.managerSync.sync();
    return this.get(user.id);
  }

  /** Counts active users who currently hold org-wide Admin, optionally ignoring one user. */
  private async activeAdminCount(exceptUserId?: string): Promise<number> {
    return this.prisma.user.count({
      where: {
        isActive: true,
        ...(exceptUserId ? { id: { not: exceptUserId } } : {}),
        roles: { some: { role: { name: 'Admin' } } },
      },
    });
  }

  @Patch(':id')
  @RequirePermission('user.manage')
  async update(@CurrentUser() caller: AccessTokenPayload, @Param('id') id: string, @Body() dto: UpdateUserDto) {
    const existing = await this.prisma.user.findUnique({
      where: { id },
      include: { roles: { include: { role: true } } },
    });
    if (!existing) throw new NotFoundException('User not found');

    if (dto.is_active === false) {
      if (caller.sub === id) throw new BadRequestException('You cannot deactivate your own account.');
      const isAdmin = existing.roles.some((r) => r.role.name === 'Admin');
      if (isAdmin && existing.isActive && (await this.activeAdminCount(id)) === 0) {
        throw new BadRequestException('You cannot deactivate the last active Admin.');
      }
    }
    if (dto.manager_id !== undefined) await this.assertValidManager(dto.manager_id, id);
    if (dto.primary_department_id) {
      const department = await this.prisma.department.findUnique({ where: { id: dto.primary_department_id } });
      if (!department || !department.isActive) throw new BadRequestException('Choose an active department.');
    }

    await this.prisma.user.update({
      where: { id },
      data: {
        fullName: dto.full_name?.trim(),
        workCountry: dto.work_country,
        workState: dto.work_state,
        managerId: dto.manager_id,
        // choosing (or clearing) a manager here makes it an explicit choice; the sync refills a cleared one
        managerIsAuto: dto.manager_id !== undefined ? false : undefined,
        isActive: dto.is_active,
      },
    });

    if (dto.primary_department_id) await this.access.setPrimaryDepartment(id, dto.primary_department_id);

    if (dto.department_ids) {
      // The extra departments become exactly this list (the primary one is always theirs).
      const primary = dto.primary_department_id ?? existing.primaryDepartmentId;
      const wanted = new Set(dto.department_ids.filter((d) => d !== primary));
      await this.assertActiveDepartments([...wanted]);
      const current = await this.prisma.userDepartment.findMany({ where: { userId: id } });
      for (const d of wanted) await this.access.addMembership(id, d);
      for (const c of current) if (!wanted.has(c.departmentId)) await this.access.removeMembership(id, c.departmentId);
    }

    // Additive only: roles are managed per department from the user's access panel.
    for (const roleId of dto.role_ids?.filter(Boolean) ?? []) {
      await this.access.addRole(id, roleId, dto.primary_department_id ?? existing.primaryDepartmentId);
    }

    if (dto.is_active !== undefined && dto.is_active !== existing.isActive) await this.accessLog.record(caller.sub, id, dto.is_active ? 'reactivated' : 'deactivated', dto.is_active ? 'Account reactivated' : 'Account deactivated');
    if (dto.is_active === true) this.access.invalidateSuspensionCache();
    if (dto.manager_id !== undefined && dto.manager_id !== existing.managerId) await this.accessLog.record(caller.sub, id, 'manager_changed', dto.manager_id ? `Manager is now ${(await this.prisma.user.findUnique({ where: { id: dto.manager_id }, select: { fullName: true } }))?.fullName ?? 'someone'}` : 'Manager cleared');
    if (dto.primary_department_id && dto.primary_department_id !== existing.primaryDepartmentId) await this.accessLog.record(caller.sub, id, 'primary_department_changed', 'Primary department changed');
    // A deactivated user can't work: stop any running timer so it can't keep accruing.
    if (dto.is_active === false) {
      await stopClocksOf(this.prisma, id, 'Auto-logged: person deactivated');
      this.access.invalidateSuspensionCache();
      await this.handOverOpenWork(id);
    }

    // Notify the user when their manager changes (role reflection / visibility gap).
    if (dto.manager_id !== undefined && dto.manager_id !== existing.managerId) {
      const newManager = dto.manager_id
        ? await this.prisma.user.findUnique({ where: { id: dto.manager_id }, select: { fullName: true } })
        : null;
      await this.notifications.notify(id, 'manager_assigned', { managerName: newManager?.fullName ?? 'a team lead' });
    }
    await this.managerSync.sync();
    return this.get(id);
  }

  /**
   * Permanently removes a *deactivated* person (Admin only). Their sign-in, roles, departments,
   * notifications and personal details are erased and their open tasks are unassigned. If nothing in
   * the history refers to them the account row is deleted outright; otherwise it is kept as an
   * anonymous "Deleted user" so task history, comments and time logs stay intact and consistent.
   */
  @Delete(':id/permanent')
  @RequirePermission('user.manage')
  async deletePermanently(@Param('id') id: string, @CurrentUser() caller: AccessTokenPayload) {
    if (!caller.hasOrgWideRole || !caller.permissions.includes('role.manage')) {
      throw new ForbiddenException('Only an Admin can permanently delete a user.');
    }
    if (caller.sub === id) throw new BadRequestException('You cannot delete your own account.');
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    if (user.isActive) {
      // deleting someone who is still active deactivates them first: open work goes to their manager, and the last admin cannot be removed
      const isAdmin = (await this.prisma.userRole.count({ where: { userId: id, role: { name: 'Admin' } } })) > 0;
      if (isAdmin && (await this.activeAdminCount(id)) === 0) throw new BadRequestException('You cannot delete the last active Admin.');
      await this.prisma.user.update({ where: { id }, data: { isActive: false } });
      await this.handOverOpenWork(id);
      await this.accessLog.record(caller.sub, id, 'deactivated', 'Account deactivated before it was deleted');
    }

    // open work never ends up with nobody: it has to be given to someone first
    const stillOwned = await this.prisma.task.count({ where: { assigneeId: id, deletedAt: null, isGroup: false, status: { category: { in: ['todo', 'in_progress'] } } } });
    if (stillOwned > 0) throw new BadRequestException(`This person still has ${stillOwned} open task${stillOwned === 1 ? '' : 's'}. Give them to someone first: a task always needs an owner.`);
    await this.prisma.$transaction([
      // only work that is still open is unassigned; finished work stays with the person so the marks they earned are kept (as "Deleted user")
      this.prisma.task.updateMany({ where: { assigneeId: id, status: { category: { in: ['todo', 'in_progress'] } } }, data: { assigneeId: null, timerStartedAt: null } }),
      this.prisma.department.updateMany({ where: { headUserId: id }, data: { headUserId: null } }),
      this.prisma.user.updateMany({ where: { managerId: id }, data: { managerId: null, managerIsAuto: false } }),
      this.prisma.userRole.deleteMany({ where: { userId: id } }),
      this.prisma.userDepartment.deleteMany({ where: { userId: id } }),
      this.prisma.userPermissionOverride.deleteMany({ where: { userId: id } }),
      this.prisma.notification.deleteMany({ where: { userId: id } }),
      this.prisma.notificationPreference.deleteMany({ where: { userId: id } }),
    ]);

    try {
      await this.prisma.user.delete({ where: { id } });
      await this.managerSync.sync();
      return { success: true, result: 'deleted', message: `${user.fullName} was permanently deleted.` };
    } catch {
      // History still refers to them: keep an anonymous shell so nothing else breaks.
      await this.prisma.user.update({
        where: { id },
        data: {
          fullName: 'Deleted user',
          email: `deleted-${id}@deleted.invalid`,
          avatarUrl: null,
          authProviderId: `deleted:${id}`,
          managerId: null,
          isActive: false,
        },
      });
      await this.managerSync.sync();
      return {
        success: true,
        result: 'anonymized',
        message: `${user.fullName}'s account and personal details were erased. Their past work stays on tasks as "Deleted user".`,
      };
    }
  }

  /**
   * "Deleting" a person deactivates them. Their tasks, time logs, comments and activity history
   * are part of the organization's record (reports, scorecards, audit trail) and must survive;
   * a deactivated account simply can no longer sign in or be assigned new work. Reactivate with
   * PATCH /users/:id { is_active: true }.
   */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('user.manage')
  async deactivateUser(@Param('id') id: string, @CurrentUser() caller: AccessTokenPayload) {
    const existing = await this.prisma.user.findUnique({
      where: { id },
      include: { roles: { include: { role: true } } },
    });
    if (!existing) throw new NotFoundException('User not found');
    if (caller.sub === id) throw new BadRequestException('You cannot deactivate your own account.');
    if (existing.roles.some((r) => r.role.name === 'Admin') && existing.isActive && (await this.activeAdminCount(id)) === 0) {
      throw new BadRequestException('You cannot deactivate the last active Admin.');
    }

    await this.prisma.user.update({ where: { id }, data: { isActive: false } });
    // Running clocks stop and what was worked is kept; the task itself stays assigned until a manager reassigns it.
    await stopClocksOf(this.prisma, id, 'Auto-logged: person deactivated');
    this.access.invalidateSuspensionCache();

    await this.handOverOpenWork(id);
    await this.accessLog.record(caller.sub, id, 'deactivated', 'Account deactivated');
    return { success: true, message: `${existing.fullName} has been deactivated. Their history is preserved.` };
  }

  /**
   * A person who leaves keeps the marks they earned. Their open work goes to their manager (or the head of the department), back in To-do,
   * and the manager is asked to give it to somebody. The new owner is scored from the day it is given to them, not for the days before.
   */
  private async handOverOpenWork(leaverId: string): Promise<number> {
    const leaver = await this.prisma.user.findUnique({ where: { id: leaverId }, select: { fullName: true, managerId: true, primaryDepartment: { select: { headUserId: true } } } });
    if (!leaver) return 0;
    const candidates = [leaver.managerId, leaver.primaryDepartment.headUserId].filter((x): x is string => !!x && x !== leaverId);
    let receiver: { id: string } | undefined = (await this.prisma.user.findMany({ where: { id: { in: candidates }, isActive: true }, select: { id: true } }))[0];
    // nobody above them in the department: an admin is asked to give the work to someone, so it never stays with a person who has left
    if (!receiver) receiver = (await this.prisma.user.findFirst({ where: { isActive: true, id: { not: leaverId }, roles: { some: { role: { name: 'Admin' } } } }, select: { id: true }, orderBy: { createdAt: 'asc' } })) ?? undefined;
    if (!receiver) return 0;
    await this.leaveGroupProjects(leaverId);
    const tasks = await this.prisma.task.findMany({
      where: { assigneeId: leaverId, deletedAt: null, isGroup: false, status: { category: { in: ['todo', 'in_progress'] } } },
      select: { id: true, title: true, workflowId: true, statusId: true, status: { select: { category: true } } },
    });
    for (const t of tasks) {
      let statusId = t.statusId;
      if (t.status.category !== 'todo') {
        const todo = await this.prisma.workflowStatus.findFirst({ where: { workflowId: t.workflowId, category: 'todo' }, orderBy: { displayOrder: 'asc' }, select: { id: true } });
        if (todo) {
          statusId = todo.id;
          await this.prisma.activityLogEntry.create({ data: { taskId: t.id, actorId: null, action: 'status_changed', metadata: { from: t.statusId, to: todo.id, note: 'Back in To-do: the person who had it is no longer active' } } });
        }
      }
      await this.prisma.task.update({ where: { id: t.id }, data: { assigneeId: receiver.id, statusId, timerStartedAt: null, onHoldSince: null } });
      await this.prisma.activityLogEntry.create({ data: { taskId: t.id, actorId: null, action: 'reassigned', metadata: { from: leaverId, to: receiver.id, reason: 'The person is no longer active' } } });
      await this.prisma.taskDateNote.create({ data: { taskId: t.id, kind: 'reassigned', reason: `${leaver.fullName} is no longer active (user deactivated). The marks they earned on this task stay with them; the new owner is scored from the day the task is given to them.`, fromDate: null, toDate: null } });
      await this.notifications.notify(receiver.id, 'task_handover_needed', { taskId: t.id, taskTitle: t.title, fromName: leaver.fullName }).catch(() => undefined);
    }
    return tasks.length;
  }

  /**
   * A person who leaves comes off every open group project they share with others, from today (they keep the days before). When they were
   * its owner, the next person on it takes that place, so nothing goes to a manager that others are already doing.
   */
  private async leaveGroupProjects(leaverId: string): Promise<void> {
    const mine = await this.prisma.taskCollaborator.findMany({
      where: { userId: leaverId, status: 'accepted', task: { deletedAt: null, workMode: 'group', status: { category: { in: ['todo', 'in_progress'] } } } },
      select: { id: true, taskId: true, task: { select: { assigneeId: true, collaborators: { where: { status: 'accepted', userId: { not: leaverId }, user: { isActive: true } }, orderBy: { position: 'asc' }, select: { id: true, userId: true } } } } },
    });
    const today = new Date(`${new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)}T00:00:00.000Z`);
    for (const row of mine) {
      const next = row.task.collaborators[0];
      if (!next) continue; // nobody else on it: it is handed over like any other task
      await this.prisma.taskCollaborator.update({ where: { id: row.id }, data: { status: 'left', leftOn: today, isOwner: false, timerStartedAt: null } });
      if (row.task.assigneeId === leaverId) {
        await this.prisma.taskCollaborator.update({ where: { id: next.id }, data: { isOwner: true } });
        await this.prisma.task.update({ where: { id: row.taskId }, data: { assigneeId: next.userId } });
      }
      await this.prisma.activityLogEntry.create({ data: { taskId: row.taskId, actorId: null, action: 'group_member_removed', metadata: { userId: leaverId, reason: 'The person is no longer active' } } });
    }
  }

  private toDto(user: {
    id: string;
    email: string;
    fullName: string;
    avatarUrl: string | null;
    primaryDepartmentId: string;
    workCountry: string;
    workState: string;
    managerId: string | null;
    managerIsAuto: boolean;
    accessSuspendedAt: Date | null;
    accessSuspendedUntil: Date | null;
    accessSuspendedReason: string | null;
    authProvider: string;
    isActive: boolean;
    lastLoginAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    departments: { departmentId: string }[];
    roles: { departmentOverride: string | null; role: { id: string; name: string; departmentId: string | null } }[];
  }) {
    return {
      id: user.id,
      email: user.email,
      full_name: user.fullName,
      avatar_url: user.avatarUrl,
      primary_department_id: user.primaryDepartmentId,
      work_country: user.workCountry,
      work_state: user.workState,
      manager_id: user.managerId,
      manager_is_auto: user.managerIsAuto,
      department_ids: user.departments.map((d) => d.departmentId),
      auth_provider: user.authProvider,
      is_active: user.isActive,
      last_login_at: user.lastLoginAt,
      created_at: user.createdAt,
      updated_at: user.updatedAt,
      is_suspended: AccessService.isSuspended(user),
      access_suspended_at: user.accessSuspendedAt,
      access_suspended_until: user.accessSuspendedUntil,
      access_suspended_reason: user.accessSuspendedReason,
      // one entry per role *per department*; null department = organisation-wide
      roles: user.roles.map((r) => ({ id: r.role.id, name: r.role.name, department_id: r.departmentOverride ?? r.role.departmentId ?? null })),
    };
  }
}
