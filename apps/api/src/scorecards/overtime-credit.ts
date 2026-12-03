/**
 * What one approved overtime day is worth, in minutes of work.
 *
 * A day-based task has no clock, so a claim for a weekend or a holiday counts as a whole working day (8 hours) for every day claimed, whatever
 * hours were typed. A claim for an ordinary working day (an early start, a late evening) and every claim on an hours-per-day task is counted
 * by the hours given, as before.
 */
export const WHOLE_DAY_MINUTES = 8 * 60;
/** The most that counts for one person on one ordinary day of overtime. */
export const OVERTIME_DAY_CAP_MINUTES = 4 * 60;

export interface OvertimeDayInput {
  /** The task is counted in days (it has no clock). */
  dayBased: boolean;
  /** The day is a weekend or a company holiday for that person. */
  offDay: boolean;
  /** The minutes asked for in the whole claim, and how many days the claim covers. */
  claimedMinutes: number;
  claimDays: number;
}

export function overtimeDayCredit(i: OvertimeDayInput): { minutes: number; whole: boolean } {
  if (i.dayBased && i.offDay) return { minutes: WHOLE_DAY_MINUTES, whole: true };
  return { minutes: i.claimedMinutes / Math.max(1, i.claimDays), whole: false };
}

/** The most one person can be credited for overtime on one day: a whole day for a whole-day claim, otherwise 4 hours. */
export function overtimeDayCap(whole: boolean, piece: boolean): number {
  return whole || piece ? WHOLE_DAY_MINUTES : OVERTIME_DAY_CAP_MINUTES;
}

/** The days of a claim from first to last (at most 60), as YYYY-MM-DD. */
export function claimDays(first: string, last: string | null | undefined): string[] {
  const out: string[] = [];
  const cur = new Date(`${first}T00:00:00Z`);
  const end = new Date(`${last || first}T00:00:00Z`);
  for (let n = 0; cur <= end && n < 60; n++) { out.push(cur.toISOString().slice(0, 10)); cur.setUTCDate(cur.getUTCDate() + 1); }
  return out.length ? out : [first];
}

/** The minutes one whole approved claim is worth (before the one-day-a-day limit across tasks): a whole day for each weekend or holiday on a day-based task. */
export function claimMinutes(claim: { day: string; endDay?: string | null; minutes: number }, dayBased: boolean, isOffDay: (dayKey: string) => boolean): number {
  const days = claimDays(claim.day, claim.endDay);
  return days.reduce((sum, d) => sum + overtimeDayCredit({ dayBased, offDay: isOffDay(d), claimedMinutes: claim.minutes, claimDays: days.length }).minutes, 0);
}

/**
 * A day-based task or subtask planned entirely on weekend or holiday days (every day from its start date to its end date is off) is overtime by
 * itself: nobody has to ask. The days that have already come count as whole off days once the work has started (or finished).
 */
export function autoOffDays(
  t: { startDate: Date | null; dueDate: Date | null; estimateUnit: string | null; category: string; hasSubtasks: boolean },
  dayKey: (d: Date) => string,
  isOff: (day: string) => boolean,
  nowKey: string,
): string[] {
  if (!t.startDate || !t.dueDate || t.estimateUnit === 'hours' || t.hasSubtasks || t.category === 'todo' || t.category === 'cancelled') return [];
  const days = claimDays(dayKey(t.startDate), dayKey(t.dueDate));
  if (days.length === 0 || !days.every(isOff)) return [];
  return days.filter((d) => d <= nowKey);
}

/**
 * Does a piece of work count by the task's own dates, whatever the minutes it took? True when
 *  - the task is planned wholly on weekend or holiday days (each of those days counts whole, see autoOffDays), or
 *  - it started on an earlier day than the piece (those days are work already done, and count in full).
 * Such a task is never cut down to "the hours it took" just because it was ticked off in the evening or on a weekend. That short-piece
 * rule is only for work that began and ended in the same stretch outside working hours.
 */
export function countedByItsDates(
  t: { startDate: Date | null; dueDate: Date | null; estimateUnit: string | null; category: string; hasSubtasks: boolean },
  pieceDay: string,
  dayKey: (d: Date) => string,
  isOff: (day: string) => boolean,
  nowKey: string,
): boolean {
  if (autoOffDays(t, dayKey, isOff, nowKey).length > 0) return true;
  return !!t.startDate && dayKey(t.startDate) < pieceDay;
}
