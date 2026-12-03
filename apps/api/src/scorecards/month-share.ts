/**
 * A task that runs over more than one month (agreed 30 Nov 2026): each month receives the finishing share of the days worked in it on the
 * month's last working day, without waiting for the task to be completed. What a month has received stays there: moving the end date later
 * afterwards, finishing late, or cancelling the task never changes it. A month that closed while the task was still planned to end inside it
 * received nothing then; if the end date is later moved past that month, its finishing share is given with the completion, in the month of
 * the completion, so the closed month is left as it was. A task entered after a month with days in that month counts the same way.
 */
export interface DateNote {
  kind: string;
  fromDate: Date | null;
  toDate: Date | null;
  days: number;
  createdAt: Date;
}

/** The kinds of note that record the end date itself being changed (a hold only counts days on top of it). */
const END_CHANGED = new Set(['edited', 'self_extension', 'reopened', 'sent_back', 'reassigned', 'hold_absorbed']);

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** The last working day of a month ("2026-10"). */
export function lastWorkingDayOf(month: string, isWorkingDay: (key: string) => boolean): string {
  const [y, m] = month.split('-').map(Number);
  const cursor = new Date(Date.UTC(y, m, 0));
  while (cursor.getUTCDate() > 1 && !isWorkingDay(ymd(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 1);
  return ymd(cursor);
}

/**
 * The end date a task had at the close of a day: the typed end date as it was then, and the days it had waited (On Hold, in review, on
 * leave) by then. `dayOf` turns a moment into the organisation's calendar day.
 */
export function endAsOf(due: Date, heldDays: number, notes: DateNote[], onDay: string, dayOf: (d: Date) => string): { due: Date; heldDays: number } {
  const later = notes.filter((n) => dayOf(n.createdAt) > onDay).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const changed = later.find((n) => END_CHANGED.has(n.kind) && n.fromDate);
  // (a date change records the end as it stood just before it, waits included)
  if (changed) return { due: changed.fromDate!, heldDays: 0 };
  const waitedSince = later.filter((n) => n.kind === 'hold').reduce((sum, n) => sum + n.days, 0);
  return { due, heldDays: Math.max(0, heldDays - waitedSince) };
}

export interface MonthContext {
  nowKey: string;
  /** The day the person's part ended (completed, handed over or cancelled); null while it is still theirs. */
  endedKey: string | null;
  /** The month ("YYYY-MM") of the end date the task had at the close of `onDay`; null when it had none. */
  endMonthAsOf: (onDay: string) => string | null;
  isWorkingDay: (key: string) => boolean;
}

/**
 * What a month is to a task:
 *  - 'given': the month closed with the task still open and planned to run past it, so it received its finishing share then;
 *  - 'closed': the month closed with the task still open but planned to end inside it, so it received nothing then;
 *  - 'open': neither (not closed yet, or the work ended inside it).
 */
export function monthState(month: string, c: MonthContext): 'given' | 'closed' | 'open' {
  const last = lastWorkingDayOf(month, c.isWorkingDay);
  if (last > c.nowKey || (c.endedKey !== null && c.endedKey <= last)) return 'open';
  const endMonth = c.endMonthAsOf(last);
  if (endMonth === null) return 'open';
  return endMonth > month ? 'given' : 'closed';
}
