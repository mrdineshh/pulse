import type { PrismaService } from '../prisma/prisma.service';
import { getOrgTimezone, workDayEndFor } from '../common/time.util';

/**
 * Stops every running clock of one person and banks what they worked (never past 6:30 PM of the day the clock started, never more than
 * 12 hours), so locking someone out or deactivating them does not throw away the hours already worked. Used where TasksService is not at hand.
 */
export async function stopClocksOf(prisma: PrismaService, userId: string, note: string): Promise<number> {
  const tz = await getOrgTimezone(prisma);
  const endOf = (from: Date) => {
    const dayEnd = workDayEndFor(from, tz);
    return dayEnd && dayEnd.getTime() < Date.now() ? dayEnd : new Date();
  };
  const minutesOf = (from: Date, to: Date) => Math.min(12 * 60, Math.round(Math.max(0, to.getTime() - from.getTime()) / 60000));
  let banked = 0;
  const touched = new Set<string>();

  const own = await prisma.task.findMany({ where: { assigneeId: userId, timerStartedAt: { not: null } }, select: { id: true, timerStartedAt: true, estimateUnit: true } });
  for (const t of own) {
    // claim the clock first so a sweeper running at the same moment cannot bank the same run
    const claimed = await prisma.task.updateMany({ where: { id: t.id, timerStartedAt: t.timerStartedAt }, data: { timerStartedAt: null } });
    if (claimed.count === 0) continue;
    const to = endOf(t.timerStartedAt!);
    const minutes = minutesOf(t.timerStartedAt!, to);
    if (minutes > 0 && t.estimateUnit === 'hours') {
      await prisma.timeLog.create({ data: { taskId: t.id, userId, minutes, note, loggedAt: to } });
      banked += minutes;
    }
    touched.add(t.id);
  }

  const shared = await prisma.taskCollaborator.findMany({ where: { userId, timerStartedAt: { not: null } }, select: { id: true, taskId: true, timerStartedAt: true, task: { select: { estimateUnit: true } } } });
  for (const c of shared) {
    const claimed = await prisma.taskCollaborator.updateMany({ where: { id: c.id, timerStartedAt: c.timerStartedAt }, data: { timerStartedAt: null } });
    if (claimed.count === 0) continue;
    const to = endOf(c.timerStartedAt!);
    const minutes = minutesOf(c.timerStartedAt!, to);
    if (minutes > 0 && c.task.estimateUnit === 'hours') {
      await prisma.timeLog.create({ data: { taskId: c.taskId, userId, minutes, note, loggedAt: to } });
      banked += minutes;
    }
    touched.add(c.taskId);
  }

  for (const id of touched) {
    const sum = await prisma.timeLog.aggregate({ where: { taskId: id }, _sum: { minutes: true } });
    await prisma.task.update({ where: { id }, data: { totalLoggedMinutes: sum._sum.minutes ?? 0 } });
  }
  return banked;
}
