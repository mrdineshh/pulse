/**
 * Single source of truth for effort-budget math, shared by the API (over-budget detection,
 * dashboards, scorecards, reports, budget-exceeded notifications) and the web UI (timers,
 * progress bars, the new-task form preview) so every surface agrees on what "over budget" means.
 *
 * Estimate semantics (matches the New Task form):
 *  - unit "hours": `value` is hours of work PER DAY. The live timer auto-pauses at that daily
 *    limit, and the total budget is `value` x number of working days between start and due date.
 *  - unit "days":  `value` is a duration in days. Day-based tasks are calendar-tracked (no
 *    timer); a working day is counted as WORK_DAY_MINUTES for any manual time logged against it.
 */

import { countPlannedDays } from './workdays';

/** One working day is 8 hours everywhere in the app: day-based tasks, hours-based tasks, subtasks, the Timesheet and the marks. */
export const WORK_DAY_MINUTES = 8 * 60;
/** The most hours a day an hours-based task can be planned for; anything clocked past this on the same day is overtime. */
export const MAX_PLANNED_HOURS_PER_DAY = 8;

export type EffortUnitName = 'hours' | 'days';

export interface EffortInput {
  value: number | null | undefined;
  unit: EffortUnitName | string | null | undefined;
  startDate?: Date | string | null;
  dueDate?: Date | string | null;
}

/** Working days (Mon-Fri, excluding organisation holidays) in [start, due] inclusive; always at least 1. */
export function countWorkingDaysInclusive(start?: Date | string | null, due?: Date | string | null): number {
  if (!start || !due) return 1;
  return countPlannedDays(start, due);
}

/** Total effort budget in minutes, or null when the task has no (valid) estimate. */
export function estimateTotalMinutes(input: EffortInput): number | null {
  const { value, unit } = input;
  if (value === null || value === undefined || !(value > 0)) return null;
  if (unit === 'days') return Math.round(value * WORK_DAY_MINUTES);
  return Math.round(value * 60 * countWorkingDaysInclusive(input.startDate, input.dueDate));
}

/** Per-day timer cap in minutes: the declared hours/day, or the standard working day otherwise. */
export function dailyCapMinutes(input: Pick<EffortInput, 'value' | 'unit'>): number {
  if (input.unit !== 'days' && input.value && input.value > 0) {
    return Math.round(input.value * 60);
  }
  return WORK_DAY_MINUTES;
}
