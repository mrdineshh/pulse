/**
 * Emails are only sent between 8:00 AM and 8:00 PM, organisation time. A mail that comes up at night is held and goes out when the
 * window opens (the next 8:00 AM), so nobody is woken by a reminder and nothing is lost.
 */
export const MAIL_OPENS_HOUR = 8;
export const MAIL_CLOSES_HOUR = 20;

/**
 * When a scheduled mail (a report) is really sent: the time it was set for, moved inside the window. One set for 6:00 AM goes at 8:00 AM,
 * one set for 9:00 PM goes at 7:59 PM, so it is never later than 8:00 PM.
 */
export function effectiveSendMinutes(sendAt: string): number {
  const [hh, mm] = sendAt.split(':').map(Number);
  const wanted = (Number.isFinite(hh) ? hh : MAIL_OPENS_HOUR) * 60 + (Number.isFinite(mm) ? mm : 0);
  return Math.min(Math.max(wanted, MAIL_OPENS_HOUR * 60), MAIL_CLOSES_HOUR * 60 - 1);
}

/** Minutes since midnight on the organisation's clock. */
export function minutesOfDay(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/** Is it a time when emails may go out (8:00 up to, not including, 20:00)? */
export function isMailTime(at: Date, timeZone: string): boolean {
  const mins = minutesOfDay(at, timeZone);
  return mins >= MAIL_OPENS_HOUR * 60 && mins < MAIL_CLOSES_HOUR * 60;
}

/** The next moment emails may go out: now if the window is open, otherwise the coming 8:00 AM. */
export function nextMailTime(at: Date, timeZone: string): Date {
  if (isMailTime(at, timeZone)) return at;
  const mins = minutesOfDay(at, timeZone);
  const open = MAIL_OPENS_HOUR * 60;
  const wait = mins < open ? open - mins : 24 * 60 - mins + open;
  // start from the top of the current minute so the result lands exactly on 8:00
  const base = new Date(Math.floor(at.getTime() / 60_000) * 60_000);
  return new Date(base.getTime() + wait * 60_000);
}

/**
 * The Friday summary goes out after the work clock has paused for the day (6:30 PM) and before the mail window closes (8:00 PM).
 * `minutes` is the minutes since midnight on the organisation's clock.
 */
export const WEEKLY_SUMMARY_FROM_MINUTES = 18 * 60 + 30;
export function isWeeklySummaryTime(weekday: string, minutes: number): boolean {
  return weekday === 'Fri' && minutes >= WEEKLY_SUMMARY_FROM_MINUTES && minutes < MAIL_CLOSES_HOUR * 60;
}
