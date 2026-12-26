import { indianDate } from '../notifications/messages';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AccessService } from '../common/access.service';
import { orgTodayUtcMidnight } from '../common/time.util';
import { TasksService } from '../tasks/tasks.service';
import type { AccessTokenPayload } from '../auth/auth.service';

const dmy = (d: Date) => indianDate(d.toISOString());

/**
 * Leave is only a way of telling the team. Nobody approves it. Employees, managers and heads of department can tell; Management and an admin
 * who is nothing else are not scored, so they have nothing to pause. Scoring is paused for the working days of the leave.
 */
@Injectable()
export class LeaveService {
  private readonly logger = new Logger(LeaveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly tasks: TasksService,
  ) {}

  /** Leave days earn nothing on the person's tasks: their days are counted as held again, so the marks and end dates follow (past and future leave alike). */
  private async recountTasks(userId: string, from: Date, to: Date) {
    const rows = await this.prisma.task.findMany({
      where: { assigneeId: userId, deletedAt: null, dueDate: { not: null }, startDate: { lte: new Date(to.getTime() + 86_400_000) } },
      select: { id: true, dueDate: true, heldDays: true },
      take: 500,
    });
    for (const t of rows) {
      if (t.dueDate && t.dueDate.getTime() + (Math.max(0, t.heldDays) + 7) * 86_400_000 < from.getTime()) continue;
      await this.tasks.recomputeHeldDays(t.id).catch((err) => this.logger.error(`Leave recount failed for task ${t.id}: ${err instanceof Error ? err.message : err}`));
    }
  }

  private async assertMayTell(userId: string) {
    const roles = await this.prisma.userRole.findMany({ where: { userId }, select: { role: { select: { name: true } } } });
    const names = new Set(roles.map((r) => r.role.name));
    if (names.has('Management')) throw new ForbiddenException('Management is not scored, so there is nothing to pause. Leave is for employees, managers and heads of department.');
    if (!names.has('Employee') && !names.has('Manager') && !names.has('Head')) throw new ForbiddenException('Leave is for employees, managers and heads of department.');
  }

  list(userId: string) {
    return this.prisma.userLeave.findMany({ where: { userId }, orderBy: { fromDate: 'desc' }, take: 50 });
  }

  async tell(user: AccessTokenPayload, dto: { from_date: string; to_date: string; note?: string }) {
    await this.assertMayTell(user.sub);
    const day = (v: string) => {
      if (!/^\d{4}-\d{2}-\d{2}/.test(v ?? '')) throw new BadRequestException('Dates must look like 2026-11-06.');
      return new Date(`${v.slice(0, 10)}T00:00:00Z`);
    };
    const from = day(dto.from_date);
    const to = day(dto.to_date);
    if (to < from) throw new BadRequestException('The last day of leave cannot be before the first.');
    if ((to.getTime() - from.getTime()) / 86_400_000 > 90) throw new BadRequestException('Leave can cover at most 90 days at a time.');
    const today = await orgTodayUtcMidnight(this.prisma);
    if (to.getTime() < today - 14 * 86_400_000) throw new BadRequestException('Leave cannot be told for days more than two weeks ago.');
    const overlap = await this.prisma.userLeave.count({ where: { userId: user.sub, fromDate: { lte: to }, toDate: { gte: from } } });
    if (overlap > 0) throw new BadRequestException('You have already told your team about leave on some of these days.');
    const note = dto.note?.trim().slice(0, 300) || undefined;
    const created = await this.prisma.userLeave.create({ data: { userId: user.sub, fromDate: from, toDate: to, note } });
    await this.recountTasks(user.sub, from, to);

    // tell the team: the manager, the head and the colleagues (in the app only, no mail)
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true, managerId: true, primaryDepartmentId: true, primaryDepartment: { select: { headUserId: true } } } });
    const people = new Set<string>();
    if (me?.managerId) people.add(me.managerId);
    if (me?.primaryDepartment.headUserId) people.add(me.primaryDepartment.headUserId);
    if (me) {
      const mates = await this.prisma.user.findMany({ where: { isActive: true, roles: { none: { role: { name: 'Viewer' } } }, ...AccessService.memberOf(me.primaryDepartmentId) }, select: { id: true } });
      mates.forEach((m) => people.add(m.id));
    }
    people.delete(user.sub);
    const fromLabel = from.getTime() === to.getTime() ? `on ${dmy(from)}` : `from ${dmy(from)} to ${dmy(to)}`;
    for (const id of people) {
      await this.notifications.notify(id, 'leave_notice', { byName: me?.fullName ?? user.email, fromLabel, note }, ['in_app']).catch(() => undefined);
    }
    return created;
  }

  async cancel(user: AccessTokenPayload, id: string) {
    const row = await this.prisma.userLeave.findUnique({ where: { id } });
    if (!row || row.userId !== user.sub) throw new NotFoundException('Leave not found');
    // the same two-week window as telling: older leave is part of marks already given and is not taken back
    if (row.toDate.getTime() < (await orgTodayUtcMidnight(this.prisma)) - 14 * 86_400_000) throw new BadRequestException('Leave that ended more than two weeks ago cannot be taken back.');
    await this.prisma.userLeave.delete({ where: { id } });
    await this.recountTasks(user.sub, row.fromDate, row.toDate);
    return { success: true };
  }
}
