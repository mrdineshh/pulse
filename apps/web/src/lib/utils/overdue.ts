import { countWorkingDays } from '@taskapp/shared-types';

const pad = (n: number) => String(n).padStart(2, '0');
const localKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const nextDay = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return localKey(new Date(y, m - 1, d + 1));
};

/**
 * The overdue rule, the same one the server uses for the lists, dashboards, reminders and scorecards.
 * The first working day after the end date is a day of grace (people may only have forgotten to mark the task complete, so they are reminded that
 * day); the task is overdue once more than that has passed. Weekends and holidays never count. `graceDays` is 1 normally and 0 for a task whose end
 * date was reset (reopened, sent back, handed to someone new). `asOf` is the day it was finished (for completed tasks) or today.
 */
export function isOverdueDate(due: string | Date | null | undefined, asOf?: string | Date | null, graceDays: number = 1): boolean {
  if (!due) return false;
  const dueKey = typeof due === 'string' ? due.slice(0, 10) : due.toISOString().slice(0, 10);
  const asOfKey = asOf ? (typeof asOf === 'string' ? localKey(new Date(asOf)) : localKey(asOf)) : localKey(new Date());
  if (asOfKey <= dueKey) return false;
  return countWorkingDays(nextDay(dueKey), asOfKey) > Math.max(0, graceDays);
}

/** The overdue test for a task row: past entries recorded for dates that were already over are never overdue (unless a manager marked them). */
export function isTaskOverdue(task: { is_overdue?: boolean; due_date?: string | null; effective_due_date?: string | null; grace_days?: number | null; overdue_exempt?: boolean; overdue_waived?: boolean; overdueWaived?: boolean } | null | undefined): boolean {
  // the server's own verdict (it knows the owner's holidays, the days on hold and every exception): when it is there, every screen shows exactly it
  if (typeof task?.is_overdue === 'boolean') return task.is_overdue;
  // (a screen that was handed no verdict works it out with the same rule)
  // waiting for review, on hold or waiting for an answer to a request for more time is never the person's fault
  if (!task || task.overdue_waived || task.overdueWaived || task.overdue_exempt) return false;
  // the end date moved later by the working days the task waited On Hold
  return isOverdueDate(task.effective_due_date ?? task.due_date, undefined, task.grace_days ?? 1);
}

/** The end date to show and sort by: the stored end date moved later by the working days the task waited On Hold. */
export function endOf(t: unknown): string | null {
  const x = t as { effective_due_date?: string | null; effectiveDueDate?: string | null; due_date?: string | null; dueDate?: string | null } | null | undefined;
  return x?.effective_due_date ?? x?.effectiveDueDate ?? x?.due_date ?? x?.dueDate ?? null;
}
