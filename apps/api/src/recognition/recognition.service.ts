import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MonitoringService } from '../monitoring/monitoring.service';
import { computeRecognition, type Badge } from './recognition.util';
import type { AccessTokenPayload } from '../auth/auth.service';

const DAY = 86_400_000;

export type { Badge };

/**
 * Recognition on top of marks: badges and streaks that are worked out from what people really did, and thanks (kudos) from one person to
 * another. None of it changes anybody's marks. Everyone sees their own; a manager sees the people they manage; an administrator sees all.
 */
@Injectable()
export class RecognitionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly monitoring: MonitoringService,
  ) {}

  private async assertCanSee(user: AccessTokenPayload, targetId: string) {
    if (targetId === user.sub) return;
    const scope = await this.monitoring.scopeOf(user);
    if (scope.personIds === null || scope.personIds.includes(targetId)) return;
    throw new ForbiddenException('You can only see recognition for yourself and the people you manage.');
  }

  async forUser(user: AccessTokenPayload, targetId: string, period?: { start: Date; end: Date }) {
    await this.assertCanSee(user, targetId);
    const rec = (await computeRecognition(this.prisma, [targetId], period)).get(targetId)!;
    // with a month chosen on the scorecard, only the thanks received in that month are listed and counted
    const inPeriod = period ? { createdAt: { gte: period.start, lte: period.end } } : {};
    const kudos = await this.prisma.kudos.findMany({ where: { toId: targetId, ...inPeriod }, orderBy: { createdAt: 'desc' }, take: 15 });
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(kudos.map((k) => k.fromId))] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    const taskIds = [...new Set(kudos.map((k) => k.taskId).filter((x): x is string => !!x))];
    const titles = new Map((await this.prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true } })).map((t) => [t.id, t.title]));
    const canGive = !user.viewOnly && targetId !== user.sub;
    const leader = canGive ? await this.isLeaderOf(user, targetId) : false;
    // the person's recently finished work, so a manager can thank them for a particular task
    const recent = canGive
      ? await this.prisma.task.findMany({
          where: { deletedAt: null, isGroup: false, status: { category: 'done' }, completedAt: { gte: new Date(Date.now() - 60 * DAY) }, OR: [{ assigneeId: targetId }, { collaborators: { some: { userId: targetId, status: 'accepted' } } }] },
          select: { id: true, title: true, completedAt: true },
          orderBy: { completedAt: 'desc' },
          take: 15,
        })
      : [];
    return {
      on_time_streak: rec.streak,
      badges: rec.badges,
      // The thank-you notes are private: only the person they are for can read them. Managers and teammates see only the counts.
      kudos: (targetId !== user.sub ? [] : kudos).map((k) => ({ id: k.id, from: names.get(k.fromId) ?? 'Someone', message: k.message, task_id: k.taskId, task_title: k.taskId ? titles.get(k.taskId) ?? null : null, by_manager: k.byManager, created_at: k.createdAt.toISOString() })),
      kudos_total: await this.prisma.kudos.count({ where: { toId: targetId, ...inPeriod } }),
      can_give: canGive,
      giver_is_leader: leader,
      recent_tasks: recent.map((t) => ({ id: t.id, title: t.title, finished_at: t.completedAt?.toISOString() ?? null })),
    };
  }

  /** True when the person is a manager, head or administrator for this colleague (appreciation from them is shown as coming from leadership). */
  private async isLeaderOf(user: AccessTokenPayload, targetId: string): Promise<boolean> {
    if (targetId === user.sub) return false;
    const scope = await this.monitoring.scopeOf(user);
    return scope.kind !== 'self' && (scope.personIds === null || scope.personIds.includes(targetId));
  }

  /** Thanks to somebody on your team (or, for a manager, anybody they manage). Five a day at most, never to yourself. */
  async give(user: AccessTokenPayload, toUserId: string, message: string, taskId?: string) {
    if (toUserId === user.sub) throw new BadRequestException('Thanks go to somebody else.');
    const text = (message ?? '').trim();
    if (text.length < 3) throw new BadRequestException('Write a few words about what you are thanking them for.');
    if (text.length > 300) throw new BadRequestException('Keep it under 300 characters.');
    const [from, to] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true, primaryDepartmentId: true } }),
      this.prisma.user.findFirst({ where: { id: toUserId, isActive: true, roles: { none: { role: { name: 'Viewer' } } } }, select: { id: true, primaryDepartmentId: true } }),
    ]);
    if (!to) throw new BadRequestException('That person was not found.');
    const scope = await this.monitoring.scopeOf(user);
    const sameTeam = from?.primaryDepartmentId === to.primaryDepartmentId;
    if (!sameTeam && !(scope.personIds === null || scope.personIds.includes(toUserId))) throw new ForbiddenException('You can thank people in your own department, or the people you manage.');
    const byManager = await this.isLeaderOf(user, toUserId);
    const limit = byManager ? 20 : 5;
    const today = await this.prisma.kudos.count({ where: { fromId: user.sub, createdAt: { gte: new Date(Date.now() - DAY) } } });
    if (today >= limit) throw new BadRequestException(`You have already sent ${limit} thanks today. Come back tomorrow.`);
    let taskTitle: string | undefined;
    if (taskId) {
      const task = await this.prisma.task.findFirst({
        where: { id: taskId, deletedAt: null, OR: [{ assigneeId: toUserId }, { collaborators: { some: { userId: toUserId, status: 'accepted' } } }] },
        select: { title: true, status: { select: { category: true } } },
      });
      if (!task) throw new BadRequestException('That task is not theirs.');
      if (task.status.category !== 'done') throw new BadRequestException('You can thank someone for a task once it is finished.');
      taskTitle = task.title;
    }
    const row = await this.prisma.kudos.create({ data: { fromId: user.sub, toId: toUserId, message: text, byManager, taskId: taskTitle ? taskId : null } });
    await this.notifications.notify(toUserId, 'kudos_received', { byName: from?.fullName, byManager, message: text, taskId: taskTitle ? taskId : undefined, taskTitle, link: '/scorecard' }, ['in_app']);
    return { id: row.id };
  }
}
