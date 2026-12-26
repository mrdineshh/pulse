import { WORKDAY_BLOCKS, workMinutesOnDay, zonedInstant } from '@taskapp/shared-types';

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
 * What one day of a weekend or holiday task is worth, by the person's own rule for a full-day task (2026-12-26): it counts from 9:30 AM until the
 * task is marked Completed (or until now while it is open), in working hours without lunch, every started hour, at most 8. Time on hold or in
 * review is left out. A day that is over while the task is still open counts up to its end; a day after the day it was completed counts nothing.
 * Work started and finished before 9:30 AM counts the time it really took.
 * A task created at 5:00 PM or later on that day counts from the time it was created instead, by the clock: to the finish when it was
 * finished that same day, otherwise only up to 7:00 PM (the owner's rule, 2026-12-26).
 */
export function offDayMinutes(
  t: { createdAt: Date; completedAt: Date | null; initialActive?: boolean; statusEvents: ReadonlyArray<{ at: Date; toActive: boolean; paused?: boolean }> },
  day: string,
  now: Date,
  dayKey: (d: Date) => string,
): number {
  const done = t.completedAt ? dayKey(t.completedAt) : null;
  if (done && day > done) return 0;
  const evening = dayKey(t.createdAt) === day && t.createdAt >= zonedInstant(day, 17 * 60);
  // a finish day claimed afterwards is stored as 12:00 UTC, not a real time: for an evening task the click on Completed that day is the end
  const click = t.statusEvents[t.statusEvents.length - 1]?.at;
  const claimed = evening && !!t.completedAt?.toISOString().endsWith('T12:00:00.000Z') && !!click && dayKey(click) === day;
  // the day ends when the task was completed, or now, or at midnight if it is over
  const midnight = new Date(zonedInstant(day, 0).getTime() + 24 * 60 * 60_000);
  const until = (claimed ? click : t.completedAt) ?? now;
  const last = evening && done !== day ? zonedInstant(day, 19 * 60) : midnight;
  const end = until < last ? until : last;
  const holds: Array<[Date, Date]> = [];
  let held: Date | null = null;
  for (const e of t.statusEvents) {
    if (e.paused) held ??= e.at;
    else if (held) { holds.push([held, e.at]); held = null; }
  }
  if (held) holds.push([held, end]);
  const first = t.initialActive ? t.createdAt : t.statusEvents.find((e) => e.toActive)?.at ?? t.createdAt;
  // a day on which the task was there and had not been started earns nothing (work typed in afterwards is not affected)
  if (dayKey(t.createdAt) <= day && dayKey(first) > day) return 0;
  const startedToday = dayKey(first) === day && first <= end;
  const nine = zonedInstant(day, WORKDAY_BLOCKS[0][0]);
  // created in the evening, or all of it before the working day began: the time it really took
  const byClock = evening || (startedToday && end <= nine);
  const from = evening ? t.createdAt : byClock ? first : nine;
  const count = (a: Date, b: Date) => (b <= a ? 0 : byClock ? (b.getTime() - a.getTime()) / 60_000 : workMinutesOnDay(day, a, b));
  const waited = holds.reduce((sum, [a, b]) => sum + count(a > from ? a : from, b < end ? b : end), 0);
  let minutes = count(from, end) - waited;
  // begun before 9:30 AM: working on past 9:30 never pays less than stopping there
  if (startedToday && !byClock && first < nine) minutes = Math.max(minutes, (Math.min(end.getTime(), nine.getTime()) - first.getTime()) / 60_000);
  // a finished piece of work is never worth nothing
  if (day === done && (startedToday || evening) && minutes <= 0) minutes = 1;
  return Math.min(WHOLE_DAY_MINUTES, Math.ceil(Math.max(0, minutes) / 60) * 60);
}

/** Shares a day's limit between several tasks in whole hours, so that what is shown never adds up to more than the limit. */
export function shareWholeHours(minutes: number[], cap: number): number[] {
  const total = minutes.reduce((a, b) => a + b, 0);
  // more tasks than hours: everyone keeps their exact share, so that nobody's work is lost
  if (minutes.length > cap / 60) return minutes.map((m) => (m * cap) / total);
  // up to an hour each first, then the rest by what each has left over, so nobody gets more than they worked
  const out = minutes.map((m) => Math.min(60, m));
  const over = minutes.map((m, i) => m - out[i]);
  const rest = cap - out.reduce((a, b) => a + b, 0);
  const sum = over.reduce((a, b) => a + b, 0);
  const exact = over.map((m) => (m * rest) / sum);
  exact.forEach((m, i) => { out[i] += Math.floor(m / 60) * 60; });
  const byRest = exact.map((m, i) => [m % 60, i]).sort((a, b) => b[0] - a[0]);
  let left = cap - out.reduce((a, b) => a + b, 0);
  for (const [, i] of byRest) {
    const give = Math.min(60, left, minutes[i] - out[i]);
    out[i] += give;
    left -= give;
  }
  return out;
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
