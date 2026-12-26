/**
 * The daily rule for task marks (owner decision, 23 Dec 2026, counted from 1 Oct 2026).
 *
 * - A day-based task or subtask earns 5 marks for a whole working day of work (8 hours), less for less time.
 * - When two or more run on the same day, each is paid 75% of its own value: 2 tasks pay 7.5, 3 pay 11.25.
 * - A task that has subtasks gives the day to the subtask worked that day; with no subtask worked that day, the task itself earns it.
 * - A task counted in hours is paid by its hours alone (8 hours = 5 marks), with no 75% cut.
 * - A person's working day never pays more than 20 marks. Overtime (an eighth of a day's marks per hour) is added after that limit.
 */
export const DAY_MARKS = 5;
export const PARALLEL_SHARE = 0.75;
export const DAY_CAP_MARKS = 20;
const DAY_HOURS = 8;

/** What overtime pays at the normal rate: an eighth of a day's marks for each hour. */
export const overtimeMarks = (minutes: number): number => (minutes / 60) * (DAY_MARKS / DAY_HOURS);

export interface DayWork {
  id: string;
  /** The hours worked in working time on this task this day (overtime hours left out). */
  hours: number;
  /** Counted in hours a day (paid by its hours). */
  byHours: boolean;
  /** The main task this one is a subtask of. */
  parentId?: string | null;
  /** Overtime minutes on this task this day, paid on top of the limit. */
  overtimeMinutes?: number;
}

/** The marks each task earns on one day for one person. */
export function marksForDay(work: DayWork[]): Map<string, number> {
  const out = new Map<string, number>();
  const live = work.filter((w) => w.hours > 0 || (w.overtimeMinutes ?? 0) > 0);
  // a main task gives the day to the subtask worked the same day
  const handedDown = new Set(live.filter((w) => w.parentId && w.hours > 0).map((w) => w.parentId as string));
  const normal = live.filter((w) => w.hours > 0 && !(handedDown.has(w.id) && !w.byHours));
  const dayBased = normal.filter((w) => !w.byHours);
  // each task is paid its own hours: 5 marks for 8 hours, and 75% of that when another task runs the same day
  const share = dayBased.length <= 1 ? 1 : PARALLEL_SHARE;
  const parts = new Map<string, number>();
  for (const w of dayBased) parts.set(w.id, (Math.min(DAY_HOURS, w.hours) / DAY_HOURS) * DAY_MARKS * share);
  for (const w of normal.filter((x) => x.byHours)) parts.set(w.id, (Math.min(DAY_HOURS, w.hours) / DAY_HOURS) * DAY_MARKS);
  const sum = [...parts.values()].reduce((a, v) => a + v, 0);
  const scale = sum > DAY_CAP_MARKS ? DAY_CAP_MARKS / sum : 1;
  for (const [id, v] of parts) out.set(id, v * scale);
  for (const w of live) if ((w.overtimeMinutes ?? 0) > 0) out.set(w.id, (out.get(w.id) ?? 0) + overtimeMarks(w.overtimeMinutes ?? 0));
  return out;
}
