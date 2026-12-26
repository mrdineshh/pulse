import { WORKDAY_END_MINUTE, WORKDAY_MINUTES, workMinutesOnDay, zonedInstant } from '@taskapp/shared-types';
import { effectiveDueDate, inTaskWindow, isBusinessDay } from '../common/business-days.util';

/**
 * The hours a task has really used, day by day, for tasks counted in days (they have no clock). One rule for the task page, the Timeline
 * timesheet and the employee timesheet, so every screen shows the same number:
 *  - a working day (9:30 AM to 6:30 PM without the lunch hour) is 8 hours;
 *  - hours In Progress count, up to now while the task is open; time On Hold, In Review or in To Do does not;
 *  - a task started on the very day it was created (for that day or an earlier start), before 6:30 PM, counts that day from the start of the working day;
 *  - a task entered with a start date earlier than the day it was entered (created yesterday's start and started today) counts every working day
 *    from its start date up to the day before it was entered as a full 8 hours, then its real In Progress hours from the day it was entered;
 *  - work entered after its own end date counts its planned working days in full;
 *  - the day a task is finished counts only the hours it was really worked that day (rounded up to a whole hour), not a whole day;
 *  - every started hour counts as a whole hour (5.1 hours is 6), a day never more than 8.
 */
export interface WorkedTask {
  createdAt: Date;
  startDate: Date | null;
  dueDate: Date | null;
  /** Working days the end date moved because the task waited. */
  heldDays?: number | null;
  completedAt: Date | null;
  category: string;
  requiresHoldReason?: boolean | null;
  isReviewStatus?: boolean | null;
  /** A half-day task counts 4 hours a day at most. */
  halfDay?: boolean;
}
export interface WorkedEvent {
  at: Date;
  /** Was the task actively worked before / after this change. */
  from: boolean;
  to: boolean;
  /** The change put it On Hold or In Review (waiting). */
  paused: boolean;
}
export interface WorkedContext {
  holidays: ReadonlySet<string>;
  tz: string;
  now: Date;
}

const keyOfIn = (tz: string, d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const ymdUtc = (d: Date) => d.toISOString().slice(0, 10);

export function workedMinutesByDay(t: WorkedTask, events: WorkedEvent[], ctx: WorkedContext, opts: { roundUp?: boolean } = {}): Map<string, number> {
  const key = (d: Date) => keyOfIn(ctx.tz, d);
  const isBiz = (k: string) => isBusinessDay(new Date(`${k}T00:00:00Z`), ctx.holidays);
  const eachKey = (a: string, b: string) => {
    const out: string[] = [];
    const cur = new Date(`${a}T00:00:00Z`);
    let guard = 0;
    while (ymdUtc(cur) <= b && guard++ < 800) { out.push(ymdUtc(cur)); cur.setUTCDate(cur.getUTCDate() + 1); }
    return out;
  };
  const perDay = new Map<string, number>();
  const add = (k: string, minutes: number) => perDay.set(k, Math.min(WORKDAY_MINUTES, Math.max(perDay.get(k) ?? 0, minutes)));
  const now = t.completedAt ?? ctx.now;
  const endKey = key(now);
  const createdKey = key(t.createdAt);
  const startKey = t.startDate ? ymdUtc(t.startDate) : createdKey;
  const activeNow = t.category === 'in_progress' && !t.requiresHoldReason && !t.isReviewStatus;
  const done = t.category === 'done' && !!t.completedAt;
  const finish = (): Map<string, number> => {
    const cap = t.halfDay ? WORKDAY_MINUTES / 2 : WORKDAY_MINUTES;
    const out = new Map<string, number>();
    const endDate = t.dueDate ? ymdUtc(effectiveDueDate(t.dueDate, t.heldDays ?? 0, ctx.holidays)) : null;
    for (const [k, m] of perDay) {
      if (!inTaskWindow(k, startKey, endDate, done ? endKey : null)) continue;
      const rounded = opts.roundUp ? Math.ceil(m / 60) * 60 : m;
      const v = Math.min(cap, rounded);
      if (v > 0) out.set(k, v);
    }
    return new Map([...out].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  };

  // work entered after its own end date only records work that was already done: its planned working days
  if (done && t.dueDate && createdKey > ymdUtc(t.dueDate)) {
    const last = ymdUtc(t.dueDate) < endKey ? ymdUtc(t.dueDate) : endKey;
    for (const k of eachKey(startKey > last ? last : startKey, last)) if (isBiz(k)) add(k, WORKDAY_MINUTES);
    return finish();
  }

  // the stretches the task was being worked
  const spans: [Date, Date][] = [];
  if (events.length > 0) {
    let from: Date | null = events[0].from ? t.createdAt : null;
    for (const e of events) {
      if (e.to && !from) from = e.at;
      else if (!e.to && from) { spans.push([from, e.at]); from = null; }
    }
    if (from) spans.push([from, now]);
  } else if (activeNow) {
    spans.push([t.createdAt, now]);
  } else if (done) {
    spans.push([t.startDate ?? t.createdAt, t.completedAt!]);
  }
  // has the work begun: finished, being worked now, or In Progress at some time? (cancelling a task never started is not starting it)
  const everStarted = done || activeNow || events.some((e) => e.to);
  if (spans.length === 0 && !(startKey < createdKey && everStarted)) return new Map();

  // started on the day it was created, for that day or earlier: the whole day counts, whatever time it was really started
  if (spans.length > 0 && key(spans[0][0]) === createdKey && startKey <= createdKey && spans[0][0].getTime() < zonedInstant(createdKey, WORKDAY_END_MINUTE, ctx.tz).getTime() && !events.some((e) => e.paused && e.at.getTime() < spans[0][0].getTime())) {
    spans[0] = [zonedInstant(createdKey, 0, ctx.tz), spans[0][1]];
  }

  // nothing after the finish counts, however late Completed was clicked (a finish day claimed afterwards is stored as 12:00 UTC: the whole day)
  const limit = done && t.completedAt!.toISOString().endsWith('T12:00:00.000Z') ? zonedInstant(endKey, WORKDAY_END_MINUTE, ctx.tz) : now;
  for (const [a, until] of spans) {
    const b = done && until > limit ? limit : until;
    if (b <= a) continue;
    for (const k of eachKey(key(a), key(b))) if (isBiz(k)) add(k, Math.min(WORKDAY_MINUTES, (perDay.get(k) ?? 0) + workMinutesOnDay(k, a, b, ctx.tz)));
  }

  // entered with a start date before the day it was entered: those earlier working days count in full
  if (startKey < createdKey && everStarted) {
    const lastPast = endKey < createdKey ? endKey : addDays(createdKey, -1);
    for (const k of eachKey(startKey, lastPast)) if (isBiz(k)) add(k, WORKDAY_MINUTES);
  }

  return finish();
}

function addDays(k: string, n: number): string {
  const d = new Date(`${k}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return ymdUtc(d);
}

export function workedMinutes(t: WorkedTask, events: WorkedEvent[], ctx: WorkedContext, opts: { roundUp?: boolean } = {}): number | null {
  const total = [...workedMinutesByDay(t, events, ctx, opts).values()].reduce((a, b) => a + b, 0);
  if (total > 0) return total;
  // worked, but all of it outside start to end: 0 hours, not "unknown" (which pages would replace with the planned days)
  return t.dueDate && workedMinutesByDay({ ...t, dueDate: null, startDate: null }, events, ctx, opts).size > 0 ? 0 : null;
}
