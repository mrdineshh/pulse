import { heldDaysAtDayEnd } from '@taskapp/shared-types';
import { addBusinessDays, isBusinessDay, isOverdueOnBusinessDay } from '../common/business-days.util';

/**
 * How many working days a task's end date moves because it waited On Hold or In Review, wait by wait.
 *
 *  - One day for every working day it was still waiting at 6:30 PM after 3 hours or more of waiting that day (heldDaysAtDayEnd).
 *  - An end date typed by hand already includes the waiting before it was typed: only waiting after that moment counts.
 *    (Counted from the moment itself, never by subtracting an earlier number of days, which may have been worked out by an older rule.)
 *  - A task that was not overdue when it started waiting never shows an end date in the past: while it waits the end date is at least today,
 *    and once a wait that counted a day is over, at least the day it ended. A task already overdue when it started waiting keeps its date.
 */
export interface HeldDaysStep {
  /** Days the end date has moved in all, after this wait. */
  days: number;
  /** Of the days this wait added, those given only so that the end date is not in the past. */
  floor: number;
  /** The whole wait is already part of an end date typed by hand. */
  absorbed: boolean;
}

export function countHeldDays(i: {
  dueDate: Date;
  /** Holds and reviews in order (leave is not one of them). */
  waits: [Date, Date][];
  /** The last wait is still going on (its end is now). */
  openNow: boolean;
  /** When the end date was last typed by hand, if it ever was. */
  typedAt: Date | null;
  graceDays: number;
  holidays: ReadonlySet<string>;
  tz: string;
}): HeldDaysStep[] {
  const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: i.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const dayOf = (d: Date) => new Date(`${dayKey(d)}T00:00:00Z`);
  const working = (k: string) => isBusinessDay(new Date(`${k}T00:00:00Z`), i.holidays);
  const daysOf = (list: [Date, Date][]) => heldDaysAtDayEnd(list, working, i.tz);

  const counted: [Date, Date][] = [];
  const out: HeldDaysStep[] = [];
  let given = 0; // days given by the floor so far
  let total = 0;
  // the run of waits without work in between that we are in (hold, then review, is one wait for this purpose)
  let run: { from: Date; daysBefore: number; parts: [Date, Date][] } | null = null;

  for (let n = 0; n < i.waits.length; n++) {
    const [a, b] = i.waits[n];
    const from = i.typedAt && i.typedAt.getTime() > a.getTime() ? i.typedAt : a;
    const absorbed = b.getTime() <= from.getTime();
    if (!absorbed) {
      counted.push([from, b]);
      run ??= { from, daysBefore: total, parts: [] };
      run.parts.push([from, b]);
    }
    let days = daysOf(counted) + given;
    let floor = 0;
    const next = i.waits[n + 1];
    const runEnds = !next || next[0].getTime() - b.getTime() > 60_000;
    if (run && runEnds) {
      const stillWaiting = i.openNow && !next;
      const endBefore = addBusinessDays(i.dueDate, run.daysBefore, i.holidays);
      const wasOverdue = isOverdueOnBusinessDay(endBefore, dayOf(run.from), i.holidays, i.graceDays);
      // after it is over, only a wait that counted a day holds the floor: a few hours on hold must not move anything
      if (!wasOverdue && (stillWaiting || daysOf(run.parts) > 0)) {
        const target = dayOf(b).getTime();
        let need = days;
        while (addBusinessDays(i.dueDate, need, i.holidays).getTime() < target && need < days + 800) need++;
        floor = need - days;
        given += floor;
        days = need;
      }
      run = null;
    }
    total = days;
    out.push({ days, floor, absorbed });
  }
  return out;
}
