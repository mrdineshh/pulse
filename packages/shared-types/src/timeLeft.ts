import { DEFAULT_TIME_ZONE, zonedInstant } from './dayHalves';
import { getOrgHolidays, isWorkingDay } from './workdays';
import { WORKDAY_BLOCKS, WORKDAY_MINUTES, workMinutesOnDay } from './workHours';

/** The end of the working day (6:30 PM), in minutes from midnight. */
export const WORKDAY_END_MINUTE = WORKDAY_BLOCKS[WORKDAY_BLOCKS.length - 1][1];

const nextDay = (key: string): string => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const dayKeyIn = (d: Date, tz: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/**
 * The time still LEFT on a task, by the clock: what remains of today until 6:30 PM (without lunch) when today is one of its days, plus a full
 * share for every working day after today up to its end date. A share is 8 hours (4 for a half day, the planned hours for an hours-per-day
 * task). Weekends and holidays count nothing. Whole hours, a part hour not counted, so what is used (every started hour) and what is left add
 * up to the plan.
 */
export function timeLeftMinutes(i: {
  /** First and last day of the task, YYYY-MM-DD (the end date already moved for holds). */
  startKey: string | null;
  endKey: string;
  now?: Date;
  perDayMinutes?: number;
  holidays?: ReadonlySet<string>;
  tz?: string;
}): number {
  const now = i.now ?? new Date();
  const tz = i.tz ?? DEFAULT_TIME_ZONE;
  const holidays = i.holidays ?? getOrgHolidays();
  const perDay = Math.max(0, Math.min(WORKDAY_MINUTES, i.perDayMinutes ?? WORKDAY_MINUTES));
  const todayKey = dayKeyIn(now, tz);
  let cursor = i.startKey && i.startKey > todayKey ? i.startKey : todayKey;
  let total = 0;
  for (let guard = 0; cursor <= i.endKey && guard < 800; guard++, cursor = nextDay(cursor)) {
    if (!isWorkingDay(cursor, holidays)) continue;
    if (cursor === todayKey) total += Math.min(perDay, workMinutesOnDay(cursor, now, zonedInstant(cursor, WORKDAY_END_MINUTE, tz), tz));
    else total += perDay;
  }
  return Math.floor(total / 60) * 60;
}

/** How much waiting on a day makes that day count, when the task is still waiting at the end of it: 3 hours of working time. */
export const HOLD_END_OF_DAY_MINUTES = 180;

/**
 * The working days the end date moves because a task waited On Hold or In Review: one for every working day on which it was STILL waiting at
 * 6:30 PM and had waited 3 hours or more of that day. A wait that is over before 6:30 PM, or that began too late in the day, moves nothing.
 * A day whose 6:30 PM has not come yet does not count. `intervals` are the waits (they do not overlap).
 */
export function heldDaysAtDayEnd(
  intervals: [Date, Date][],
  isWorking: (dayKey: string) => boolean = (k) => isWorkingDay(k),
  tz: string = DEFAULT_TIME_ZONE,
): number {
  const live = intervals.filter(([a, b]) => b.getTime() > a.getTime());
  if (live.length === 0) return 0;
  const first = dayKeyIn(new Date(Math.min(...live.map(([a]) => a.getTime()))), tz);
  const last = dayKeyIn(new Date(Math.max(...live.map(([, b]) => b.getTime()))), tz);
  let days = 0;
  for (let key = first, guard = 0; key <= last && guard < 800; guard++, key = nextDay(key)) {
    if (!isWorking(key)) continue;
    const end = zonedInstant(key, WORKDAY_END_MINUTE, tz).getTime();
    if (!live.some(([a, b]) => a.getTime() < end && b.getTime() >= end)) continue;
    const waited = live.reduce((sum, [a, b]) => sum + workMinutesOnDay(key, a, b, tz), 0);
    if (waited >= HOLD_END_OF_DAY_MINUTES) days++;
  }
  return days;
}

/**
 * A finished task belongs to the month of its END date (the owner's rule of 2026-11-27): marked Completed in a later month, it still belongs to
 * the end date's month. Marked Completed in that month or before it, it counts on the day it was completed. Takes and returns YYYY-MM-DD.
 */
export function countedFinishDay(finishKey: string, endKey: string | null | undefined): string {
  return endKey && endKey.slice(0, 7) < finishKey.slice(0, 7) ? endKey : finishKey;
}

/** The day a day's marks are placed on: work done after the month of the end date stays in that month (placed on the end date). */
export function markDay(workedKey: string, endKey: string | null | undefined): string {
  return endKey && endKey.slice(0, 7) < workedKey.slice(0, 7) ? endKey : workedKey;
}

/**
 * Was a task held on this past day, for a calendar? The same test that moves the end date: still waiting at 6:30 PM and 3 hours or more of
 * that day's working time spent waiting. Otherwise it was a worked day.
 */
export function heldOnDay(spans: { from: string | Date; to: string | Date | null }[], dayKey: string, now: Date = new Date(), tz: string = DEFAULT_TIME_ZONE): boolean {
  const close = zonedInstant(dayKey, WORKDAY_END_MINUTE, tz).getTime();
  let waited = 0;
  let atClose = false;
  for (const s of spans) {
    const from = new Date(s.from);
    const to = s.to ? new Date(s.to) : now;
    waited += workMinutesOnDay(dayKey, from, to, tz);
    if (from.getTime() <= close && (!s.to || to.getTime() > close)) atClose = true;
  }
  return atClose && waited >= HOLD_END_OF_DAY_MINUTES;
}
