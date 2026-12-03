/**
 * Reminder e-mails only go out between 8:00 AM and 8:00 PM, so one written at night waits until morning. By then it may no longer be
 * true (the task was completed, its end date moved, the day it spoke about is over), so each one is looked at again just before it is
 * sent. Found on 30 Nov 2026: a "due today" mail arrived the morning after its task had been completed.
 */

/** What the check needs to know about the task a mail is about. */
export interface HeldTask {
  deletedAt: Date | null;
  completedAt: Date | null;
  onHoldSince: Date | null;
  timerStartedAt: Date | null;
  /** The end date it is judged against (moved later by the days it waited), as YYYY-MM-DD. */
  endKey: string | null;
  status: { category: string; isReviewStatus: boolean };
}

/** Reminders that speak about one task and stop being true when that task moves on. */
const ABOUT_A_TASK = new Set(['due_soon', 'due_today', 'grace_day', 'task_overdue', 'task_on_hold', 'clock_in_reminder', 'clock_out_reminder', 'stale_todo_escalation', 'stale_review_escalation', 'sla_breach']);
const ABOUT_THE_END_DATE = new Set(['due_soon', 'due_today', 'grace_day', 'task_overdue']);
/** Mails that speak about "today": on a later day they are old news. */
const FOR_ONE_DAY = new Set(['work_digest', 'review_digest', 'week_warmup', 'grace_day', 'clock_in_reminder']);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const needsTask = (type: string, payload: Record<string, unknown>) => ABOUT_A_TASK.has(type) && typeof payload.taskId === 'string';

const nextDay = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * The words to send now, or null when the mail should not go out at all.
 * `madeKey` is the day the mail was written and `todayKey` the day it is about to be sent, both on the organisation's calendar.
 */
export function stillTrue(type: string, payload: Record<string, unknown>, task: HeldTask | null, madeKey: string, todayKey: string): Record<string, unknown> | null {
  if (FOR_ONE_DAY.has(type) && madeKey !== todayKey) return null;
  if (!needsTask(type, payload)) return payload;
  if (!task || task.deletedAt || task.completedAt || task.status.category === 'done' || task.status.category === 'cancelled') return null;

  const about = typeof payload.dueDate === 'string' ? payload.dueDate : null;
  if (ABOUT_THE_END_DATE.has(type)) {
    // waiting for somebody else is not late, and a later end date makes the old reminder wrong
    if (task.onHoldSince || task.status.isReviewStatus) return null;
    if (about && task.endKey && task.endKey > about) return null;
  }
  switch (type) {
    case 'due_today':
      return about && about !== todayKey ? null : payload;
    case 'due_soon': {
      if (!about) return payload;
      if (about <= todayKey) return null;
      const weekday = WEEKDAYS[new Date(`${about}T00:00:00Z`).getUTCDay()];
      return { ...payload, dayLabel: about === nextDay(todayKey) ? 'tomorrow' : `on ${weekday}` };
    }
    case 'task_on_hold':
      return task.onHoldSince ? payload : null;
    case 'clock_in_reminder':
      return task.status.category === 'in_progress' && !task.timerStartedAt && !task.onHoldSince ? payload : null;
    case 'clock_out_reminder':
      return task.timerStartedAt ? payload : null;
    case 'stale_todo_escalation':
      return task.status.category === 'todo' ? payload : null;
    case 'stale_review_escalation':
      return task.status.isReviewStatus ? payload : null;
    default:
      return payload;
  }
}
