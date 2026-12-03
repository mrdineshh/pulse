import type { Prisma } from '@prisma/client';

/**
 * A subtask lives inside its parent task: it is not a separate task, so it never counts as one in lists, dashboards, stats or
 * reports. (The member tasks of a group are different: they are the real tasks of that group, so they stay.)
 * Use it as `AND: [NOT_A_SUBTASK]` so it never collides with another `OR` in the same where.
 */
export const NOT_A_SUBTASK: Prisma.TaskWhereInput = {
  OR: [{ parentTaskId: null }, { parentTask: { is: { isGroup: true } } }],
};

/** The piece of work a task belongs to: its main task when it is a subtask, otherwise itself. */
export function workUnitId(task: { id: string; parentTaskId: string | null; parentTask?: { isGroup: boolean } | null }): string {
  return task.parentTaskId && task.parentTask && !task.parentTask.isGroup ? task.parentTaskId : task.id;
}
