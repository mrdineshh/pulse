import { stayCovers, type Stay } from '../common/team.util';
import type { CreditTask, PersonCredit, TaskCredit } from './task-credit';

/**
 * One person's view of a task that several people share, so that every rule of the scorecard (day marks, finishing marks, late deduction,
 * month by month) reads it exactly like a task of their own.
 *
 *  - Group project: their days are counted at the group share (75%) while two or more people are on it, and in full while only one is.
 *    What the task is worth to them (used for the late deduction) is that share of the planned days they are on it. Someone taken off before
 *    the end date is never marked late. A high priority adds its extra only for somebody the task was given to, not for whoever created it.
 *  - Collaborators: their own part is their task, with its own days, end date and finish.
 *
 * Any other task is returned unchanged.
 */

export interface TeamCredit extends TaskCredit {
  /** Their own view of a group project. The days kept in `people` are already weighted by the share; `raw` holds them as worked. */
  group?: { share: number; left: string | null; raw: Map<string, number>; members: number };
  /** Their own part of a task shared one after another. */
  part?: { waiting: boolean; days: number };
  /** Never marked late on this one (taken off before its end date, or their turn has not come). */
  noPenalty?: boolean;
}

export interface ViewContext {
  nowKey: string;
  dayKey: (d: Date) => string;
  /** The calendar day a task is judged against: its end date moved later by the working days it waited. */
  endKeyOf: (due: Date, heldDays: number) => string;
  isWorkingDay: (key: string) => boolean;
  /** Working minutes the task spent On Hold or In Review between two moments. */
  waitedMinutes: (events: CreditTask['statusEvents'], from: Date, to: Date) => number;
}

const empty = (c: TaskCredit, task: CreditTask): TeamCredit => ({
  ...c,
  task: { ...task, assigneeId: null, collaboratorIds: [], turns: undefined },
  people: new Map(),
  subtaskShare: new Map(),
  held: undefined,
  lump: undefined,
  budget: 0,
  load: 0,
  shared: false,
  noPenalty: true,
});

const stayEnd = (stays: Stay[]): string | null => (stays.some((s) => !s.to) ? null : [...stays].map((s) => s.to!).sort().pop() ?? null);

function days(fromKey: string, toKey: string, isWorkingDay: (k: string) => boolean): string[] {
  const out: string[] = [];
  const d = new Date(`${fromKey}T00:00:00Z`);
  const last = new Date(`${toKey}T00:00:00Z`);
  for (let n = 0; d <= last && n < 800; n++) {
    const k = d.toISOString().slice(0, 10);
    if (isWorkingDay(k)) out.push(k);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out.length ? out : [toKey];
}

export function creditFor(c: TaskCredit, memberId: string, ctx: ViewContext): TeamCredit {
  const t = c.task;
  if (t.team) return groupView(c, memberId, ctx);
  if (t.parts) return partView(c, memberId, ctx);
  return c;
}

function groupView(c: TaskCredit, memberId: string, ctx: ViewContext): TeamCredit {
  const t = c.task;
  const member = t.team!.find((m) => m.userId === memberId);
  if (!member) return empty(c, t);
  const weigh = (day: string) => c.weigh?.(memberId, day) ?? 1;
  const pc = c.people.get(memberId);
  const weighted: PersonCredit = { days: new Map(), total: 0 };
  for (const [d, v] of pc?.days ?? []) {
    weighted.days.set(d, v * weigh(d));
    weighted.total += v * weigh(d);
  }
  const startKey = ctx.dayKey(t.startDate ?? t.createdAt);
  const endKey = t.dueDate ? ctx.endKeyOf(t.dueDate, t.heldDays ?? 0) : null;
  const left = stayEnd(member.stays);
  // the share of the planned days they are on the project, and the share of a day's marks that applies near its end
  const planned = endKey ? days(startKey > endKey ? endKey : startKey, endKey, ctx.isWorkingDay) : [startKey];
  const mine = planned.filter((k) => stayCovers(member.stays, k)).length / planned.length;
  const judged = endKey && endKey < ctx.nowKey ? endKey : ctx.nowKey < startKey ? startKey : ctx.nowKey;
  const factor = weigh(judged);
  const own = Math.max(0, (c.budgetOf?.get(memberId) ?? c.budget) - (c.cut?.get(memberId) ?? 0));
  const onEnd = endKey ? stayCovers(member.stays, endKey) : !left;
  const boost = memberId !== t.createdById ? t.priorityBoost ?? 0 : 0;
  const joined = member.stays.map((s) => s.from).sort()[0] ?? startKey;
  const share = new Map<string, number>();
  for (const [k, v] of c.subtaskShare) {
    const [who, d] = k.split('|');
    if (who === memberId) share.set(k, v * weigh(d));
  }
  const members = t.team!.filter((m) => stayCovers(m.stays, judged)).length;
  return {
    ...c,
    task: {
      ...t,
      assigneeId: left ? null : memberId,
      collaboratorIds: [],
      turns: undefined,
      priorityBoost: boost,
      // someone who joined after the end date had passed is not blamed for the time before
      ownerEvents: joined > startKey ? [{ at: new Date(`${joined}T06:30:00Z`), to: memberId }] : [],
      initialOwner: memberId,
    },
    rate: c.rate * (1 + boost),
    people: pc ? new Map([[memberId, weighted]]) : new Map(),
    subtaskShare: share,
    budget: own * mine * factor,
    load: weighted.total,
    shared: false,
    // marks a manager gave for the whole task: each person still on it gets the share
    lump: c.lump !== undefined ? (left ? undefined : c.lump * factor) : undefined,
    held: left ? undefined : c.held,
    noPenalty: !onEnd,
    group: { share: t.teamShare ?? 1, left, raw: pc?.days ?? new Map(), members },
  };
}

function partView(c: TaskCredit, memberId: string, ctx: ViewContext): TeamCredit {
  const t = c.task;
  const part = t.parts!.find((p) => p.userId === memberId);
  if (!part) return empty(c, t);
  const pc = c.people.get(memberId);
  const waiting = !part.from;
  const finished = part.to ?? (t.category === 'done' && part.from ? t.completedAt : null);
  // (a task closed before their turn came: there is nothing left for them to do on it)
  const category: CreditTask['category'] = t.category === 'cancelled' || (waiting && t.category === 'done') ? 'cancelled' : finished ? 'done' : waiting ? 'todo' : t.category;
  const waited = part.from ? ctx.waitedMinutes(t.statusEvents, part.from, finished ?? new Date()) : 0;
  const budget = Math.max(0, (c.budgetOf?.get(memberId) ?? c.budget) - (c.cut?.get(memberId) ?? 0));
  const whole = c.budget > 0 ? budget / c.budget : 0;
  const share = new Map([...c.subtaskShare].filter(([k]) => k.startsWith(`${memberId}|`)));
  return {
    ...c,
    task: {
      ...t,
      assigneeId: memberId,
      collaboratorIds: [],
      turns: undefined,
      startDate: part.startDate,
      dueDate: part.dueDate,
      completedAt: finished,
      category,
      heldDays: Math.floor(waited / 480),
      heldHalves: null,
      heldMinutes: waited,
      ownerEvents: part.from ? [{ at: part.from, to: memberId }] : [],
      initialOwner: memberId,
      // only the person holding the task now can be waiting on somebody else
      pausedByOthers: !finished && !waiting ? t.pausedByOthers : false,
      reviewSubmittedAt: finished && t.completedAt && Math.abs(finished.getTime() - t.completedAt.getTime()) < 120_000 ? t.reviewSubmittedAt : null,
    },
    people: pc ? new Map([[memberId, pc]]) : new Map(),
    subtaskShare: share,
    budget,
    load: pc?.total ?? 0,
    shared: false,
    lump: c.lump !== undefined ? c.lump * whole : undefined,
    noPenalty: waiting,
    part: { waiting, days: budget },
  };
}
