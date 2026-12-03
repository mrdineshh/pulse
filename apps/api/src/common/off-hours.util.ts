import { isBusinessDay } from './business-days.util';

const IST_MS = 330 * 60_000;
const OFFICE_START = 9 * 60 + 30;
const OFFICE_END = 18 * 60 + 30;

const istParts = (d: Date) => {
  const t = new Date(d.getTime() + IST_MS);
  return { dayKey: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
};

/** Is this moment outside working hours: a weekend, a holiday, or before 9:30 AM or after 6:30 PM (organisation time)? */
export function isOffMoment(d: Date, holidays: ReadonlySet<string>): boolean {
  const { dayKey, minutes } = istParts(d);
  if (!isBusinessDay(new Date(`${dayKey}T00:00:00Z`), holidays)) return true;
  return minutes < OFFICE_START || minutes > OFFICE_END;
}

/** The next moment working hours begin after an off-hours moment (9:30 AM on the next working day, or the same day when it is before 9:30). */
export function nextOfficeStart(d: Date, holidays: ReadonlySet<string>): Date {
  const { dayKey, minutes } = istParts(d);
  const cursor = new Date(`${dayKey}T00:00:00Z`);
  const todayWorks = isBusinessDay(cursor, holidays);
  if (!(todayWorks && minutes < OFFICE_START)) {
    do { cursor.setUTCDate(cursor.getUTCDate() + 1); } while (!isBusinessDay(cursor, holidays));
  }
  return new Date(cursor.getTime() + OFFICE_START * 60_000 - IST_MS);
}

/**
 * A short piece of work done entirely outside working hours: logged in a non-working period and finished before the next working day begins.
 * Such work earns its marks (the same day's marks as any other work, and no extra: the outside-hours extra only comes from an approved overtime request) without a manager having to allocate them.
 */
export function isShortOffPiece(createdAt: Date, completedAt: Date | null, holidays: ReadonlySet<string>): boolean {
  if (!completedAt || completedAt.getTime() < createdAt.getTime()) return false;
  return isOffMoment(createdAt, holidays) && completedAt.getTime() <= nextOfficeStart(createdAt, holidays).getTime();
}
