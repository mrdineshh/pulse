/**
 * Business-day math — due dates/overdue status skip weekends
 * and the assignee's regional holidays, confirmed directly with the user ("it should skip
 * weekends and holidays. it should calculate only the business days").
 */

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

function toDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function isBusinessDay(date: Date, holidayDateKeys: ReadonlySet<string>): boolean {
  return !isWeekend(date) && !holidayDateKeys.has(toDateKey(date));
}

/**
 * Counts business days strictly after `from` up to and including `to`. Used to answer "how
 * many working days has this task been late" — a task isn't considered later just because a
 * weekend or holiday passed with no work expected.
 */
export function countBusinessDaysBetween(from: Date, to: Date, holidayDateKeys: ReadonlySet<string>): number {
  if (to <= from) return 0;
  let count = 0;
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()));
  cursor.setUTCDate(cursor.getUTCDate() + 1);
  while (cursor <= end) {
    if (isBusinessDay(cursor, holidayDateKeys)) count++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

/**
 * The grace day is given once per task: a task whose end date was reset (reopened, sent back, handed to a new owner) has graceDays 0.
 * A task is overdue once more than one business day has passed after its due date. The first working day after the end date is a day
 * of grace: people may have forgotten to mark the task complete, so they are reminded that day, and only if it is still not marked
 * does it become overdue (they can then ask for the completion to be counted on the end date itself). Weekends and holidays never count.
 */
export const GRACE_BUSINESS_DAYS = 1;
export function isOverdueOnBusinessDay(dueDate: Date, now: Date, holidayDateKeys: ReadonlySet<string>, graceDays: number = GRACE_BUSINESS_DAYS): boolean {
  return countBusinessDaysBetween(dueDate, now, holidayDateKeys) > Math.max(0, graceDays);
}

/** The date that is `days` working days after `from` (weekends and holidays skipped). 0 days returns the same day. */
export function addBusinessDays(from: Date, days: number, holidayDateKeys: ReadonlySet<string>): Date {
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  let left = Math.max(0, Math.floor(days));
  let guard = 0;
  while (left > 0 && guard++ < 800) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (isBusinessDay(cursor, holidayDateKeys)) left--;
  }
  return cursor;
}

/**
 * The end date a task is judged against: its end date moved later by the working days it spent On Hold, so waiting for a customer,
 * or for somebody else, is never held against the person doing the work.
 */
export function effectiveDueDate(dueDate: Date, heldDays: number, holidayDateKeys: ReadonlySet<string>): Date {
  return heldDays > 0 ? addBusinessDays(dueDate, heldDays, holidayDateKeys) : dueDate;
}

/**
 * From 1 October 2026 a task counts only from its start date to its end date (extensions and hold days included) and never after the day
 * it was finished. Approved overtime and approved marks are separate and are not limited by this.
 */
export const TASK_WINDOW_FROM = '2026-10-01';
export function inTaskWindow(day: string, start: string, end: string | null, finish: string | null): boolean {
  if (day < TASK_WINDOW_FROM) return true;
  const last = finish && (!end || finish < end) ? finish : end;
  if (last === null) return day >= start;
  // (work finished before its planned start still has its finishing day)
  return day <= last && day >= (last < start ? last : start);
}

/**
 * Half days a task spent on hold: for every working day, the morning half counts when the task was on hold at the middle of it, and so does the
 * afternoon half. Two halves make a day. This is the same rule that counts the days of work, so a day is never counted as both.
 */
export function holdHalvesInIntervals(intervals: [Date, Date][], holidayDateKeys: ReadonlySet<string>, halfMarks: (dayKey: string) => [Date, Date]): number {
  const halves = new Set<string>();
  for (const [a, b] of intervals) {
    const cursor = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate() - 1));
    const end = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + 1);
    let guard = 0;
    while (cursor.getTime() <= end && guard++ < 800) {
      const key = cursor.toISOString().slice(0, 10);
      if (isBusinessDay(cursor, holidayDateKeys)) {
        const [m, p] = halfMarks(key);
        if (m.getTime() >= a.getTime() && m.getTime() < b.getTime()) halves.add(`${key}|m`);
        if (p.getTime() >= a.getTime() && p.getTime() < b.getTime()) halves.add(`${key}|a`);
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }
  return halves.size;
}

/**
 * Working minutes a task spent paused (On Hold, In Review or on leave): the intervals are joined first, so time that is both on hold and on leave
 * is counted once, and only working time of working days counts (weekends, holidays, nights and the lunch hour never do).
 */
export function holdMinutesInIntervals(intervals: [Date, Date][], holidayDateKeys: ReadonlySet<string>, workMinutesOnDay: (dayKey: string, from: Date, to: Date) => number): number {
  const sorted = intervals.filter(([a, b]) => b.getTime() > a.getTime()).sort((x, y) => x[0].getTime() - y[0].getTime());
  const merged: [Date, Date][] = [];
  for (const [a, b] of sorted) {
    const last = merged[merged.length - 1];
    if (last && a.getTime() <= last[1].getTime()) { if (b.getTime() > last[1].getTime()) last[1] = b; }
    else merged.push([a, b]);
  }
  let total = 0;
  for (const [a, b] of merged) {
    const cursor = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate() - 1));
    const end = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + 1);
    let guard = 0;
    while (cursor.getTime() <= end && guard++ < 800) {
      if (isBusinessDay(cursor, holidayDateKeys)) total += workMinutesOnDay(cursor.toISOString().slice(0, 10), a, b);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }
  return total;
}

/**
 * A half day task is one single day of work counted in days. The mark set when it was created stays on the record when the task is later
 * given more days or changed to hours, so it only counts while the task still starts and ends on the same day.
 */
export function isHalfDay(t: { dayPortion?: string | null; estimateUnit?: string | null; startDate?: Date | null; dueDate?: Date | null }): boolean {
  return !!t.dayPortion && t.estimateUnit !== 'hours' && t.startDate?.toISOString().slice(0, 10) === t.dueDate?.toISOString().slice(0, 10);
}
