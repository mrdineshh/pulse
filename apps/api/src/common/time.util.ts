import type { PrismaClient } from '@prisma/client';
import { WORKDAY_BLOCKS, WORKDAY_END_MINUTE, zonedInstant } from '@taskapp/shared-types';

/** Falls back to India Standard Time when the org hasn't configured a timezone yet. */
const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const TTL_MS = 5 * 60_000;

let cached: { tz: string; expiresAt: number } | null = null;

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The organization's IANA timezone (OrganizationSettings.timezone), cached briefly. */
export async function getOrgTimezone(prisma: Pick<PrismaClient, 'organizationSettings'>): Promise<string> {
  if (cached && cached.expiresAt > Date.now()) return cached.tz;
  let tz = DEFAULT_TIMEZONE;
  try {
    const settings = await prisma.organizationSettings.findFirst({ select: { timezone: true } });
    if (settings?.timezone && isValidTimezone(settings.timezone)) tz = settings.timezone;
  } catch {
    // Non-fatal — day boundaries just fall back to the default zone.
  }
  cached = { tz, expiresAt: Date.now() + TTL_MS };
  return tz;
}

/** Office hours: Monday to Friday, 9:30 AM to 6:30 PM (organisation time). The work clock only runs inside them. */
export const WORK_START_MINUTE = 9 * 60 + 30;
export const WORK_END_MINUTE = 18 * 60 + 30;
export const WORKING_HOURS_TEXT = 'Monday to Friday, 9:30 AM to 6:30 PM';

/** Has the working day's start (9:30 AM) been reached on the organisation's clock? Morning notices wait for this. */
export function isPastWorkStart(at: Date, timeZone: string): boolean {
  return zonedParts(at, timeZone).minuteOfDay >= WORK_START_MINUTE;
}

/** The wall-clock parts of an instant in a timezone. */
export function zonedParts(at: Date, timeZone: string): { dayKey: string; weekday: string; minuteOfDay: number } {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
    .formatToParts(at)
    .reduce<Record<string, string>>((a, part) => ((a[part.type] = part.value), a), {});
  return { dayKey: `${p.year}-${p.month}-${p.day}`, weekday: p.weekday, minuteOfDay: Number(p.hour) * 60 + Number(p.minute) };
}

/** Is this instant inside office hours (a weekday between 9:30 AM and 6:30 PM)? */
export function isWithinWorkingHours(at: Date, timeZone: string): boolean {
  const { weekday, minuteOfDay } = zonedParts(at, timeZone);
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  return minuteOfDay >= WORK_START_MINUTE && minuteOfDay < WORK_END_MINUTE;
}

/**
 * The end of the working day (6:30 PM) that a run started at `from` belongs to, or null when it started outside office hours
 * (for instance an admin clocking in late). A run is never counted past this moment.
 */
export function workDayEndFor(from: Date, timeZone: string): Date | null {
  if (!isWithinWorkingHours(from, timeZone)) return null;
  const { minuteOfDay } = zonedParts(from, timeZone);
  return new Date(from.getTime() + (WORK_END_MINUTE - minuteOfDay) * 60_000 - (from.getTime() % 60_000));
}

/** The instant at which the calendar day containing `now` began in `timeZone`. */
export function zonedDayStart(now: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wallClockAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  const offsetMs = wallClockAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day')) - offsetMs);
}

/**
 * UTC midnight of the organization's current calendar date, as epoch ms. Task dates are stored as
 * UTC midnight of the date the user picked, so "is this date in the past / this week?" has to be
 * judged against the org-local calendar day rather than the server's UTC clock.
 */
export async function orgTodayUtcMidnight(prisma: Pick<PrismaClient, 'organizationSettings'>): Promise<number> {
  const tz = await getOrgTimezone(prisma);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date())
    .reduce<Record<string, string>>((acc, p) => {
      acc[p.type] = p.value;
      return acc;
    }, {});
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
}

/** The Sunday that closes the week of this day (both as UTC midnight): "this week" is Monday to Sunday, as on the Home calendar. */
export const weekEndMs = (dayUtcMs: number) => dayUtcMs + ((7 - new Date(dayUtcMs).getUTCDay()) % 7) * 86_400_000;

/** Is this working time (9:30 AM to 6:30 PM on a working day)? */
export function isWorkingNow(at: Date, tz: string, holidays: ReadonlySet<string>): boolean {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !holidays.has(day) && at >= zonedInstant(day, WORKDAY_BLOCKS[0][0], tz) && at < zonedInstant(day, WORKDAY_END_MINUTE, tz);
}
