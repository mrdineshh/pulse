/**
 * Marks for customer calls (customer rule removed 11 Dec 2026, owner). A call is paid for its length only: a typical call earns the
 * department's call points, shorter earns less, longer more. A person's minutes for the day add up; after the first hour they count half.
 *
 *  - "A typical call" is the middle (median) length of the department's own calls in the 90 days before the period (never less than 15 or more
 *    than 60 minutes, 30 when there are fewer than 10 calls to go by). It is fixed at the start of the period, so a month's marks do not
 *    move while the month is running.
 *  - So several short calls on one day earn what one call of the same total length earns: splitting adds nothing.
 *  - One person is paid for at most 8 hours of calls a day.
 *  - A call attended outside working hours, once a manager approved it, earns the same as it would on a working day and a tenth more.
 */
export const CALL_DAY_CAP_MINUTES = 8 * 60;
export const CALL_REFERENCE_DEFAULT = 30;
export const CALL_REFERENCE_MIN = 15;
export const CALL_REFERENCE_MAX = 60;
export const CALL_OUTSIDE_BONUS_PCT = 10;
/** Fewer calls than this in the 90 days before the period are not enough to say what a typical call is. */
export const CALL_REFERENCE_MIN_SAMPLE = 10;
/** Minutes in one person's day that count in full; anything past this counts half. */
export const CALL_FULL_RATE_MINUTES = 60;

/** What a typical call lasts here, from how many calls there were and their middle length. */
export function callReferenceMinutes(sample: number, medianMinutes: number | null | undefined): number {
  if (sample < CALL_REFERENCE_MIN_SAMPLE || !medianMinutes || medianMinutes <= 0) return CALL_REFERENCE_DEFAULT;
  return Math.min(CALL_REFERENCE_MAX, Math.max(CALL_REFERENCE_MIN, Math.round(medianMinutes)));
}

export interface CallToScore {
  id: string;
  /** The person, so the 8 hour limit is per person. */
  person: string;
  /** The day of the call, YYYY-MM-DD. */
  day: string;
  minutes: number;
  /** A manager approved the call as outside working hours. */
  outside: boolean;
}

export interface ScoredCall {
  id: string;
  /** The minutes that count (within the person's 8 hours for the day). */
  minutes: number;
  marks: number;
  /** Part of this call was beyond the 8 hours a day and earned nothing. */
  capped: boolean;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const lengthUnits = (minutes: number) => Math.min(minutes, CALL_FULL_RATE_MINUTES) + 0.5 * Math.max(0, minutes - CALL_FULL_RATE_MINUTES);

export function scoreCalls(calls: CallToScore[], pointsForTypicalCall: number, referenceMinutes: number, outsideBonusPct: number = CALL_OUTSIDE_BONUS_PCT): ScoredCall[] {
  const used = new Map<string, number>();
  const out = new Map<string, ScoredCall>();
  const reference = Math.max(1, referenceMinutes);
  // in the order the calls were made: the first calls of a day use up the 8 hours, never the other way round
  const ordered = calls.map((c, i) => ({ c, i })).sort((a, b) => (a.c.day < b.c.day ? -1 : a.c.day > b.c.day ? 1 : a.i - b.i));
  for (const { c } of ordered) {
    const dayKey = `${c.person}|${c.day}`;
    const billable = Math.max(0, c.minutes);
    const room = Math.max(0, CALL_DAY_CAP_MINUTES - (used.get(dayKey) ?? 0));
    const counted = Math.min(billable, room);
    used.set(dayKey, (used.get(dayKey) ?? 0) + counted);
    const before = used.get(dayKey)! - counted;
    const after = used.get(dayKey)!;
    const earned = (pointsForTypicalCall * (lengthUnits(after) - lengthUnits(before))) / reference;
    out.set(c.id, { id: c.id, minutes: counted, marks: round2(earned * (c.outside ? 1 + outsideBonusPct / 100 : 1)), capped: counted < billable });
  }
  return calls.map((c) => out.get(c.id)!);
}
