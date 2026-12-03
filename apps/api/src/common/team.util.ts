import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Two ways several people share one task (owner, 1 Dec 2026):
 *  - a group project ("group"): everyone works on the same task at the same time, there is one status that anyone on it can move,
 *    and each person earns a share of the task's marks for the days they are on it;
 *  - collaborators ("relay"): one after another, each with their own days and end date.
 */
export const GROUP_MODE = 'group';
export const RELAY_MODE = 'relay';

export const isGroupProject = (task?: { workMode?: string | null } | null): boolean => task?.workMode === GROUP_MODE;

/** A person's time on a group project, as calendar days: counted from `from` up to, not including, `to` (null: still on it). */
export interface Stay {
  from: string;
  to: string | null;
}

const key = (d: Date) => d.toISOString().slice(0, 10);

export function staysOf(row: { joinedOn?: Date | null; leftOn?: Date | null; pastSpans?: unknown; createdAt?: Date }): Stay[] {
  const earlier = Array.isArray(row.pastSpans) ? (row.pastSpans as Stay[]).filter((s) => s && typeof s.from === 'string') : [];
  const from = row.joinedOn ?? row.createdAt;
  return from ? [...earlier, { from: key(from), to: row.leftOn ? key(row.leftOn) : null }] : earlier;
}

export const stayCovers = (stays: readonly Stay[], day: string): boolean => stays.some((s) => s.from <= day && (!s.to || day < s.to));

type Reader = Pick<PrismaService, 'taskCollaborator' | 'task'>;
type TaskRef = { id: string; assigneeId?: string | null; workMode?: string | null };

async function modeOf(prisma: Reader, task: TaskRef): Promise<string | null> {
  if (task.workMode !== undefined) return task.workMode;
  return (await prisma.task.findUnique({ where: { id: task.id }, select: { workMode: true } }))?.workMode ?? null;
}

/** Everyone on a group project now (for any other task: nobody). */
export async function groupMemberIds(prisma: Reader, task: TaskRef): Promise<string[]> {
  if ((await modeOf(prisma, task)) !== GROUP_MODE) return [];
  const rows = await prisma.taskCollaborator.findMany({ where: { taskId: task.id, status: 'accepted' }, select: { userId: true }, orderBy: { position: 'asc' } });
  return rows.map((r) => r.userId);
}

/** Is this person doing the task: its owner, or on the group project now? */
export async function isDoer(prisma: Reader, task: TaskRef, userId: string): Promise<boolean> {
  if (task.assigneeId === userId) return true;
  return (await groupMemberIds(prisma, task)).includes(userId);
}

/** Everyone doing the task now: the owner and, on a group project, every member. */
export async function doersOf(prisma: Reader, task: TaskRef): Promise<string[]> {
  return [...new Set([task.assigneeId, ...(await groupMemberIds(prisma, task))].filter((x): x is string => !!x))];
}

/** Who a loaded task is work for: its owner, or everyone on it when it is a group project (the query loads the accepted collaborators). */
export const peopleOf = (task: { assigneeId: string | null; workMode?: string | null; collaborators?: { userId: string }[] }): string[] =>
  task.workMode === GROUP_MODE && task.collaborators?.length ? task.collaborators.map((c) => c.userId) : task.assigneeId ? [task.assigneeId] : [];

/** The clocked minutes to compare with a task's plan. On a group project the plan is each person's own, so it is the most any one person logged. */
export function minutesAgainstPlan(task: { workMode?: string | null; timeLogs: { minutes: number; userId?: string }[] }): number {
  if (task.workMode !== GROUP_MODE) return task.timeLogs.reduce((sum, l) => sum + l.minutes, 0);
  const per = new Map<string, number>();
  for (const l of task.timeLogs) per.set(l.userId ?? '', (per.get(l.userId ?? '') ?? 0) + l.minutes);
  return Math.max(0, ...per.values());
}

/** Group projects this person is on now. */
export const onGroupProject = (userId: string | { in: string[] }): Prisma.TaskWhereInput => ({ workMode: GROUP_MODE, collaborators: { some: { userId, status: 'accepted' } } });

/** The tasks a person is doing: assigned to them, or a group project they are on. Put it inside an AND when the query already has an OR. */
export const doingWhere = (userId: string | { in: string[] }): Prisma.TaskWhereInput => ({ OR: [{ assigneeId: userId }, onGroupProject(userId)] });
