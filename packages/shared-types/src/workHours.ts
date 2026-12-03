import { DEFAULT_TIME_ZONE, zonedInstant } from './dayHalves';

/**
 * Working time by the hour. A working day is 8 hours: 9:30 AM to 1:30 PM and 2:30 PM to 6:30 PM (the hour from 1:30 to 2:30 PM is lunch and is
 * never counted). Time on hold or in review, and the part of a day a task was being worked, are counted in these working minutes, so
 * an hour is an hour whatever time of day it falls.
 */
export const WORKDAY_BLOCKS: readonly [number, number][] = [
  [9 * 60 + 30, 13 * 60 + 30],
  [14 * 60 + 30, 18 * 60 + 30],
];
export const WORKDAY_MINUTES = WORKDAY_BLOCKS.reduce((a, [s, e]) => a + (e - s), 0); // 480

/** The working minutes of one calendar day (YYYY-MM-DD) that fall inside [from, to). */
export function workMinutesOnDay(dayKey: string, from: Date, to: Date, tz: string = DEFAULT_TIME_ZONE): number {
  let total = 0;
  for (const [s, e] of WORKDAY_BLOCKS) {
    const a = zonedInstant(dayKey, s, tz).getTime();
    const b = zonedInstant(dayKey, e, tz).getTime();
    const lo = Math.max(a, from.getTime());
    const hi = Math.min(b, to.getTime());
    if (hi > lo) total += Math.round((hi - lo) / 60_000);
  }
  return total;
}

/** The working minutes between two moments: weekends and the given holidays do not count, lunch is not counted. */
export function workingMinutesBetween(from: Date, to: Date, holidays: ReadonlySet<string> = new Set(), tz: string = DEFAULT_TIME_ZONE): number {
  if (!(to > from)) return 0;
  let total = 0;
  const cursor = new Date(from.getTime() - 86_400_000);
  const last = to.getTime() + 86_400_000;
  while (cursor.getTime() <= last) {
    const key = cursor.toISOString().slice(0, 10);
    const dow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6 && !holidays.has(key)) total += workMinutesOnDay(key, from, to, tz);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return total;
}

/** "3 hours", "1 hour 30 minutes", "45 minutes": minutes of working time in words. */
export function hoursText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  const hp = h ? `${h} hour${h === 1 ? '' : 's'}` : '';
  const mp = r ? `${r} minute${r === 1 ? '' : 's'}` : '';
  return [hp, mp].filter(Boolean).join(' ') || '0 minutes';
}

/** How much of a working day somebody has to wait before that day counts for the end date: 3 hours. */
export const HOLD_DAY_THRESHOLD_MINUTES = 180;

/**
 * The working days the end date moves for a stretch of waiting (On Hold or In Review, all stretches of a task added together). Every full 8-hour
 * day counts, and so does a left-over part of a day only when it is at least 3 hours. So 1 minute to 2 hours 59 minutes moves nothing, 3 hours
 * to 10 hours 59 minutes is 1 day, 11 hours is 2 days, 19 hours is 3 days.
 */
export function holdDaysFor(minutes: number): number {
  if (!(minutes > 0)) return 0;
  const rest = minutes % WORKDAY_MINUTES;
  return Math.floor(minutes / WORKDAY_MINUTES) + (rest >= HOLD_DAY_THRESHOLD_MINUTES ? 1 : 0);
}

/** How many more minutes of waiting are needed before the end date moves by one more day. */
export function holdMinutesUntilNextDay(minutes: number): number {
  const m = Math.max(0, minutes);
  const rest = m % WORKDAY_MINUTES;
  return rest < HOLD_DAY_THRESHOLD_MINUTES ? HOLD_DAY_THRESHOLD_MINUTES - rest : WORKDAY_MINUTES + HOLD_DAY_THRESHOLD_MINUTES - rest;
}

/** Whole working days a stretch of working minutes needs, a started day counting as a whole one (3 hours is a day, 8 hours is a day, 9 hours is two). Not used for holds: see holdDaysFor. */
export function workingDaysFor(minutes: number): number {
  return minutes <= 0 ? 0 : Math.ceil(minutes / WORKDAY_MINUTES);
}
