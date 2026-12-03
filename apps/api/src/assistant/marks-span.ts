import { addBusinessDays, isBusinessDay } from '../common/business-days.util';

/**
 * A task of exactly `workingDays` working days, for the marks calculator: it starts on the first working day on or after `from` and ends on the
 * last of those days, skipping weekends AND company holidays, so counting its working days always gives back the number asked for.
 */
export function plannedSpan(workingDays: number, holidays: ReadonlySet<string>, from: Date): { start: Date; due: Date } {
  const start = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  let guard = 0;
  while (!isBusinessDay(start, holidays) && guard++ < 60) start.setUTCDate(start.getUTCDate() + 1);
  return { start, due: addBusinessDays(start, Math.max(1, Math.floor(workingDays)) - 1, holidays) };
}
