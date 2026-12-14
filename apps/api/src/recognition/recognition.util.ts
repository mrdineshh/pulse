import { getOrgHolidays, countedFinishDay } from '@taskapp/shared-types';
import type { PrismaService } from '../prisma/prisma.service';
import { effectiveDueDate, isOverdueOnBusinessDay } from '../common/business-days.util';
import { doingWhere } from '../common/team.util';

const DAY = 86_400_000;

export interface Badge {
  key: string;
  label: string;
  detail: string;
}

export interface PersonRecognition {
  streak: number;
  badges: Badge[];
  /** Thanks and appreciation received in the last 90 days, and how many of them came from a manager or higher. */
  thanks: number;
  fromLeaders: number;
}

/**
 * Badges worked out from what people really did, for many people at once (one set of queries, not one per person).
 * None of it changes marks. The person's own card and the team leaderboard both use this, so they always agree.
 */
export async function computeRecognition(prisma: PrismaService, ids: string[], period?: { start: Date; end: Date }, now = new Date()): Promise<Map<string, PersonRecognition>> {
  const out = new Map<string, PersonRecognition>();
  if (ids.length === 0) return out;
  const holidays = getOrgHolidays();
  // With a period (the one being looked at on the scorecard) everything is judged inside it, so somebody with nothing in that period gets no badge from it.
  const since = period?.start ?? new Date(now.getTime() - 90 * DAY);
  const until = period?.end ?? now;
  const inWindow = { gte: since, lte: until };

  const [finishedAll, kudos] = await Promise.all([
    prisma.task.findMany({
      where: { AND: [doingWhere({ in: ids })], deletedAt: null, isGroup: false, status: { category: 'done' }, completedAt: inWindow, dueDate: { not: null } },
      select: { workMode: true, collaborators: { where: { status: 'accepted' }, select: { userId: true } }, assigneeId: true, dueDate: true, heldDays: true, graceDays: true, completedAt: true, lastReviewSubmittedAt: true, overdueWaived: true },
      orderBy: { completedAt: 'desc' },
      take: 5000,
    }),
    prisma.kudos.groupBy({ by: ['toId', 'byManager'], where: { toId: { in: ids }, createdAt: inWindow }, _count: { _all: true } }),
  ]);

  type Finished = (typeof finishedAll)[number];
  const onTime = (t: Finished) => {
    const end = t.lastReviewSubmittedAt && t.lastReviewSubmittedAt <= t.completedAt! ? t.lastReviewSubmittedAt : t.completedAt!;
    return t.overdueWaived || !isOverdueOnBusinessDay(effectiveDueDate(t.dueDate!, t.heldDays, holidays), end, holidays, t.graceDays);
  };

  for (const id of ids) {
    // (a group project finished counts for everyone on it)
    const finished = finishedAll.filter((t) => t.assigneeId === id || (t.workMode === 'group' && t.collaborators.some((c) => c.userId === id)));
    let streak = 0;
    for (const t of finished) {
      if (!onTime(t)) break;
      streak++;
    }
    // the period counts the same finished work as the scorecard, Home and Timeline: by the day the finish is counted on (India time)
    const india = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    const lastMonth = period
      ? finished.filter((t) => countedFinishDay(india(t.completedAt!), effectiveDueDate(t.dueDate!, t.heldDays, holidays).toISOString().slice(0, 10)) >= india(period.start))
      : finished.filter((t) => t.completedAt!.getTime() > now.getTime() - 30 * DAY);
    const span = period ? 'in this period' : 'in the last 30 days';
    const lateLastMonth = lastMonth.filter((t) => !onTime(t)).length;
    const finishedLastMonth = lastMonth.length;

    const mine = kudos.filter((k) => k.toId === id);
    const thanks = mine.reduce((a, k) => a + k._count._all, 0);
    const fromLeaders = mine.filter((k) => k.byManager).reduce((a, k) => a + k._count._all, 0);

    // Only two badges are given: Clean month (here) and Worked outside hours (added by the leaderboard and the scorecard, which know the overtime).
    const badges: Badge[] = [];
    if (finishedLastMonth >= 3 && lateLastMonth === 0) badges.push({ key: 'clean_month', label: 'Clean month', detail: `${finishedLastMonth} tasks and subtasks finished ${span} and none of them late` });
    out.set(id, { streak, badges, thanks, fromLeaders });
  }
  return out;
}
