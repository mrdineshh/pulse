/**
 * Working-day math shared by the API and the web app. A working day is Mon-Fri that is not an
 * organisation holiday. Holidays come from the admin "Holidays" settings (auto-synced Indian
 * calendar + any extra leaves); each runtime loads them once via setOrgHolidays() so every
 * budget, due-date and progress calculation skips the same days.
 */

let orgHolidays: ReadonlySet<string> = new Set();

/** Replace the organisation holiday set (keys are `YYYY-MM-DD`). */
export function setOrgHolidays(keys: Iterable<string>): void {
  orgHolidays = new Set(keys);
}

export function getOrgHolidays(): ReadonlySet<string> {
  return orgHolidays;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function toUtcDay(d: Date | string): number {
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return Date.parse(d);
  const date = typeof d === 'string' ? new Date(d) : d;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function dayKey(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

export function isWorkingDay(date: Date | string, holidays: ReadonlySet<string> = orgHolidays): boolean {
  const ms = toUtcDay(date);
  const dow = new Date(ms).getUTCDay();
  return dow !== 0 && dow !== 6 && !holidays.has(dayKey(ms));
}

/**
 * The days a piece of work counted in days is planned over: its working days. Work planned only on weekend or holiday days counts every one
 * of those days (a Saturday and Sunday task is 2 days, 16 hours, never 1). Never less than 1. Every screen and the server use this.
 */
export function countPlannedDays(start: Date | string, end: Date | string, holidays: ReadonlySet<string> = orgHolidays): number {
  const working = countWorkingDays(start, end, holidays);
  if (working > 0) return working;
  const first = toUtcDay(start);
  const last = toUtcDay(end);
  if (Number.isNaN(first) || Number.isNaN(last) || last < first) return 1;
  return Math.round((last - first) / DAY_MS) + 1;
}

/** The days (YYYY-MM-DD) counted by countPlannedDays: the working days, or every day when the range holds none. Empty when the range is empty or invalid. */
export function plannedDayList(start: Date | string, end: Date | string, holidays: ReadonlySet<string> = orgHolidays): string[] {
  const first = toUtcDay(start);
  const last = toUtcDay(end);
  if (Number.isNaN(first) || Number.isNaN(last) || last < first) return [];
  const all: string[] = [];
  for (let c = first; c <= last; c += DAY_MS) all.push(dayKey(c));
  const working = all.filter((k) => isWorkingDay(k, holidays));
  return working.length ? working : all;
}

/** Working days in [start, end] inclusive; 0 when the range is empty or invalid. */
export function countWorkingDays(
  start: Date | string,
  end: Date | string,
  holidays: ReadonlySet<string> = orgHolidays,
): number {
  let cursor = toUtcDay(start);
  const last = toUtcDay(end);
  if (Number.isNaN(cursor) || Number.isNaN(last) || last < cursor) return 0;
  let count = 0;
  while (cursor <= last) {
    if (isWorkingDay(new Date(cursor), holidays)) count++;
    cursor += DAY_MS;
  }
  return count;
}

/** Name-only helper for UI hints: the holiday set can carry names via a separate map. */
export function isHoliday(date: Date | string, holidays: ReadonlySet<string> = orgHolidays): boolean {
  return holidays.has(dayKey(toUtcDay(date)));
}

/** The day that is `days` working days before `from` (weekends and holidays skipped). 0 days returns `from` itself, as a UTC day. */
export function subtractWorkingDays(from: Date | string, days: number, holidays: ReadonlySet<string> = orgHolidays): Date {
  let cursor = toUtcDay(from);
  let left = Math.max(0, Math.floor(days));
  let guard = 0;
  while (left > 0 && guard++ < 800) {
    cursor -= DAY_MS;
    if (isWorkingDay(new Date(cursor), holidays)) left--;
  }
  return new Date(cursor);
}
