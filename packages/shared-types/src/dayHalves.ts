/**
 * Half days. A working day (9:30 AM to 6:30 PM) is counted in two halves: the morning half (9:30 to 2:00 PM) and the afternoon half
 * (2:00 to 6:30 PM). Whether a task was being worked, or was on hold, in a half is decided by what it was doing at the MIDDLE of that half
 * (11:45 AM and 4:15 PM). So the same rule counts both the days of work and the days on hold, and a day is never counted twice.
 *
 * This is internal counting only: nothing on screen says morning half or afternoon half, people see the plain clock time (momentLabel).
 */
export const MORNING_END_MINUTE = 14 * 60;
/** The middle of the morning half (9:30 to 14:00) and of the afternoon half (14:00 to 18:30), as minutes after midnight. */
export const MORNING_MID_MINUTE = 11 * 60 + 45;
export const AFTERNOON_MID_MINUTE = 16 * 60 + 15;

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

/** Where a moment falls in the day, as the plain clock time in the organisation's time zone: "10:30 AM". */
export function momentLabel(d: Date, tz: string = DEFAULT_TIME_ZONE): string {
  return d.toLocaleTimeString('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
}

/** The instant of a given minute of a calendar day (YYYY-MM-DD) in the organisation's time zone. */
export function zonedInstant(dayKey: string, minute: number, tz: string = DEFAULT_TIME_ZONE): Date {
  const guess = new Date(`${dayKey}T00:00:00Z`).getTime() + minute * 60_000;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(guess))
    .reduce<Record<string, string>>((a, p) => ((a[p.type] = p.value), a), {});
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return new Date(guess - (asUtc - guess));
}

/** The middle of the morning half and of the afternoon half of a day: the two moments that decide what the day was spent on. */
export function halfMarks(dayKey: string, tz: string = DEFAULT_TIME_ZONE): [Date, Date] {
  return [zonedInstant(dayKey, MORNING_MID_MINUTE, tz), zonedInstant(dayKey, AFTERNOON_MID_MINUTE, tz)];
}

/** Where each half starts and ends: [morning start, 2:00 PM, end of day]. Used to see which half a finishing moment falls in. */
export function halfEdges(dayKey: string, tz: string = DEFAULT_TIME_ZONE): [Date, Date, Date] {
  return [zonedInstant(dayKey, 0, tz), zonedInstant(dayKey, MORNING_END_MINUTE, tz), zonedInstant(dayKey, 24 * 60, tz)];
}

/**
 * A stretch of time as the working-day halves it covers (for example 1.5 when it covers the morning and afternoon of one day and the
 * morning of the next): a half counts when the stretch includes its middle.
 */
export function halvesCovered(from: Date, to: Date, dayKeys: string[], tz: string = DEFAULT_TIME_ZONE): Map<string, number> {
  const out = new Map<string, number>();
  for (const key of dayKeys) {
    const [m, a] = halfMarks(key, tz);
    let n = 0;
    if (m >= from && m < to) n += 0.5;
    if (a >= from && a < to) n += 0.5;
    if (n > 0) out.set(key, n);
  }
  return out;
}

/** Weekday (Monday to Friday) of a calendar day key, not a holiday. */
function isWorkingKey(dayKey: string, holidays: ReadonlySet<string>): boolean {
  const dow = new Date(`${dayKey}T00:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6 && !holidays.has(dayKey);
}

/**
 * The working time between two moments, in half days (two make a day): weekends and holidays do not count, and a half counts when the stretch
 * includes its middle. For "on hold for 1.5 working days".
 */
export function workingHalvesBetween(from: Date, to: Date, holidays: ReadonlySet<string> = new Set(), tz: string = DEFAULT_TIME_ZONE): number {
  if (!(to > from)) return 0;
  let n = 0;
  const cursor = new Date(from.getTime() - 86_400_000);
  const last = to.getTime() + 86_400_000;
  while (cursor.getTime() <= last) {
    const key = cursor.toISOString().slice(0, 10);
    if (isWorkingKey(key, holidays)) {
      const [m, a] = halfMarks(key, tz);
      if (m >= from && m < to) n++;
      if (a >= from && a < to) n++;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return n;
}

/** "1.5 working days" from a number of half days. */
export function halvesText(halves: number): string {
  const d = halves / 2;
  return `${d} working day${d === 1 ? '' : 's'}`;
}
