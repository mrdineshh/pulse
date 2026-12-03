/** Hours that make a full day, for a subtask counted in hours per day (the same 8-hour day the whole app uses). */
export const SUBTASK_HOURS_IN_A_DAY = 8;

/**
 * How much of its full bonus (10% of the main task) a subtask earns for the working days it covers: 1 day earns 3%, 2 days 6%, 3 days or more the
 * full 10%. So the share of the full bonus is 0.3, 0.6 and 1. A subtask counted in hours per day covers a fraction of a day (hours / 8).
 */
export function subtaskBonusFraction(days: number, hoursPerDay?: number | null): number {
  const dayPart = hoursPerDay && hoursPerDay > 0 ? Math.min(1, hoursPerDay / SUBTASK_HOURS_IN_A_DAY) : 1;
  const d = Math.max(0, days * dayPart);
  if (d >= 3) return 1;
  if (d <= 2) return d * 0.3;
  return 0.6 + (d - 2) * 0.4;
}
