import { effectiveDueDate, inTaskWindow } from '../common/business-days.util';
import { WORKDAY_END_MINUTE, zonedInstant, WORK_DAY_MINUTES, estimateTotalMinutes } from '@taskapp/shared-types';
import { plannedHourMinutes } from '../tasks/planned-hours';
import { stayCovers, type Stay } from '../common/team.util';

/**
 * Credit engine for task marks. Pure (no database): the service feeds it tasks with their histories and reads back, for every
 * task, how many working days of real work each person put in and what a day of that work is worth.
 *
 *  - A person can have any number of tasks in progress, but a working day has 8 hours: the hours of every task running that day are
 *    counted in whole hours (every started hour counts), and when together they come to more than 8 the day is split between the
 *    tasks in whole hours (8 hours shared, never more than 8 credited to one person in a day).
 *  - Work is only credited for days a task was really being worked: an "in progress" status (not To Do, On Hold or In Review),
 *    or, for hours-per-day tasks, the time actually logged. Tasks that never entered progress fall back to the calendar days up
 *    to their finish, so finishing early still pays only for the time that passed.
 *  - Each task has a budget of credit days (its planned effort). Work beyond the budget earns nothing more.
 *  - A subtask is work like any other: it earns for its own hours In Progress, at the same marks a day as any task of the department
 *    (its planned days times the points of a day). The main task gives up the hours a subtask of the same person was worked, so one hour of
 *    work is never paid twice (the main task's planned days shrink by the days its subtasks took).
 *  - A task that changes hands credits each person for the days they owned it.
 */

export interface PlanRef {
  id: string;
  startDate: Date | null;
  dueDate: Date | null;
  createdAt: Date;
}

export interface CreditTask {
  id: string;
  title: string;
  assigneeId: string | null;
  /** Accepted collaborators; two or more share the task equally. */
  collaboratorIds: string[];
  /** When each collaborator had their turn on the task (a part starts when the one before finishes). */
  turns?: { userId: string; from: Date | null; to: Date | null; /** What the task was measured in during this person's turn (saved when they handed over). */ unit?: 'hours' | 'days' | null }[];
  /** A subtask only: the most of its bonus (0 to 1) a manager allowed when approving longer dates without the extra marks. */
  subtaskBonusCap?: number | null;
  dueDate: Date | null;
  startDate: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  estimateValue: number | null;
  estimateUnit: string | null;
  /** A half-day task: worth half a day, so it counts 4 hours a day at most. */
  halfDay?: boolean;
  category: 'todo' | 'in_progress' | 'done' | 'cancelled';
  /** In an actively-worked status right now (in progress, not on hold or in review). */
  activeNow: boolean;
  timeLogs: { minutes: number; loggedAt: Date; userId: string }[];
  /** Status changes, oldest first: whether the task was being actively worked after each one. */
  statusEvents: { at: Date; toActive: boolean; /** The task went On Hold or In Review (waiting), not just out of progress. */ paused?: boolean }[];
  initialActive: boolean;
  /** Reassignments, oldest first. */
  ownerEvents: { at: Date; to: string | null }[];
  initialOwner: string | null;
  /** Live subtasks of this task (it is a main task when there are any). */
  subtasks: PlanRef[];
  /** Set when this task is a subtask of a (non-group) main task. */
  parent: {
    id: string;
    title: string;
    startDate: Date | null;
    dueDate: Date | null;
    createdAt: Date;
    estimateValue: number | null;
    estimateUnit: string | null;
    subtasks: PlanRef[];
    timeLogs: { minutes: number }[];
    /** The main task's own priority bonus (a fraction): a subtask's bonus is a share of the main task's marks. */
    priorityBoost?: number;
  } | null;
  /** Extra marks (a fraction, 0.2 = 20%) because a manager gave this task with a high priority; 0 when it does not apply. */
  priorityBoost?: number;
  /** Days (as "person|YYYY-MM-DD") on which the person really worked on this task outside working hours: on a weekend or holiday, or before or after the working day. */
  offHoursDays?: ReadonlySet<string>;
  /** Days (as "person|YYYY-MM-DD") of overtime that the manager approved on this task: they always earn the outside-hours bonus. */
  approvedOffDays?: ReadonlySet<string>;
  /** A short piece of work that was never started but was logged and finished entirely outside working hours: its off-hours day counts without an In Progress period. */
  offNoStart?: boolean;
  /** Days (as "person|YYYY-MM-DD") of a task or subtask that was moved to In Progress and finished entirely outside working time: that day counts as worked even on a weekend or holiday. */
  offOnlyDays?: ReadonlySet<string>;
  /**
   * A task created (or moved to In Progress) and finished entirely outside working time (an evening, a weekend, a holiday): it earns its hours and nothing
   * else, with no request. `hours` is the clocked time of an hours-based task, or the started hours (5 minutes counts as 1 hour) of a day-based one, at most 8.
   * It is paid at the task's marks per day, an hour being an eighth of a day, and it gets neither the finishing share nor the early-finish payout.
   */
  offPiece?: { person: string; day: string; hours: number };
  /** People with an overtime request on this task that is still waiting for the manager. */
  pendingOvertime?: ReadonlySet<string>;
  /** A task that is one person's part of a group task is worth this fraction of the same task given to one person (0.75). Missing = 1. */
  groupShare?: number;
  /** A group project: who is on it and when. Everyone earns their own days; while two or more are on it each day is worth `teamShare` of it. */
  team?: { userId: string; stays: Stay[] }[];
  teamShare?: number;
  /** "person|YYYY-MM-DD": days someone on a group project was on approved leave. They are not counted for that person. */
  awayDays?: ReadonlySet<string>;
  createdById?: string;
  /** Collaborators one after another, each with their own plan (from 1 Dec 2026): their turn, dates and days (or hours a day). */
  parts?: { userId: string; from: Date | null; to: Date | null; startDate: Date; dueDate: Date; estimate: number | null }[];
  /** Working days the task spent On Hold: its end date is judged that many working days later. */
  heldDays?: number;
  /** The exact time on hold in half days (two make a day). When missing it is twice heldDays. */
  heldHalves?: number | null;
  /** The exact working time spent On Hold, In Review or on leave, in minutes (an 8 hour day is 480). Wins over heldHalves when present. */
  heldMinutes?: number | null;
  /** Working days of grace after the end date (1, given once; 0 once the end date has been reset by a reopening). */
  graceDays?: number;
  /** The day it was last sent for review: lateness is judged on that day, not on the day it was approved. */
  reviewSubmittedAt?: Date | null;
  /** Waiting for review, or for an answer to a request for more time: not the person's doing, so never late. */
  pausedByOthers?: boolean;
  /** A manager's decision on this task's marks (see Task.marksStatus). null state = the normal rules. */
  marks?: { state: 'pending' | 'approved' | 'rejected' | null; awarded: number | null; creditDate: Date | null };
}

/**
 * The collaborators who actually work on a task: those whose turn has started. Someone who is only waiting for their part
 * (or was invited and has not had their turn) does no work, earns nothing and does not take a share away from the others.
 */
/**
 * Was the task In Progress on this calendar day (organisation time)? Read from its status history, so a task that was only moved to In Progress
 * later, or was still in To-do on that day, was not being worked then. Weekends and holidays count like any other day here.
 */
export function wasInProgressOn(
  t: Pick<CreditTask, 'initialActive' | 'createdAt' | 'completedAt' | 'statusEvents'>,
  day: string,
  dayKey: (d: Date) => string,
  nowKey: string,
): boolean {
  let from: Date | null = t.initialActive ? t.createdAt : null;
  const covers = (x: Date, y: Date) => dayKey(x) <= day && day <= dayKey(y);
  for (const e of t.statusEvents) {
    if (e.toActive && !from) from = e.at;
    else if (!e.toActive && from) {
      if (covers(from, e.at)) return true;
      from = null;
    }
  }
  return !!from && covers(from, t.completedAt ?? new Date(`${nowKey}T12:00:00Z`));
}

export function workingCollaborators(t: Pick<CreditTask, 'collaboratorIds' | 'turns'>): string[] {
  const all = [...new Set(t.collaboratorIds)];
  if (!t.turns || t.turns.length === 0) return all;
  return all.filter((id) => t.turns!.some((x) => x.userId === id && x.from));
}

/** Is this person on the task right now: its assignee, or a collaborator whose turn has started and not yet finished? */
export function isOnTurn(t: Pick<CreditTask, 'assigneeId' | 'collaboratorIds' | 'turns'>, userId: string): boolean {
  // the turns are the record of who is working on it; the assignee is only the fallback when there are none
  if (t.turns && t.turns.length > 0) return t.turns.some((x) => x.userId === userId && x.from && !x.to);
  return t.assigneeId === userId || t.collaboratorIds.includes(userId);
}

export interface CreditContext {
  memberIds: ReadonlySet<string>;
  holidaysOf: (userId: string | null) => ReadonlySet<string>;
  /** The calendar day (organisation time) of a moment, as YYYY-MM-DD. */
  dayKey: (d: Date) => string;
  isBusinessDay: (d: Date, holidays: ReadonlySet<string>) => boolean;
  nowKey: string;
  /** The real moment of "now": today counts only the halves that have already passed (the same as the Timesheet). Without it today counts as a whole day. */
  nowAt?: Date;
  points: number;
  basis: 'days' | 'tasks';
  /** Less than this many credited days is not enough evidence of work to pay anything for finishing early. */
  minEvidenceDays: number;
  /**
   * The middle of the morning half and of the afternoon half of a day. When given, a day In Progress is credited by halves: a half counts when the
   * task was In Progress at its middle (so a task stopped in the evening earned the whole day, one stopped before the middle of the morning earned
   * nothing for that day). Without it a day touched by the work counts in full.
   */
  halfMarks?: (dayKey: string) => [Date, Date];
  /**
   * The working minutes (9:30 AM to 6:30 PM without the lunch hour: 480 a day) of a calendar day that fall inside [from, to). When given, a day In Progress is credited
   * by the hour: the hours worked that day divided by 8. The day a task is finished counts only the hours worked that day (changed 2026-12-24).
   */
  workMinutesOn?: (dayKey: string, from: Date, to: Date) => number;
  /** While a subtask of a main task is worked, the main task still earns this percent of the day marks of those hours (a small share, on top of the 8 hour day). */
  subtaskSharePct?: number;
  /** Where the halves of a day start and end: [start of the day, the end of the morning half, end of the day]. */
  halfEdges?: (dayKey: string) => [Date, Date, Date];
}

export interface PersonCredit {
  /** Credited days of work by calendar day. */
  days: Map<string, number>;
  total: number;
}

export interface TaskCredit {
  task: CreditTask;
  /** Set when the marks wait for a manager (pending) or were refused (rejected): the task earns nothing meanwhile. */
  held?: 'pending' | 'rejected';
  /** Set when a manager gave an exact amount of marks: it replaces the day-by-day calculation. */
  lump?: number;
  isSubtask: boolean;
  /** For a subtask: the full marks of its main task (the bonus for finishing the subtask is a share of this). */
  parentValue?: number;
  hasSubtasks: boolean;
  /** A task passed from person to person: each takes marks for the days they worked, one after another, from the task's total days. */
  shared?: boolean;
  /** Planned effort in working days (the most that can be credited). */
  budget: number;
  /** A group project or collaborators with their own days: the most each person can be credited, in working days. */
  budgetOf?: Map<string, number>;
  /** Of that, the days their own subtasks took from the main task. */
  cut?: Map<string, number>;
  /** A group project: the share of a day's marks that applies to this person on this day. */
  weigh?: (person: string, day: string) => number;
  /** Marks for one credited day of work on this task. */
  rate: number;
  /** Credited days of real work, over everybody who worked on it. */
  load: number;
  /** Unused planned days paid because the task finished early. */
  early: number;
  /**
   * When the early-finish credit is paid: a share for each planned working day that is left after the finish, as those days
   * pass (so finishing a month-long plan in a week does not drop the whole bonus on one day). Adds up to `early`.
   */
  earlyDays: Map<string, number>;
  evidence: 'status' | 'calendar' | 'hours' | 'none';
  people: Map<string, PersonCredit>;
  /** A main task: days ("person|YYYY-MM-DD" to days) it earns as its small share while its own subtasks were being worked. */
  subtaskShare: Map<string, number>;
  /**
   * The hours really used, in whole hours, person by person and day by day, after the 8 hour day was shared between the tasks running that day.
   * Not limited by the task's budget (that only limits the marks): this is the one number every screen shows as the hours used.
   */
  worked: Map<string, Map<string, number>>;
  /** Whole hours each day the task was In Progress, BEFORE the 8 hour day was shared between tasks (person, then day): what the daily marks pay. */
  active: Map<string, Map<string, number>>;
  /** A task counted in hours per day: the minutes really on the clock, person by person and day by day (the clock is shown as it is, never rounded up per day). */
  logged: Map<string, Map<string, number>>;
  /** An hours-per-day task: the minutes counted by the plan without the clock (past days of a late entry, the finishing day): person, then day. */
  auto: Map<string, Map<string, number>>;
  /** Overtime on a task counted in days (a weekend or holiday claimed or planned, or an evening), in minutes: person, then day. Not part of `worked`; the hours used add the two. */
  overtime: Map<string, Map<string, number>>;
}

export interface CreditResult {
  credits: Map<string, TaskCredit>;
}


/**
 * "I forgot to create it": a task entered after its own end date. It goes to review and, once someone above approves it, it is Completed.
 * It only records work that was already finished, so it is counted on its planned start and end dates (split into the right months),
 * never on the day it was entered or approved, and it is never late. (A task created while its dates were still running is a normal
 * task: finishing it after its end date makes it overdue.)
 */
export function isRecordedAfterwards(
  t: { category: string; completedAt: Date | null; dueDate: Date | null; createdAt: Date },
  dayKey: (d: Date) => string,
): boolean {
  if (t.category !== 'done' || !t.completedAt || !t.dueDate) return false;
  const created = dayKey(t.createdAt);
  return created > dayKey(t.dueDate);
}

/** The planned effort of a task in working days (an hours-per-day task counts its planned hours over its working days, six hours to a day). */
// exact to a hundredth of a day: rounding to a tenth made some tasks worth a little more and some a little less than their plan
const round1e = (v: number) => Math.round(v * 100) / 100;
/** Has the work begun: finished, being worked now, or In Progress at some time? (Cancelling a task that was never started is not starting it.) */
function everStarted(t: CreditTask): boolean {
  return t.category === 'done' || t.activeNow || t.initialActive || t.statusEvents.some((e) => e.toActive);
}

/**
 * A task or subtask counted in days that is started on the very day it was created, for that day or an earlier start, counts that whole day:
 * the first stretch of work begins at the start of the day (9:30 AM in working time), whatever time of day it was really started. Not when it
 * had been On Hold or In Review before that first start, and not when it was first started after the working day was over (6:30 PM).
 */
function countCreationDayWhole(spans: [Date, Date][], t: CreditTask, dayKey: (d: Date) => string): void {
  if (t.estimateUnit === 'hours' || spans.length === 0) return;
  const [from, to] = spans[0];
  const created = dayKey(t.createdAt);
  if (dayKey(from) !== created || dayKey(t.startDate ?? t.createdAt) > created) return;
  if (from.getTime() >= zonedInstant(created, WORKDAY_END_MINUTE).getTime()) return;
  if (t.statusEvents.some((e) => e.paused && e.at.getTime() < from.getTime())) return;
  spans[0] = [zonedInstant(created, 0), to];
}

/** The most an hours task can be credited for working longer than planned: 1.1 means a tenth more than the estimate. */
export const OVER_ESTIMATE_CAP = 1.1;
export function effortDaysOf(t: { estimateValue: number | null; estimateUnit: string | null; startDate: Date | null; dueDate: Date | null; timeLogs: { minutes: number }[] }): number {
  if (!t.estimateValue || t.estimateValue <= 0) return 0.5;
  const estMin = estimateTotalMinutes({ value: t.estimateValue, unit: t.estimateUnit, startDate: t.startDate, dueDate: t.dueDate }) ?? 0;
  const estDays = estMin / WORK_DAY_MINUTES;
  if (t.estimateUnit === 'days') return Math.max(0.25, round1e(estDays));
  // hours-per-day: time worked past the estimate earns only a small extra (a tenth more at most), however many extra hours are worked
  const worked = t.timeLogs.reduce((a, l) => a + l.minutes, 0) / WORK_DAY_MINUTES;
  return Math.max(0.25, round1e(Math.max(estDays, Math.min(worked, estDays * OVER_ESTIMATE_CAP))));
}

export function computeCredits(tasks: CreditTask[], ctx: CreditContext): CreditResult {
  const addDays = (key: string, n: number) => {
    const d = new Date(`${key}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const eachKey = (fromKey: string, toKey: string): string[] => {
    const out: string[] = [];
    let k = fromKey;
    while (k <= toKey && out.length < 800) {
      out.push(k);
      k = addDays(k, 1);
    }
    return out;
  };

  /** The working days a piece of work is planned over (start to due, weekends and holidays skipped). */
  const planDays = (t: { startDate: Date | null; dueDate: Date | null; createdAt: Date }, holidays: ReadonlySet<string>): string[] => {
    if (!t.dueDate) return [];
    const dueKey = ctx.dayKey(t.dueDate);
    let fromKey = ctx.dayKey(t.startDate ?? t.createdAt);
    if (fromKey > dueKey) fromKey = dueKey;
    const out = eachKey(fromKey, dueKey).filter((k) => ctx.isBusinessDay(new Date(`${k}T00:00:00Z`), holidays));
    return out.length > 0 ? out : [dueKey];
  };

  const effortDays = effortDaysOf;

  const credits = new Map<string, TaskCredit>();
  type Entry = { taskId: string; person: string; day: string; load: number; /** the day the task was finished: it keeps its whole day before the other tasks share what is left */ finish?: boolean; /** A piece done entirely outside working time: its hours are what they are. */ off?: boolean };
  const entries: Entry[] = [];

  for (const t of tasks) {
    // (a cancelled task keeps the marks for the days that were worked; a manager may instead refuse the marks, which holds them back below)
    const holidays = ctx.holidaysOf(t.assigneeId);
    // Priority is only a label (what kind of work the person is on): it never changes what a task is worth.
    const pts = ctx.points;
    const hasSubtasks = t.subtasks.length > 0 && !t.parent;
    const parent = t.parent && t.parent.subtasks.length > 0 ? t.parent : null;
    const isSubtask = !!parent;

    // ---- how much this task is worth: a budget of credit days and marks per credited day
    let budget = 0;
    let value = 0;
    let parentValue: number | undefined;
    if (ctx.basis === 'days') {
      budget = effortDays(t);
      value = budget * pts;
    } else {
      budget = Math.max(1, planDays(t, holidays).length);
      value = pts;
      // a flat-value department: a subtask is worth its share of its main task's value, by its days
      if (parent) value = pts * Math.min(1, budget / Math.max(1, planDays(parent, holidays).length));
    }
    const shared = !t.team && (!!t.parts || (t.collaboratorIds.length >= 2 && !!t.turns && t.turns.length > 0));
    // who can be credited how much, when each person has a budget of their own
    const logsOf = (userId: string) => t.timeLogs.filter((l) => l.userId === userId);
    let budgetOf: Map<string, number> | undefined;
    if (t.team) {
      const planned = ctx.basis === 'days' ? effortDays({ ...t, timeLogs: [] }) : budget;
      value = ctx.basis === 'days' ? planned * pts : value;
      budget = planned;
      budgetOf = new Map(t.team.map((m) => [m.userId, ctx.basis === 'days' ? effortDays({ ...t, timeLogs: logsOf(m.userId) }) : planned]));
    } else if (t.parts) {
      budgetOf = new Map(t.parts.map((p) => [p.userId, ctx.basis === 'days'
        ? effortDays({ estimateValue: t.estimateUnit === 'hours' ? p.estimate ?? t.estimateValue : p.estimate ?? Math.max(1, planDays({ startDate: p.startDate, dueDate: p.dueDate, createdAt: t.createdAt }, holidays).length), estimateUnit: t.estimateUnit, startDate: p.startDate, dueDate: p.dueDate, timeLogs: logsOf(p.userId) })
        : Math.max(1, planDays({ startDate: p.startDate, dueDate: p.dueDate, createdAt: t.createdAt }, holidays).length)]));
      const total = [...budgetOf.values()].reduce((a, v) => a + v, 0);
      if (ctx.basis === 'days') value = total * pts;
      budget = total;
    }
    // a task a manager gave with a high priority is worth more (and costs more when late); the daily and the finishing marks both follow
    // (on a group project it is added person by person: see team-view.ts)
    value *= (1 + (parent ? parent.priorityBoost ?? 0 : t.team ? 0 : t.priorityBoost ?? 0)) * (t.groupShare ?? 1);
    /** A group project: while two or more people are on it, each person's day is worth the group share of a day. */
    const weigh = t.team
      ? (person: string, day: string) => (t.team!.some((m) => m.userId !== person && stayCovers(m.stays, day)) ? t.teamShare ?? 1 : 1)
      : undefined;

    const credit: TaskCredit = {
      task: t,
      shared,
      isSubtask,
      parentValue,
      hasSubtasks,
      budget,
      budgetOf,
      cut: budgetOf ? new Map<string, number>() : undefined,
      weigh,
      rate: budget > 1e-9 ? value / budget : 0,
      load: 0,
      early: 0,
      earlyDays: new Map(),
      evidence: 'none',
      people: new Map(),
      subtaskShare: new Map(),
      worked: new Map(),
      active: new Map(),
      logged: new Map(),
      auto: new Map(),
      overtime: new Map(),
    };
    credits.set(t.id, credit);
    const decision = t.marks?.state ?? null;
    if (decision === 'pending' || decision === 'rejected') {
      credit.held = decision;
      continue;
    }
    if (decision === 'approved' && t.marks?.awarded != null) {
      credit.lump = t.marks.awarded;
      continue;
    }
    if (budget <= 1e-9) continue;

    // finished entirely outside working time: paid by its hours only (see offPiece)
    if (t.offPiece) {
      credit.evidence = 'status';
      credit.budget = Math.min(credit.budget, t.offPiece.hours / 8);
      entries.push({ taskId: t.id, person: t.offPiece.person, day: t.offPiece.day, load: t.offPiece.hours / 8, off: true });
      continue;
    }

    const people = t.collaboratorIds.length >= 2 ? [...new Set(t.collaboratorIds)] : null;
    const ownersOn = (day: string): string[] => {
      // everyone on a group project that day, except somebody on leave
      if (t.team) return t.team.filter((m) => stayCovers(m.stays, day) && !t.awayDays?.has(`${m.userId}|${day}`)).map((m) => m.userId);
      // collaborators with their own plan: whoever's turn covered the day
      if (t.parts) return t.parts.filter((p) => !!p.from && ctx.dayKey(p.from) <= day && (!p.to || day <= ctx.dayKey(p.to))).map((p) => p.userId);
      // Collaborators work in turns: someone waiting for their part, or whose part is finished, did not work these days.
      if (people && t.turns && t.turns.length > 0) {
        return people.filter((p) => {
          const turn = t.turns!.find((x) => x.userId === p);
          if (!turn || !turn.from) return false;
          return ctx.dayKey(turn.from) <= day && (!turn.to || day <= ctx.dayKey(turn.to));
        });
      }
      if (people) return people;
      let owner = t.initialOwner;
      for (const e of t.ownerEvents) if (ctx.dayKey(e.at) <= day) owner = e.to;
      return owner ? [owner] : [];
    };

    // A person's part may be measured differently from the next person's (hours per day or days): each keeps the type of their own turn.
    const sharedUnits = shared && t.turns!.some((x) => x.unit);
    const unitOf = (person: string): 'hours' | 'days' => {
      const own = t.turns?.find((x) => x.userId === person)?.unit;
      return own ?? (t.estimateUnit === 'hours' ? 'hours' : 'days');
    };

    const finishKey = t.category === 'done' && t.completedAt ? ctx.dayKey(t.completedAt) : null;
    const inWindow = (day: string, person: string): boolean =>
      inTaskWindow(day, ctx.dayKey(t.startDate ?? t.createdAt), t.dueDate ? ctx.dayKey(effectiveDueDate(t.dueDate, t.heldDays ?? 0, ctx.holidaysOf(person))) : null, finishKey);

    // ---- on which days was it really being worked?
    if (t.estimateUnit === 'hours' || sharedUnits) {
      credit.evidence = 'hours';
      const perDay = new Map<string, number>();
      for (const l of t.timeLogs) {
        if (!ctx.memberIds.has(l.userId) || l.minutes <= 0) continue;
        if (sharedUnits && unitOf(l.userId) !== 'hours') continue;
        const day = ctx.dayKey(l.loggedAt);
        if (day > ctx.nowKey) continue;
        // weekends and holidays are not working days: time worked on them earns no day marks, unless the whole piece of work was started and
        // finished outside working time (see offOnlyDays), when that day counts as worked (the same day's marks, with no extra: the extra is for an approved overtime request only)
        if (!ctx.isBusinessDay(new Date(`${day}T00:00:00Z`), ctx.holidaysOf(l.userId)) && !t.offOnlyDays?.has(`${l.userId}|${day}`)) continue;
        const key = `${l.userId}|${day}`;
        perDay.set(key, (perDay.get(key) ?? 0) + l.minutes / WORK_DAY_MINUTES);
        const clock = credit.logged.get(l.userId) ?? new Map<string, number>();
        clock.set(day, (clock.get(day) ?? 0) + l.minutes);
        credit.logged.set(l.userId, clock);
      }
      // by the plan, without the clock: the past days of work entered late, and the finishing day (see plannedHourMinutes)
      const createdDay = ctx.dayKey(t.createdAt);
      const startDay = ctx.dayKey(t.startDate ?? t.createdAt);
      const planFor = t.team ? t.team.map((m) => m.userId) : t.assigneeId ? [t.assigneeId] : [];
      // (a task approved by a manager with nothing clocked keeps being paid by its planned days, below, unless it was entered late)
      for (const owner of planFor) if (!sharedUnits && ctx.memberIds.has(owner) && (perDay.size > 0 || decision !== 'approved' || startDay < createdDay)) {
        const clock = credit.logged.get(owner) ?? new Map<string, number>();
        const auto = plannedHourMinutes({
          startKey: startDay,
          createdKey: createdDay,
          dueKey: t.dueDate ? ctx.dayKey(t.dueDate) : null,
          finishKey: t.category === 'done' && t.completedAt ? ctx.dayKey(t.completedAt) : null,
          perDayMinutes: (t.estimateValue ?? 0) * 60,
          // work entered late counts once it is started or finished; any other hours task needs time on the clock first (finishing with nothing clocked earns nothing)
          started: perDay.size > 0 || (startDay < createdDay && everStarted(t)),
          isBusinessDay: (day) => ctx.isBusinessDay(new Date(`${day}T00:00:00Z`), ctx.holidaysOf(owner)),
          clocked: clock,
          nowKey: ctx.nowKey,
        });
        if (t.team) {
          const stays = t.team.find((m) => m.userId === owner)!.stays;
          for (const day of [...auto.keys()]) if (day >= createdDay || !stayCovers(stays, day)) auto.delete(day);
        }
        for (const [day, minutes] of auto) {
          const key = `${owner}|${day}`;
          perDay.set(key, (perDay.get(key) ?? 0) + minutes / WORK_DAY_MINUTES);
          clock.set(day, (clock.get(day) ?? 0) + minutes);
        }
        if (auto.size) {
          credit.logged.set(owner, clock);
          credit.auto.set(owner, auto);
        }
      }
      // An approved task with no time logged at all is paid by its planned days, like any task finished without a clock.
      if (perDay.size > 0 || decision !== 'approved' || sharedUnits) {
        for (const [key, load] of perDay) {
          const [person, day] = key.split('|');
          if (inWindow(day, person)) entries.push({ taskId: t.id, person, day, load });
          else {
            // outside start to end: the hours are still shown as used, they just earn nothing
            const used = credit.worked.get(person) ?? new Map<string, number>();
            used.set(day, (used.get(day) ?? 0) + load * 8);
            credit.worked.set(person, used);
          }
        }
        // a shared task with some parts in days goes on to count those days below
        if (!sharedUnits) continue;
      }
      credit.evidence = 'none';
    }

    const endKey = t.completedAt ? ctx.dayKey(t.completedAt) : ctx.nowKey;
    const startKey = ctx.dayKey(t.startDate ?? t.createdAt);
    const calendar = (): string[] => eachKey(startKey > endKey ? endKey : startKey, endKey);
    let days: string[] = [];
    // The days a task was really In Progress, from its status history, with how much of each day (a half counts when the task was In Progress
    // at the middle of it; the half in which the task was finished always counts).
    const statusDays = (): Map<string, number> => {
      const spans: [Date, Date][] = [];
      let from: Date | null = t.initialActive ? t.createdAt : null;
      for (const e of t.statusEvents) {
        if (e.toActive && !from) from = e.at;
        else if (!e.toActive && from) {
          spans.push([from, e.at]);
          from = null;
        }
      }
      if (from) spans.push([from, t.completedAt ?? (ctx.nowAt && ctx.dayKey(ctx.nowAt) === ctx.nowKey ? ctx.nowAt : new Date(`${ctx.nowKey}T12:00:00Z`))]);
      // nothing after the real finish time counts, however late Completed was clicked (12:00 UTC is a claimed day, not a time)
      if (finishKey && !t.completedAt!.toISOString().endsWith('T12:00:00.000Z')) {
        for (const span of spans) if (span[1] > t.completedAt!) span[1] = span[0] > t.completedAt! ? span[0] : t.completedAt!;
      }
      // started on the very day it was created (for that day or earlier): that whole day counts, from the start of the working day
      countCreationDayWhole(spans, t, ctx.dayKey);
      if (ctx.workMinutesOn) {
        const workMinutesOn = ctx.workMinutesOn;
        const byHour = new Map<string, number>();
        for (const [x, y] of spans) {
          for (const k of eachKey(ctx.dayKey(x), ctx.dayKey(y))) byHour.set(k, Math.min(1, (byHour.get(k) ?? 0) + workMinutesOn(k, x, y) / WORK_DAY_MINUTES));
        }
        const kept = new Map<string, number>();
        // a task counted in days earns whole hours: every started hour counts as a full hour (an eighth of a day)
        const wholeHours = t.estimateUnit !== 'hours';
        for (const [k, v] of byHour) if (v > 1e-9) kept.set(k, wholeHours ? Math.min(1, Math.ceil(v * 8 - 1e-9) / 8) : v);
        return new Map([...kept].sort((p1, p2) => (p1[0] < p2[0] ? -1 : 1)));
      }
      const halves = new Set<string>();
      const wholeDays = new Set<string>();
      for (const [x, y] of spans) {
        const finished = !!t.completedAt && Math.abs(y.getTime() - t.completedAt.getTime()) < 60_000;
        for (const k of eachKey(ctx.dayKey(x), ctx.dayKey(y))) {
          if (!ctx.halfMarks || !ctx.halfEdges) { wholeDays.add(k); continue; }
          const [m, a] = ctx.halfMarks(k);
          const [d0, noon, d1] = ctx.halfEdges(k);
          if ((m >= x && m < y) || (finished && y >= d0 && y < noon && x < noon)) halves.add(`${k}|m`);
          if ((a >= x && a < y) || (finished && y >= noon && y < d1 && x < d1)) halves.add(`${k}|a`);
        }
      }
      const out = new Map<string, number>();
      for (const k of wholeDays) out.set(k, 1);
      for (const h of halves) { const k = h.slice(0, 10); out.set(k, Math.min(1, (out.get(k) ?? 0) + 0.5)); }
      return new Map([...out].sort((p1, p2) => (p1[0] < p2[0] ? -1 : 1)));
    };
    let loadOf = (_day: string): number => 1;
    const createdKey = ctx.dayKey(t.createdAt);
    // Work entered AFTER its own end date (e.g. a subtask added this month for last month) only records work that was already
    // done: its days are the planned start to end days, so the credit lands where the work happened, not the day it was typed in
    // or marked finished.
    const recordedAfterwards = isRecordedAfterwards(t, ctx.dayKey);
    // A task entered after its start date (created for dates in the past): the days before it was entered count by the planned
    // dates. From the day it was entered, only the days it was really In Progress count.
    const backdated = !recordedAfterwards && startKey < createdKey && everStarted(t);
    if (recordedAfterwards) {
      const dueKey = ctx.dayKey(t.dueDate!);
      const last = dueKey < endKey ? dueKey : endKey;
      days = eachKey(startKey > last ? last : startKey, last);
      credit.evidence = 'calendar';
    } else if (backdated) {
      const found = t.statusEvents.length > 0 ? statusDays() : null;
      // (finished without ever being In Progress: counted by its dates, like any finished task with no history)
      const live = found && found.size === 0 && t.category === 'done' ? null : found;
      days = calendar().filter((k) => k < createdKey || (live ? live.has(k) : t.category === 'done' || t.activeNow));
      if (live) loadOf = (k) => (k < createdKey ? 1 : live.get(k) ?? 1);
      credit.evidence = live ? 'status' : 'calendar';
    } else if (t.statusEvents.length === 0) {
      if (t.category === 'done' && t.completedAt) {
        days = calendar();
        credit.evidence = 'calendar';
      } else if (t.activeNow) {
        days = calendar();
        credit.evidence = 'calendar';
      }
    } else {
      const fromStatus = statusDays();
      if (fromStatus.size > 0) {
        days = [...fromStatus.keys()];
        loadOf = (k) => fromStatus.get(k) ?? 1;
        credit.evidence = 'status';
      } else if (t.category === 'done' && t.completedAt) {
        days = calendar();
        credit.evidence = 'calendar';
      }
    }
    // A task being worked with no stage history (created already In Progress) has no record of today's hours: today counts only the
    // working time that has passed since 9:30, like every other open task, never the whole day in advance.
    if (t.statusEvents.length === 0 && t.activeNow && t.category !== 'done' && ctx.nowAt && ctx.workMinutesOn && days.includes(ctx.nowKey)) {
      const minutes = ctx.workMinutesOn(ctx.nowKey, zonedInstant(ctx.nowKey, 0), ctx.nowAt);
      const earlier = loadOf;
      if (minutes <= 0) days = days.filter((k) => k !== ctx.nowKey);
      else loadOf = (k) => (k === ctx.nowKey ? Math.min(1, Math.ceil((minutes / WORK_DAY_MINUTES) * 8 - 1e-9) / 8) : earlier(k));
    }
    // A main task and its subtasks are one piece of work. On a day one of its subtasks was actually worked, the day belongs to that
    // subtask; when no subtask was worked (for instance it was planned but not started yet) the main task keeps the day, so a day of
    // real work is never left unpaid and never paid twice.
    for (const day of days) {
      if (day > ctx.nowKey) continue;
      for (const person of ownersOn(day)) {
        if (!ctx.memberIds.has(person)) continue;
        if (sharedUnits && unitOf(person) === 'hours') continue;
        if (!inWindow(day, person)) continue;
        // weekends and holidays are not working days, unless the whole piece of work was started and finished outside working time
        if (!ctx.isBusinessDay(new Date(`${day}T00:00:00Z`), ctx.holidaysOf(person)) && !t.offOnlyDays?.has(`${person}|${day}`)) continue;
        // (work added for past dates finished on its end date, whatever day it was typed in)
        const finishDay = t.category === 'done' && t.completedAt ? ctx.dayKey(recordedAfterwards ? t.dueDate! : t.completedAt) : null;
        entries.push({ taskId: t.id, person, day, load: loadOf(day), finish: day === finishDay });
      }
    }
  }

  // ---- credit each task day by day. One person has 8 hours in a day: the hours of the tasks running that day are whole hours (every started hour
  // counts) and, when together they are more than 8, the day is shared between them in whole hours. A main task first gives up the hours its own
  // subtasks were worked (the same work, never paid twice), and its planned days shrink by the same.
  // (never beyond its budget, and a collaborator's fair share of it)
  const DAY_HOURS = 8;
  const groups = new Map<string, { e: Entry; h: number }[]>();
  const isHoursTask = (e: Entry) => credits.get(e.taskId)!.task.estimateUnit === 'hours';
  // share `cap` whole hours between the entries by what each asked for (largest remainder, so the shares add up to exactly `cap`)
  const shareHours = (items: { e: Entry; h: number }[], cap: number) => {
    const total = items.reduce((acc, x) => acc + x.h, 0);
    if (total <= cap) return;
    // an hours task is the exact clock: share by proportion, no whole hours
    if (items.some((x) => !Number.isInteger(x.h))) { for (const x of items) x.h = (x.h * cap) / total; return; }
    const shares = items.map((x) => (x.h * cap) / total);
    const floors = shares.map((v) => Math.floor(v));
    let left = cap - floors.reduce((acc, v) => acc + v, 0);
    const order = shares.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((p1, p2) => p2.frac - p1.frac || p1.i - p2.i);
    for (const o of order) {
      if (left <= 0) break;
      floors[o.i] += 1;
      left--;
    }
    items.forEach((x, i) => { x.h = floors[i]; });
  };
  for (const e of entries) {
    // a task counted in hours uses exactly what was clocked; a task counted in days uses whole started hours
    const most = credits.get(e.taskId)!.task.halfDay ? DAY_HOURS / 2 : DAY_HOURS;
    const h = isHoursTask(e) ? Math.min(most, Math.max(0, e.load * DAY_HOURS)) : Math.min(most, Math.max(1, Math.ceil(e.load * DAY_HOURS - 1e-9)));
    const key = `${e.person}|${e.day}`;
    const list = groups.get(key);
    if (list) list.push({ e, h });
    else groups.set(key, [{ e, h }]);
  }
  // (every main task gives up its subtasks' hours first, so its planned days are final before any day is paid)
  for (const list of groups.values()) {
    // the main task gives up what its subtasks took
    for (const x of list) {
      const c = credits.get(x.e.taskId)!;
      if (!c.hasSubtasks || c.evidence === 'hours') continue;
      const taken = list.filter((y) => !y.e.off && credits.get(y.e.taskId)!.task.parent?.id === c.task.id).reduce((acc, y) => acc + y.h, 0);
      const give = Math.min(x.h, taken);
      if (give > 0) {
        x.h -= give;
        if (c.cut) c.cut.set(x.e.person, (c.cut.get(x.e.person) ?? 0) + give / DAY_HOURS);
        else c.budget = Math.max(0, c.budget - give / DAY_HOURS);
        // while its subtasks are worked the main task still earns a small share of those hours (on top of the 8 hour day)
        const pct = ctx.subtaskSharePct ?? 0;
        if (pct > 0) {
          c.subtaskShare.set(`${x.e.person}|${x.e.day}`, ((give / DAY_HOURS) * pct) / 100);
          if (!c.people.has(x.e.person)) c.people.set(x.e.person, { days: new Map<string, number>(), total: 0 });
        }
      }
    }
  }
  // what each task asked for before the day was shared (the daily marks pay every running task its own day)
  for (const list of groups.values()) {
    for (const x of list) {
      const c = credits.get(x.e.taskId)!;
      const byDay = c.active.get(x.e.person) ?? new Map<string, number>();
      byDay.set(x.e.day, (byDay.get(x.e.day) ?? 0) + x.h);
      c.active.set(x.e.person, byDay);
    }
  }
  /** Marks one day of one task for one person: never beyond the task's planned days or the person's fair share of them. */
  const roomFor = (e: Entry): number => {
    const credit = credits.get(e.taskId)!;
    const n = credit.task.collaboratorIds.length >= 2 ? Math.max(1, workingCollaborators(credit.task).length) : 1;
    const total = credit.people.get(e.person)?.total ?? 0;
    // a budget of their own (group project, or collaborators with their own days)
    if (credit.budgetOf) return (credit.budgetOf.get(e.person) ?? credit.budget) - (credit.cut?.get(e.person) ?? 0) - total;
    return credit.shared ? credit.budget - credit.load : Math.min(credit.budget - credit.load, credit.budget / n - total);
  };
  const pay = (e: Entry) => {
    const credit = credits.get(e.taskId)!;
    const t = credit.task;
    // the task's value is shared between the people who worked on it: someone still waiting for their turn takes no share
    const n = t.collaboratorIds.length >= 2 ? Math.max(1, workingCollaborators(t).length) : 1;
    // the hours used: what was worked that day (whole hours), whatever the budget lets the marks pay
    const usedByDay = credit.worked.get(e.person) ?? new Map<string, number>();
    usedByDay.set(e.day, (usedByDay.get(e.day) ?? 0) + (isHoursTask(e) ? e.load * DAY_HOURS : Math.round(e.load * DAY_HOURS)));
    credit.worked.set(e.person, usedByDay);
    const person = credit.people.get(e.person) ?? { days: new Map<string, number>(), total: 0 };
    // a shared task is taken from one pool of days in the order they were worked: the first person keeps every day they worked, and what
    // is left is the next person's, so nobody's marks change because somebody else comes after them
    const room = roomFor(e);
    const got = Math.max(0, Math.min(e.load, room));
    if (got <= 1e-9) return;
    person.days.set(e.day, (person.days.get(e.day) ?? 0) + got);
    person.total += got;
    credit.people.set(e.person, person);
    credit.load += got;
  };
  // day by day, oldest first, so what a task can still be paid is known when its day is shared
  const dayOrder = [...groups.keys()].sort((a, b) => (a.split('|')[1] < b.split('|')[1] ? -1 : a.split('|')[1] > b.split('|')[1] ? 1 : 0));
  for (const key of dayOrder) {
    const list = groups.get(key)!;
    // (a piece done outside working time is not part of the 8 hour day: it keeps its own hours and takes none from the day's other work)
    for (const x of list) if (x.e.off && x.h > 0) pay({ ...x.e, load: x.h / DAY_HOURS });
    const live = list.filter((x) => x.h > 0 && !x.e.off);
    // Who comes first when a day is more than 8 hours: the hours really on the clock; then the work finished that day (it keeps its whole
    // day); then the rest. Hours a task can no longer be paid for (its planned days are used up) only take what is left over.
    const real = (x: (typeof live)[number]) => {
      const credit = credits.get(x.e.taskId)!;
      return Math.max(0, (credit.logged.get(x.e.person)?.get(x.e.day) ?? 0) - (credit.auto.get(x.e.person)?.get(x.e.day) ?? 0));
    };
    const wants = live.map((x) => {
      const exact = isHoursTask(x.e);
      const payable = Math.min(x.h, Math.max(0, exact ? roomFor(x.e) * DAY_HOURS : Math.ceil(roomFor(x.e) * DAY_HOURS - 1e-9)));
      const clocked = Math.min(payable, exact ? real(x) / 60 : Math.ceil(real(x) / 60 - 1e-9));
      return { x, clocked, rest: payable - clocked, spare: x.h - payable, got: 0 };
    });
    let left = DAY_HOURS;
    // Today only fills as far as it has gone: what is neither on the clock nor finished shares the working hours that have passed since 9:30,
    // counted over ALL of a person's tasks together (each task alone was already limited, but several could still add up to 8 by mid-morning).
    const [who, day] = key.split('|');
    const passed = day === ctx.nowKey && ctx.nowAt && ctx.workMinutesOn && ctx.isBusinessDay(new Date(`${day}T00:00:00Z`), ctx.holidaysOf(who))
      ? Math.min(DAY_HOURS, Math.ceil(ctx.workMinutesOn(day, zonedInstant(day, 0), ctx.nowAt) / 60 - 1e-9))
      : null;
    const kept = (w: (typeof wants)[number]) => !!w.x.e.finish;
    const hand = (items: { w: (typeof wants)[number]; h: number }[]) => {
      const asked = items.filter((i) => i.h > 0).map((i) => ({ e: i.w.x.e, h: i.h, w: i.w }));
      shareHours(asked, left);
      for (const a of asked) { (a as unknown as { w: (typeof wants)[number] }).w.got += a.h; left -= a.h; }
    };
    hand(wants.map((w) => ({ w, h: w.clocked })));
    hand(wants.filter(kept).map((w) => ({ w, h: w.rest })));
    if (passed !== null) left = Math.max(0, Math.min(left, passed - (DAY_HOURS - left)));
    hand(wants.filter((w) => !kept(w)).map((w) => ({ w, h: w.rest })));
    hand(wants.map((w) => ({ w, h: w.spare })));
    for (const w of wants) w.x.h = w.got;
    // hours counted by the plan (no clock behind them) stay inside the task's share of the day, and only fill what the clock and the day-counted
    // tasks have left of the 8 hours; time really clocked is always shown in full
    const planned = (x: (typeof live)[number]) => credits.get(x.e.taskId)?.auto.get(x.e.person)?.get(x.e.day) ?? 0;
    const setPlanned = (x: (typeof live)[number], minutes: number) => {
      const credit = credits.get(x.e.taskId)!;
      const byDay = credit.auto.get(x.e.person)!;
      const clock = credit.logged.get(x.e.person)!;
      clock.set(x.e.day, (clock.get(x.e.day) ?? 0) - planned(x) + minutes);
      if (minutes > 0) byDay.set(x.e.day, minutes);
      else byDay.delete(x.e.day);
    };
    const clockOf = (x: (typeof live)[number]) => credits.get(x.e.taskId)?.logged.get(x.e.person)?.get(x.e.day);
    for (const x of live) {
      const minutes = planned(x);
      if (minutes > 0) setPlanned(x, Math.max(0, Math.min(minutes, x.h * 60 - (clockOf(x)! - minutes))));
    }
    let over = live.reduce((sum, x) => sum + (clockOf(x) ?? x.h * 60), 0) - DAY_HOURS * 60;
    // finished work keeps its hours longest
    for (const x of [...live].sort((p1, p2) => Number(!!p1.e.finish) - Number(!!p2.e.finish))) {
      const take = Math.min(over, planned(x));
      if (take <= 0) continue;
      setPlanned(x, planned(x) - take);
      over -= take;
    }
    for (const x of live) if (x.h > 0) pay({ ...x.e, load: x.h / DAY_HOURS });
  }

  // ---- finishing early earns nothing extra: only the hours really worked are paid (the planned days that were not needed are NOT paid; removed 2026-11-20).
  // `early` and `earlyDays` stay empty so nothing is added for them.
  return { credits };
}
