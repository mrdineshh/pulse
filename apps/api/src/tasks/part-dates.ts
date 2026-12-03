import { countPlannedDays, getOrgHolidays, isWorkingDay } from '@taskapp/shared-types';

/** Date arithmetic for the parts of collaborators: calendar days stored at UTC midnight, counted over working days (weekends and company holidays off). */
const DAY = 86_400_000;
const working = (d: Date) => isWorkingDay(d, getOrgHolidays());

/** The first working day after this one. */
export function nextPlannedDay(after: Date): Date {
  let t = after.getTime() + DAY;
  for (let n = 0; n < 60 && !working(new Date(t)); n++) t += DAY;
  return new Date(t);
}

/** `n` working days after a start (0 gives the start itself): the end date of a part of n + 1 days. */
export function addPlannedDays(start: Date, n: number): Date {
  let d = start;
  for (let i = 0; i < n; i++) d = nextPlannedDay(d);
  return d;
}

/** A date moved later by n working days. */
export const shiftPlannedDays = addPlannedDays;

/** How many working days a part from start to end holds (at least one). */
export const partDaysOf = (start: Date, end: Date): number => countPlannedDays(start.toISOString().slice(0, 10), end.toISOString().slice(0, 10));

/** Working days after `end`, up to and including `day`. */
export function workingDaysAfter(end: Date, day: Date): number {
  let n = 0;
  for (let t = end.getTime() + DAY; t <= day.getTime() && n < 400; t += DAY) if (working(new Date(t))) n++;
  return n;
}
