/**
 * An hours-per-day task is counted from the clock, with two exceptions where the plan counts without it (the owner's rules of 2026-11-27):
 *  - work entered for dates that had already started: the working days before the day it was typed in count the planned hours each (all the
 *    planned days when both its dates were already over; time already typed in for it counts as part of that plan, never on top);
 *  - the day it is finished counts the planned hours (or what was clocked, if more).
 * This returns only the minutes to ADD to what was clocked, day by day, so every screen can add the same thing.
 */
export function plannedHourMinutes(i: {
  startKey: string;
  createdKey: string;
  dueKey: string | null;
  /** The day it was marked Completed, if it is. */
  finishKey: string | null;
  /** Planned hours a day, in minutes. */
  perDayMinutes: number;
  /** Has the work begun (started, clocked, paused or finished)? Nothing counts for a task still waiting in To Do. */
  started: boolean;
  isBusinessDay: (dayKey: string) => boolean;
  /** Minutes already on the clock, by day. */
  clocked: ReadonlyMap<string, number>;
  nowKey: string;
}): Map<string, number> {
  const out = new Map<string, number>();
  const perDay = Math.min(480, Math.max(0, Math.round(i.perDayMinutes)));
  if (!i.started || perDay <= 0) return out;
  const add = (day: string) => {
    if (day > i.nowKey || !i.isBusinessDay(day)) return;
    const extra = perDay - (i.clocked.get(day) ?? 0);
    if (extra > 0) out.set(day, extra);
  };
  const range = (from: string, to: string) => {
    const cursor = new Date(`${from}T00:00:00Z`);
    for (let guard = 0; guard < 800; guard++) {
      const key = cursor.toISOString().slice(0, 10);
      if (key > to) break;
      add(key);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  };
  const dayBefore = (key: string) => {
    const d = new Date(`${key}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  };
  // both dates were over when it was typed in: its planned days, from start to end, once it is finished
  if (i.dueKey && i.createdKey > i.dueKey) {
    if (!i.finishKey) return out;
    const from = i.startKey > i.dueKey ? i.dueKey : i.startKey;
    range(from, i.dueKey);
    // what was already typed in (on whatever day) is part of the same work: only what is still missing from the plan is added
    let planned = 0;
    const cursor = new Date(`${from}T00:00:00Z`);
    for (let guard = 0; guard < 800 && cursor.toISOString().slice(0, 10) <= i.dueKey; guard++, cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      const key = cursor.toISOString().slice(0, 10);
      if (key <= i.nowKey && i.isBusinessDay(key)) planned += perDay;
    }
    let missing = planned - [...i.clocked.values()].reduce((a, b) => a + b, 0);
    for (const [day, minutes] of out) {
      const give = Math.min(minutes, Math.max(0, missing));
      if (give > 0) out.set(day, give);
      else out.delete(day);
      missing -= give;
    }
    return out;
  }
  // it had already started when it was typed in: the days before that
  if (i.startKey < i.createdKey) {
    const last = dayBefore(i.createdKey);
    range(i.startKey, i.finishKey && i.finishKey < last ? i.finishKey : last);
  }
  if (i.finishKey) add(i.finishKey);
  return out;
}
