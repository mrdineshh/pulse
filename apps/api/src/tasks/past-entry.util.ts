/**
 * Work can be recorded after the fact, but only just: a task, subtask or call whose dates already started (the person forgot to add it) can be
 * entered today or up to two days back, with no request and no approval. Further back it cannot be added at all. A manager is only told.
 *
 * Four dates matter, and they are never mixed up:
 *   - the START date and the END (due) date: the plan, which is what the marks follow;
 *   - the CREATED date: the day it was typed in;
 *   - the FINISHED date: the day the person marked it Completed.
 *
 * How a new entry is classified, comparing its dates with today (organisation calendar):
 *   - 'recorded': it started AND ended before today (e.g. created now for last week). It only records work that was already done: it is
 *      counted on its own start and end dates, it is never overdue, and a manager can still mark it overdue if the entry is not valid.
 *   - 'running':  it started before today but its end date is today or later. It is a normal task from here: overdue if it runs past its
 *      end date. The days before today are counted by the planned dates.
 *   - 'none':     it starts today or later: an ordinary task.
 */
import { getOrgHolidays, subtractWorkingDays } from '@taskapp/shared-types';

export type PastEntryKind = 'none' | 'recorded' | 'running';

export function classifyPastEntry(input: {
  startDate: Date | null;
  dueDate: Date | null;
  /** Midnight (UTC) of today's date in the organisation's time. */
  todayMidnight: number;
}): PastEntryKind {
  const start = input.startDate ?? input.dueDate;
  if (!start) return 'none';
  if (start.getTime() >= input.todayMidnight) return 'none';
  if (input.dueDate && input.dueDate.getTime() < input.todayMidnight) return 'recorded';
  return 'running';
}

/** Is a date further back than the window of WORKING days a past entry may reach (so it cannot be added)? Weekends and holidays are not counted. */
export function isBeyondBackdateWindow(date: Date, todayMidnight: number, windowDays: number, holidays: ReadonlySet<string> = getOrgHolidays()): boolean {
  return date.getTime() < subtractWorkingDays(new Date(todayMidnight), windowDays, holidays).getTime();
}

/** Added for dates that are already over: it can be marked Completed, but not started or put on hold. */
export function startIsClosed(task: { enteredForPastDates?: boolean | null; dueDate?: Date | null }, todayMidnight: number): boolean {
  return !!task.enteredForPastDates && !!task.dueDate && task.dueDate.getTime() < todayMidnight;
}
