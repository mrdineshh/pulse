import { halfEdges, halfMarks } from '@taskapp/shared-types';
import { holdHalvesInIntervals, isBusinessDay } from '../common/business-days.util';
import { computeCredits, isOnTurn, isRecordedAfterwards, workingCollaborators, type CreditContext, type CreditTask, type PlanRef } from './task-credit';

const IST = 330 * 60_000;
const dayKey = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
const at = (day: string, time = '10:00:00') => new Date(`${day}T${time}+05:30`);
const midnight = (day: string) => at(day, '00:00:00');

const ctx: CreditContext = {
  memberIds: new Set(['A', 'B']),
  holidaysOf: () => new Set(),
  dayKey,
  isBusinessDay,
  nowKey: '2026-11-03',
  points: 5,
  basis: 'days',
  minEvidenceDays: 0.25,
};

let seq = 0;
function task(o: Partial<CreditTask> & { start: string; due: string; est: number; done?: string; title?: string }): CreditTask {
  const id = `t${++seq}`;
  return {
    id,
    title: o.title ?? id,
    assigneeId: 'A',
    collaboratorIds: [],
    dueDate: midnight(o.due),
    startDate: midnight(o.start),
    completedAt: o.done ? at(o.done) : null,
    createdAt: at(o.start),
    estimateValue: o.est,
    estimateUnit: 'days',
    category: o.done ? 'done' : 'in_progress',
    activeNow: !o.done,
    timeLogs: [],
    statusEvents: [],
    initialActive: false,
    ownerEvents: [],
    initialOwner: 'A',
    subtasks: [],
    parent: null,
    ...o,
  } as CreditTask;
}
const started = (day: string) => [{ at: at(day), toActive: true }];

describe('computeCredits', () => {
  it('pays nothing for a task that is still in To Do', () => {
    const t = task({ start: '2026-10-05', due: '2026-10-30', est: 18, category: 'todo', activeNow: false });
    expect(computeCredits([t], ctx).credits.get(t.id)!.load).toBe(0);
  });

  it('a working day has 8 hours: two tasks running together share it, in whole hours', () => {
    const a = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: started('2026-10-05') });
    const b = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: started('2026-10-05') });
    const { credits } = computeCredits([a, b], ctx);
    // five days of 8 hours shared by two tasks: 4 hours each a day, 20 hours each
    expect(credits.get(a.id)!.load).toBeCloseTo(2.5, 5);
    expect(credits.get(b.id)!.load).toBeCloseTo(2.5, 5);
    expect(credits.get(a.id)!.load + credits.get(b.id)!.load).toBeCloseTo(5, 5); // never more than the days that passed
  });

  it('the day a task is finished takes its whole 8 hours first: the task still running that day gets what is left (nothing)', () => {
    const long = task({ start: '2026-10-05', due: '2026-10-09', est: 5, statusEvents: started('2026-10-05'), category: 'in_progress', activeNow: true });
    const quick = task({ start: '2026-10-07', due: '2026-10-07', est: 1, done: '2026-10-07', statusEvents: started('2026-10-07') });
    const { credits } = computeCredits([long, quick], { ...ctx, nowKey: '2026-10-09' });
    expect(credits.get(quick.id)!.load).toBeCloseTo(1, 5); // the whole finishing day, not 4 hours of it
    const days = credits.get(long.id)!.people.get('A')!.days;
    expect(days.get('2026-10-07') ?? 0).toBe(0);
    // every other day the running task has the day to itself, and a day never pays more than 8 hours
    expect(days.get('2026-10-06')).toBeCloseTo(1, 5);
    expect(days.get('2026-10-08')).toBeCloseTo(1, 5);
  });

  it('the hours used are the whole hours worked, not limited by what the task is worth: only the days up to the end date count, so 7 days on a 9 October end is 5 days', () => {
    const t = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-13', statusEvents: started('2026-10-05') });
    const { credits } = computeCredits([t], { ...ctx, nowKey: '2026-10-13' });
    const c = credits.get(t.id)!;
    const hours = [...c.worked.get('A')!.values()].reduce((a, b) => a + b, 0);
    expect(hours).toBe(5 * 8);
    expect(c.load).toBeLessThanOrEqual(5 + 1e-9); // the marks stop at the plan
  });

  it('three tasks at once share the 8 hours as 3, 3 and 2: whole hours that add up to exactly 8', () => {
    const mk = () => task({ start: '2026-10-05', due: '2026-10-05', est: 1, done: '2026-10-05', statusEvents: started('2026-10-05') });
    const [x, y, z] = [mk(), mk(), mk()];
    const { credits } = computeCredits([x, y, z], ctx);
    const hours = [x, y, z].map((t) => Math.round(credits.get(t.id)!.load * 8)).sort();
    expect(hours).toEqual([2, 3, 3]);
  });

  it('every started hour counts as a whole hour', () => {
    const t = task({ start: '2026-10-05', due: '2026-10-05', est: 1, done: '2026-10-05', statusEvents: [{ at: at('2026-10-05', '10:00:00'), toActive: true }, { at: at('2026-10-05', '11:10:00'), toActive: false }] });
    const load = computeCredits([t], ctx).credits.get(t.id)!.load;
    expect(Math.round(load * 8 * 1000) / 1000 % 1).toBe(0);
  });

  it('does not credit days an in-progress task spent on hold', () => {
    const t = task({
      start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09',
      statusEvents: [{ at: at('2026-10-05'), toActive: true }, { at: at('2026-10-07', '09:00:00'), toActive: false }, { at: at('2026-10-09', '09:00:00'), toActive: true }],
    });
    // active Oct 5-7 (the hold starts on the 7th, a part day) and Oct 9
    expect(computeCredits([t], ctx).credits.get(t.id)!.load).toBe(4);
  });

  it('finishing early pays nothing for the planned days that were not needed: only the days really worked', () => {
    const real = task({ start: '2026-10-05', due: '2026-10-30', est: 20, done: '2026-10-14', statusEvents: [{ at: at('2026-10-05'), toActive: true }, { at: at('2026-10-14', '17:00:00'), toActive: false }] });
    const r = computeCredits([real], ctx).credits.get(real.id)!;
    expect(r.load).toBe(8); // Oct 5-14, weekends skipped
    expect(r.early).toBe(0); // the other 12 planned days are NOT paid
    expect(r.earlyDays.size).toBe(0);
  });

  it('a task finished early across two months still earns only its worked days, in the months they were worked', () => {
    const t = task({ start: '2026-10-30', due: '2026-11-12', est: 10, done: '2026-11-04', statusEvents: [{ at: at('2026-10-30'), toActive: true }, { at: at('2026-11-04', '17:00:00'), toActive: false }] });
    const c = computeCredits([t], { ...ctx, nowKey: '2026-11-10' }).credits.get(t.id)!;
    expect(c.load).toBe(4);
    expect(c.early).toBe(0);
    const inMonth = (m: string) => [...c.people.get('A')!.days].filter(([d]) => d.startsWith(m)).reduce((a, [, v]) => a + v, 0);
    expect(inMonth('2026-10')).toBeCloseTo(1, 5);
    expect(inMonth('2026-11')).toBeCloseTo(3, 5);
  });

  it('counts a task created for past dates by its start and end dates, not by the day it was entered or ticked off', () => {
    // entered on 2 Nov for work that started on 26 Oct and is still going: the October days count as planned, the rest as it is worked
    const open = task({ start: '2026-10-26', due: '2026-11-30', est: 35, createdAt: at('2026-11-02'), statusEvents: started('2026-11-02') });
    const days = (id: string, credits: ReturnType<typeof computeCredits>['credits']) => [...credits.get(id)!.people.get('A')!.days.keys()];
    const a = computeCredits([open], ctx).credits;
    expect(days(open.id, a)).toEqual(['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-11-02', '2026-11-03']);

    // entered on 3 Nov and ticked done the same day, for work planned 26-30 Oct: every day is in October
    const done = task({ start: '2026-10-26', due: '2026-10-30', est: 5, done: '2026-11-03', createdAt: at('2026-11-03') });
    const b = computeCredits([done], ctx).credits;
    expect(days(done.id, b).every((d) => d >= '2026-10-26' && d <= '2026-10-30')).toBe(true);
    expect(days(done.id, b)).toHaveLength(5);
  });

  it('credits an hours-per-day task only for the time logged', () => {
    const t = task({
      start: '2026-10-05', due: '2026-10-16', est: 2, estimateUnit: 'hours',
      timeLogs: [{ userId: 'A', loggedAt: at('2026-10-05'), minutes: 120 }, { userId: 'A', loggedAt: at('2026-10-06'), minutes: 120 }, { userId: 'A', loggedAt: at('2026-10-07'), minutes: 120 }],
    });
    const c = computeCredits([t], ctx).credits.get(t.id)!;
    expect(c.evidence).toBe('hours');
    expect(c.load).toBeCloseTo(6 / 8, 5); // 6 hours of an 8 hour day
    expect(computeCredits([task({ start: '2026-10-05', due: '2026-10-16', est: 2, estimateUnit: 'hours' })], ctx).credits.values().next().value!.load).toBe(0);
  });

  it('splits a handed-over task by the days each person had it', () => {
    const t = task({
      start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: started('2026-10-05'),
      ownerEvents: [{ at: at('2026-10-08', '09:00:00'), to: 'B' }],
    });
    const c = computeCredits([t], ctx).credits.get(t.id)!;
    expect(c.people.get('A')!.total).toBe(3);
    expect(c.people.get('B')!.total).toBe(2);
    expect(c.load).toBe(5);
  });

  it('never credits more than the planned effort', () => {
    const t = task({ start: '2026-10-05', due: '2026-10-09', est: 5, statusEvents: started('2026-10-05') }); // still open on Nov 3
    expect(computeCredits([t], ctx).credits.get(t.id)!.load).toBe(5);
  });

  it('a subtask earns for its own days at the same rate as any task, and the main task gives up those days (an hour is never paid twice)', () => {
    const subs: PlanRef[] = [{ id: 's1', startDate: midnight('2026-11-02'), dueDate: midnight('2026-11-03'), createdAt: at('2026-11-02') }];
    const main = task({ title: 'main', start: '2026-10-12', due: '2026-11-30', est: 35, statusEvents: started('2026-10-28'), subtasks: subs });
    main.id = 'm';
    const parent = { id: 'm', title: 'main', startDate: main.startDate, dueDate: main.dueDate, createdAt: main.createdAt, estimateValue: 35, estimateUnit: 'days', subtasks: subs, timeLogs: [] };
    const s1 = task({ title: 's1', start: '2026-11-02', due: '2026-11-03', est: 2, done: '2026-11-03', statusEvents: started('2026-11-02'), parent });
    s1.id = 's1';
    const { credits } = computeCredits([main, s1], ctx);
    const sub = credits.get('s1')!;
    const mainCredit = credits.get('m')!;
    expect(sub.isSubtask).toBe(true);
    expect(sub.budget).toBeCloseTo(2, 5);
    expect(sub.load).toBeCloseTo(2, 5); // two days In Progress, two days credited
    expect(sub.rate).toBeCloseTo(mainCredit.rate, 5); // the same marks a day as the main task
    // the days the subtask was worked are the subtask's, not the main task's
    expect(mainCredit.people.get('A')!.days.get('2026-11-02') ?? 0).toBe(0);
    expect(mainCredit.people.get('A')!.days.get('2026-11-03') ?? 0).toBe(0);
    expect(mainCredit.budget).toBeCloseTo(33, 5);
    // the main task is still credited on days no subtask was worked
    expect(mainCredit.people.get('A')!.days.get('2026-10-29')).toBeCloseTo(1, 5);
  });

  it('while its subtasks are worked a main task still earns a small share (10%) of those hours; on days no subtask is worked it earns its full day', () => {
    const withShare = { ...ctx, subtaskSharePct: 10 };
    const subs: PlanRef[] = [{ id: 's1', startDate: midnight('2026-11-02'), dueDate: midnight('2026-11-02'), createdAt: at('2026-11-02') }];
    const main = task({ title: 'main', start: '2026-10-28', due: '2026-11-30', est: 20, statusEvents: started('2026-10-28'), subtasks: subs });
    main.id = 'm';
    const parent = { id: 'm', title: 'main', startDate: main.startDate, dueDate: main.dueDate, createdAt: main.createdAt, estimateValue: 20, estimateUnit: 'days', subtasks: subs, timeLogs: [] };
    const s1 = task({ title: 's1', start: '2026-11-02', due: '2026-11-02', est: 1, done: '2026-11-02', statusEvents: started('2026-11-02'), parent });
    s1.id = 's1';
    const m = computeCredits([main, s1], withShare).credits.get('m')!;
    // 2 Nov: the subtask took the whole day; the main task keeps a tenth of a day as its small share
    expect(m.people.get('A')!.days.get('2026-11-02') ?? 0).toBe(0);
    expect(m.subtaskShare.get('A|2026-11-02')).toBeCloseTo(0.1, 5);
    // 29 Oct: no subtask was worked, so the main task earns its full day and no share
    expect(m.people.get('A')!.days.get('2026-10-29')).toBeCloseTo(1, 5);
    expect(m.subtaskShare.has('A|2026-10-29')).toBe(false);
  });

  it('a subtask of 5 days earns exactly five thirds of one of 3 days: marks follow the hours, whatever the main task earns', () => {
    const later = { ...ctx, nowKey: '2026-11-20' };
    const subs: PlanRef[] = [
      { id: 'a', startDate: midnight('2026-11-02'), dueDate: midnight('2026-11-04'), createdAt: at('2026-11-02') },
      { id: 'b', startDate: midnight('2026-11-09'), dueDate: midnight('2026-11-13'), createdAt: at('2026-11-09') },
    ];
    const main = task({ title: 'main', start: '2026-11-02', due: '2026-11-30', est: 20, statusEvents: [], subtasks: subs });
    main.id = 'm';
    const parent = { id: 'm', title: 'main', startDate: main.startDate, dueDate: main.dueDate, createdAt: main.createdAt, estimateValue: 20, estimateUnit: 'days', subtasks: subs, timeLogs: [] };
    const a = task({ title: 'a', start: '2026-11-02', due: '2026-11-04', est: 3, done: '2026-11-04', statusEvents: started('2026-11-02'), parent });
    a.id = 'a';
    const b = task({ title: 'b', start: '2026-11-09', due: '2026-11-13', est: 5, done: '2026-11-13', statusEvents: started('2026-11-09'), parent });
    b.id = 'b';
    const { credits } = computeCredits([main, a, b], later);
    expect(credits.get('a')!.rate).toBeCloseTo(credits.get('b')!.rate, 5); // a day is worth the same in both
    expect(credits.get('a')!.load).toBeCloseTo(3, 5);
    expect(credits.get('b')!.load).toBeCloseTo(5, 5);
    expect(credits.get('b')!.load * credits.get('b')!.rate).toBeCloseTo((credits.get('a')!.load * credits.get('a')!.rate * 5) / 3, 5);
  });

  it('a task created for past dates and moved to In Progress gets every past day in full, then the days really worked', () => {
    // planned from Wed 28 Oct, created Mon 2 Nov at 10:00 and started at once: 28, 29, 30 Oct are 8 hours each, then 2 and 3 Nov
    const t = task({ start: '2026-10-28', due: '2026-11-30', est: 10, createdAt: at('2026-11-02', '10:00:00'), statusEvents: [{ at: at('2026-11-02', '10:00:00'), toActive: true }] });
    const c = computeCredits([t], ctx).credits.get(t.id)!;
    const days = c.people.get('A')!.days;
    expect([...days.keys()].sort().slice(0, 3)).toEqual(['2026-10-28', '2026-10-29', '2026-10-30']);
    for (const k of ['2026-10-28', '2026-10-29', '2026-10-30']) expect(days.get(k)).toBeCloseTo(1, 5);
    expect([...days.keys()].some((k) => k === '2026-11-02')).toBe(true);
  });

  it('credits work entered afterwards (a subtask added this month for last month) to the days it covers, not the day it was typed in', () => {
    const entered = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-11-03', createdAt: at('2026-11-03', '09:00:00'), statusEvents: [{ at: at('2026-11-03', '09:00:00'), toActive: true }] });
    const c = computeCredits([entered], ctx).credits.get(entered.id)!;
    const days = [...c.people.get('A')!.days.keys()].sort();
    expect(c.load).toBe(5);
    expect(days[0]).toBe('2026-10-05');
    expect(days[days.length - 1]).toBe('2026-10-09'); // all of it in October
    // the same task created on time and only started in November is credited for the days it was really worked
    const onTime = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-11-03', statusEvents: [{ at: at('2026-11-03', '09:00:00'), toActive: true }] });
    const d = computeCredits([onTime], ctx).credits.get(onTime.id)!;
    // only started after its end date: no day is inside start to end, so no day earns marks
    expect(d.people.get('A')).toBeUndefined();
  });

  it('splits a task forgotten and entered later across the right months, and never calls it late', () => {
    // planned Mon 26 Oct to Tue 3 Nov, entered and marked done on Wed 4 Nov: five days in October, two in November
    const forgotten = task({ start: '2026-10-26', due: '2026-11-03', est: 7, done: '2026-11-04', createdAt: at('2026-11-04', '09:00:00') });
    expect(isRecordedAfterwards(forgotten, dayKey)).toBe(true);
    const c = computeCredits([forgotten], ctx).credits.get(forgotten.id)!;
    const days = [...c.people.get('A')!.days.keys()].sort();
    expect(days).toEqual(['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-11-02', '2026-11-03']);
  });

  it('does not treat a task created while its dates were still running as forgotten: days after its end date earn nothing', () => {
    // created Wed 28 Oct for work planned 26-30 Oct, finished Wed 4 Nov
    const running = task({ start: '2026-10-26', due: '2026-10-30', est: 8, done: '2026-11-04', createdAt: at('2026-10-28', '09:00:00'), statusEvents: [{ at: at('2026-10-28', '09:00:00'), toActive: true }] });
    expect(isRecordedAfterwards(running, dayKey)).toBe(false);
    const days = [...computeCredits([running], ctx).credits.get(running.id)!.people.get('A')!.days.keys()].sort();
    expect(days[days.length - 1]).toBe('2026-10-30'); // nothing after the end date
    expect(days).toContain('2026-10-27'); // and the day before it was entered counts as planned
    // the same dates entered on 2 Nov (after the end date) and approved on 4 Nov are counted only on 26-30 Oct
    const forgotten = task({ start: '2026-10-26', due: '2026-10-30', est: 5, done: '2026-11-04', createdAt: at('2026-11-02', '09:00:00') });
    expect(isRecordedAfterwards(forgotten, dayKey)).toBe(true);
    expect([...computeCredits([forgotten], ctx).credits.get(forgotten.id)!.people.get('A')!.days.keys()].every((d) => d >= '2026-10-26' && d <= '2026-10-30')).toBe(true);
  });

  it('credits collaborators only for the days of their own turn, not while they wait or after their part is finished', () => {
    const t = task({
      start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: started('2026-10-05'), collaboratorIds: ['A', 'B'],
      turns: [{ userId: 'A', from: at('2026-10-05'), to: at('2026-10-07') }, { userId: 'B', from: at('2026-10-07', '15:00:00'), to: at('2026-10-09') }],
    });
    const c = computeCredits([t], ctx).credits.get(t.id)!;
    expect([...c.people.get('A')!.days.keys()].sort()).toEqual(['2026-10-05', '2026-10-06', '2026-10-07']);
    // the two share one pool of 5 days, taken in the order they were worked: A keeps all 3 of theirs, B gets what is left (the 6th day is not paid)
    expect([...c.people.get('B')!.days.keys()].sort()).toEqual(['2026-10-07', '2026-10-08']);
    expect(c.load).toBeCloseTo(5, 5);
    // an invited person who has not had their turn yet earns nothing
    const waiting = task({ start: '2026-10-05', due: '2026-10-09', est: 5, statusEvents: started('2026-10-05'), collaboratorIds: ['A', 'B'], turns: [{ userId: 'A', from: at('2026-10-05'), to: null }, { userId: 'B', from: null, to: null }] });
    expect(computeCredits([waiting], ctx).credits.get(waiting.id)!.people.has('B')).toBe(false);
  });

  it('takes a shared task from one pool of days: the first person keeps what they worked, the next gets what is left, and an extension helps only them', () => {
    const turnsAB = [{ userId: 'A', from: at('2026-10-05'), to: at('2026-10-07', '17:00:00') }, { userId: 'B', from: at('2026-10-08'), to: null }];
    const open = (est: number) => task({ start: '2026-10-05', due: '2026-10-12', est, statusEvents: started('2026-10-05'), collaboratorIds: ['A', 'B'], turns: turnsAB });
    const far = { ...ctx, nowKey: '2026-10-20' };
    // a 4-day task: A worked 3 days, so B has 1 day left
    const four = computeCredits([open(4)], far).credits.get(`t${seq}`)!;
    expect(four.people.get('A')!.total).toBeCloseTo(3, 5);
    expect(four.people.get('B')!.total).toBeCloseTo(1, 5);
    // B asks for more time (the task grows to 6 days): B now gets 3, and A still has exactly the 3 days they worked
    const six = computeCredits([open(6)], far).credits.get(`t${seq}`)!;
    expect(six.people.get('A')!.total).toBeCloseTo(3, 5);
    expect(six.people.get('B')!.total).toBeCloseTo(3, 5);
    // finished early, nothing extra is paid for the days not needed
    const early = computeCredits([task({ start: '2026-10-05', due: '2026-10-12', est: 8, done: '2026-10-09', statusEvents: started('2026-10-05'), collaboratorIds: ['A', 'B'], turns: [{ userId: 'A', from: at('2026-10-05'), to: at('2026-10-07', '17:00:00') }, { userId: 'B', from: at('2026-10-08'), to: at('2026-10-09', '17:00:00') }] })], far).credits.get(`t${seq}`)!;
    expect(early.early).toBe(0);
  });

  it('measures each part the way it was measured while that person had the task', () => {
    // A's part was in hours per day (time logged), B's is in days: A earns from the clock, B from the days they were In Progress
    const t = task({
      start: '2026-10-05', due: '2026-10-12', est: 8, estimateUnit: 'hours', statusEvents: started('2026-10-05'), collaboratorIds: ['A', 'B'],
      turns: [{ userId: 'A', from: at('2026-10-05'), to: at('2026-10-06', '17:00:00'), unit: 'hours' }, { userId: 'B', from: at('2026-10-07'), to: null, unit: 'days' }],
      timeLogs: [{ userId: 'A', loggedAt: at('2026-10-05', '10:00:00'), minutes: 180 }],
    });
    const c = computeCredits([t], { ...ctx, nowKey: '2026-10-09' }).credits.get(t.id)!;
    expect(c.people.get('A')!.total).toBeCloseTo(0.375, 5); // 3 hours of an 8-hour day
    expect(c.people.get('B')!.total).toBeGreaterThanOrEqual(3); // the days Oct 7, 8, 9
  });

  it('gives a waiting collaborator nothing and does not let them take a share away from the person who is working', () => {
    // B is invited and accepted but has not had their turn: A does all the work and keeps the whole value
    const t = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: started('2026-10-05'), collaboratorIds: ['A', 'B'], turns: [{ userId: 'A', from: at('2026-10-05'), to: null }, { userId: 'B', from: null, to: null }] });
    const c = computeCredits([t], ctx).credits.get(t.id)!;
    expect(c.people.has('B')).toBe(false);
    expect(c.people.get('A')!.total).toBe(5); // not capped at half because B was waiting
    expect(workingCollaborators(t)).toEqual(['A']);
    expect(isOnTurn(t, 'A')).toBe(true);
    expect(isOnTurn(t, 'B')).toBe(false); // waiting: not on the task yet
    // once B's turn has started, B is on it and the value is shared
    const later = { ...t, turns: [{ userId: 'A', from: at('2026-10-05'), to: at('2026-10-07') }, { userId: 'B', from: at('2026-10-07', '15:00:00'), to: null }] };
    expect(workingCollaborators(later)).toEqual(['A', 'B']);
    expect(isOnTurn(later, 'A')).toBe(false); // A's part is finished
    expect(isOnTurn(later, 'B')).toBe(true);
  });

  it('does not change what a task is worth by its priority: a priority is only a label', () => {
    const plain = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: started('2026-10-05') });
    const labelled = { ...plain, id: 'other', priorityLabel: 'Critical' } as CreditTask & { priorityLabel: string };
    const { credits } = computeCredits([plain, labelled], ctx);
    expect(credits.get('other')!.rate).toBe(credits.get(plain.id)!.rate);
    expect(credits.get(plain.id)!.rate).toBeCloseTo(5, 5);
  });
});

describe('computeCredits invariants (randomised)', () => {
  // small seeded generator so a failure can be reproduced
  let state = 12345;
  const rnd = () => ((state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const day = (offset: number) => new Date(Date.UTC(2026, 8, 1 + offset)).toISOString().slice(0, 10);

  it('never credits more than a task is worth, and never produces NaN', () => {
    for (let run = 0; run < 300; run++) {
      const tasks: CreditTask[] = [];
      const n = 1 + Math.floor(rnd() * 8);
      for (let i = 0; i < n; i++) {
        const s = Math.floor(rnd() * 40);
        const len = Math.floor(rnd() * 25) - 3; // sometimes the due date is before the start
        const unit = pick(['days', 'hours', null] as const);
        const done = rnd() < 0.5;
        const doneOffset = s + Math.max(0, Math.floor(rnd() * 30) - 5);
        const t = task({
          start: day(s),
          due: day(s + len),
          est: pick([0, 0.25, 1, 5, 20]),
          estimateUnit: unit as string,
          done: done ? day(Math.min(doneOffset, 60)) : undefined,
          category: done ? 'done' : pick(['todo', 'in_progress'] as const),
          assigneeId: pick(['A', 'B', null as unknown as string]),
          collaboratorIds: rnd() < 0.15 ? ['A', 'B'] : [],
          dueDate: rnd() < 0.1 ? null : midnight(day(s + len)),
          startDate: rnd() < 0.1 ? null : midnight(day(s)),
          statusEvents: rnd() < 0.6 ? [{ at: at(day(s + Math.floor(rnd() * 3))), toActive: true }, ...(rnd() < 0.5 ? [{ at: at(day(s + 4 + Math.floor(rnd() * 6))), toActive: false }] : [])] : [],
          ownerEvents: rnd() < 0.2 ? [{ at: at(day(s + 2)), to: pick(['A', 'B', null as unknown as string]) }] : [],
          timeLogs: Array.from({ length: Math.floor(rnd() * 6) }, () => ({ userId: pick(['A', 'B', 'Z']), loggedAt: at(day(s + Math.floor(rnd() * 20))), minutes: Math.floor(rnd() * 600) })),
        });
        tasks.push(t);
      }
      const { credits } = computeCredits(tasks, { ...ctx, nowKey: day(70) });
      const perPersonDay = new Map<string, number>();
      for (const c of credits.values()) {
        expect(Number.isFinite(c.budget) && Number.isFinite(c.rate) && Number.isFinite(c.load) && Number.isFinite(c.early)).toBe(true);
        expect(c.load).toBeLessThanOrEqual(c.budget + 1e-6);
        expect(c.early).toBeGreaterThanOrEqual(0);
        expect(c.budget >= 0 && c.rate >= 0).toBe(true);
        let sum = 0;
        for (const [p, pc] of c.people) {
          sum += pc.total;
          for (const [d, v] of pc.days) {
            expect(v).toBeGreaterThan(0);
            perPersonDay.set(`${p}|${d}`, (perPersonDay.get(`${p}|${d}`) ?? 0) + v);
          }
        }
        expect(sum).toBeCloseTo(c.load, 6);
        const earlySum = [...c.earlyDays.values()].reduce((a, b) => a + b, 0);
        expect(earlySum).toBeCloseTo(c.early, 6);
      }
    }
  });
});

describe('a small hours task finished the same day', () => {
  // the same context the scorecard uses: any real work at all earns the whole of a finished task
  const real: CreditContext = { ...ctx, minEvidenceDays: 0.01 };
  const small = (logged: number) =>
    task({ start: '2026-10-06', due: '2026-10-06', est: 1, estimateUnit: 'hours', done: '2026-10-06', statusEvents: started('2026-10-06'), timeLogs: logged > 0 ? [{ minutes: logged, loggedAt: at('2026-10-06', '21:00:00'), userId: 'A' }] : [] } as never);

  it('earns its full value even though the hour worked is less than a quarter of a day', () => {
    const t = small(60);
    const r = computeCredits([t], real).credits.get(t.id)!;
    expect(r.load).toBeCloseTo(1 / 8, 3);
    expect(r.early).toBe(0); // the unworked part of the quarter day is not paid
  });

  it('is paid by the hours worked even when they were logged in the evening', () => {
    const t = small(60);
    expect(computeCredits([t], real).credits.get(t.id)!.load).toBeGreaterThan(0);
  });

  it('is worth exactly its planned hours, not a rounded figure', () => {
    const four = task({ start: '2026-10-06', due: '2026-10-06', est: 4, estimateUnit: 'hours', done: '2026-10-06', statusEvents: started('2026-10-06'), timeLogs: [{ minutes: 240, loggedAt: at('2026-10-06'), userId: 'A' }] } as never);
    expect(computeCredits([four], real).credits.get(four.id)!.budget).toBeCloseTo(4 / 8, 2);
  });
});

describe('the rules agreed on 7 Nov 2026', () => {
  it('pays each person on a group task 75% of what a single owner would earn', () => {
    const single = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: started('2026-10-05') });
    const group = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: started('2026-10-05'), groupShare: 0.75 });
    const { credits } = computeCredits([single, group], ctx);
    expect(credits.get(group.id)!.rate).toBeCloseTo(credits.get(single.id)!.rate * 0.75, 5);
    expect(credits.get(group.id)!.rate * credits.get(group.id)!.budget).toBeCloseTo(5 * 5 * 0.75, 5);
  });

  it('credits time worked past an hours estimate only a tenth more, however long it was worked', () => {
    const logs = [{ minutes: 8 * 60 * 6, loggedAt: at('2026-10-05'), userId: 'A' }]; // six days of work on a one-day estimate
    const t = task({ start: '2026-10-05', due: '2026-10-05', est: 8, done: '2026-10-05', estimateUnit: 'hours', timeLogs: logs, statusEvents: started('2026-10-05') });
    expect(computeCredits([t], ctx).credits.get(t.id)!.budget).toBeCloseTo(1.1, 5);
  });

  it('does not pay the days a task did not need when it was finished early', () => {
    const t = task({ start: '2026-10-05', due: '2026-10-16', est: 10, done: '2026-10-09', statusEvents: started('2026-10-05') });
    const c = computeCredits([t], ctx).credits.get(t.id)!;
    expect(c.early).toBe(0);
    expect(c.load).toBeLessThan(c.budget);
  });

  it('keeps the marks for the days worked on a cancelled task', () => {
    const t = task({ start: '2026-10-05', due: '2026-10-09', est: 5, category: 'cancelled', activeNow: false, statusEvents: [{ at: at('2026-10-05'), toActive: true }, { at: at('2026-10-07', '17:00:00'), toActive: false }] });
    expect(computeCredits([t], ctx).credits.get(t.id)!.load).toBe(3);
  });
});

describe('leave, hold and work outside working hours', () => {
  it('pays nothing for the days a task was on hold, not even by finishing early: 5 days of 25 marks, 3 worked and 2 held, pays 15', () => {
    const worked = [{ at: at('2026-10-05'), toActive: true }, { at: at('2026-10-07', '18:00:00'), toActive: false }];
    const held = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: worked, heldDays: 2 });
    const free = task({ start: '2026-10-05', due: '2026-10-09', est: 5, done: '2026-10-09', statusEvents: worked, heldDays: 0, assigneeId: 'B', initialOwner: 'B' });
    const r = computeCredits([held, free], ctx).credits;
    const h = r.get(held.id)!;
    expect(h.load).toBeCloseTo(3, 5);
    expect(h.load * h.rate).toBeCloseTo(15, 5);
    const f = r.get(free.id)!;
    expect(f.load * f.rate).toBeCloseTo(15, 5); // the same three days worked: the days that were not needed are not paid either
  });

  it('never counts a weekend or a holiday as a working day, even when the person worked on it', () => {
    const base = { start: '2026-10-05', due: '2026-10-14', est: 8, statusEvents: started('2026-10-05'), done: '2026-10-12' };
    const plain = task({ ...base });
    const withWork = task({ ...base, offHoursDays: new Set(['A|2026-10-10']) });
    const r = computeCredits([plain, withWork], ctx).credits;
    expect(r.get(withWork.id)!.load).toBeCloseTo(r.get(plain.id)!.load, 5);
    expect(r.get(withWork.id)!.people.get('A')!.days.has('2026-10-10')).toBe(false);
    // a holiday on a weekday is skipped too
    const holiday = { ...ctx, holidaysOf: () => new Set(['2026-10-07']) };
    const h = computeCredits([task({ ...base })], holiday).credits;
    const only = [...h.values()][0];
    expect(only.people.get('A')!.days.has('2026-10-07')).toBe(false);
    // hours logged on a Saturday earn no day marks
    const hrs = task({ start: '2026-10-05', due: '2026-10-14', est: 2, estimateUnit: 'hours', done: '2026-10-12', timeLogs: [{ minutes: 120, loggedAt: at('2026-10-10'), userId: 'A' }, { minutes: 120, loggedAt: at('2026-10-06'), userId: 'A' }], statusEvents: started('2026-10-05') });
    const hc = computeCredits([hrs], ctx).credits.get(hrs.id)!;
    expect(hc.people.get('A')!.days.has('2026-10-10')).toBe(false);
    expect(hc.people.get('A')!.days.has('2026-10-06')).toBe(true);
  });
});

describe('half days: a half counts when the task was In Progress at the middle of it', () => {
  const half: CreditContext = { ...ctx, minEvidenceDays: 0.01, halfMarks: (k) => halfMarks(k), halfEdges: (k) => halfEdges(k) };
  const run = (events: { at: Date; toActive: boolean }[], over: Partial<CreditTask> = {}) => {
    const t = task({ start: '2026-10-05', due: '2026-10-16', est: 10, category: 'in_progress', activeNow: false, statusEvents: events, ...over });
    return computeCredits([t], { ...half, nowKey: '2026-10-30' }).credits.get(t.id)!;
  };
  const dayOf = (c: { people: Map<string, { days: Map<string, number> }> }, k: string) => c.people.get('A')?.days.get(k) ?? 0;

  it('a full day worked and put on hold in the evening earns the whole day, and nothing after it', () => {
    const c = run([{ at: at('2026-10-05', '09:40:00'), toActive: true }, { at: at('2026-10-05', '19:00:00'), toActive: false }]);
    expect(dayOf(c, '2026-10-05')).toBe(1);
    expect(c.load).toBe(1);
  });

  it('put on hold at 9:35 the next morning earns nothing for that day (before, it earned a whole day)', () => {
    const c = run([{ at: at('2026-10-05', '09:40:00'), toActive: true }, { at: at('2026-10-06', '09:35:00'), toActive: false }]);
    expect(dayOf(c, '2026-10-05')).toBe(1);
    expect(dayOf(c, '2026-10-06')).toBe(0);
  });

  it('put on hold after the morning half earns the morning half only', () => {
    const c = run([{ at: at('2026-10-05', '09:40:00'), toActive: true }, { at: at('2026-10-06', '15:00:00'), toActive: false }]);
    expect(dayOf(c, '2026-10-06')).toBe(0.5);
  });

  it('resumed in the afternoon earns the afternoon half only', () => {
    const c = run([{ at: at('2026-10-05', '09:40:00'), toActive: true }, { at: at('2026-10-05', '12:00:00'), toActive: false }, { at: at('2026-10-06', '15:00:00'), toActive: true }, { at: at('2026-10-06', '19:00:00'), toActive: false }]);
    expect(dayOf(c, '2026-10-05')).toBe(0.5); // started in the morning, stopped just after the middle of the morning half: only the morning counts
    expect(dayOf(c, '2026-10-06')).toBe(0.5);
  });

  it('the half in which a task is finished always counts', () => {
    const c = run([{ at: at('2026-10-05', '09:40:00'), toActive: true }, { at: at('2026-10-06', '10:00:00'), toActive: false }], { category: 'done', completedAt: at('2026-10-06', '10:00:00') });
    expect(dayOf(c, '2026-10-06')).toBe(0.5);
  });

  it('a day on hold is not also paid as worked: held halves and worked halves never overlap', () => {
    const events = [{ at: at('2026-10-05', '09:40:00'), toActive: true }, { at: at('2026-10-06', '09:35:00'), toActive: false }];
    const held = holdHalvesInIntervals([[at('2026-10-06', '09:35:00'), at('2026-10-07', '10:00:00')]], new Set(), (k) => halfMarks(k));
    const c = run(events);
    expect(dayOf(c, '2026-10-06')).toBe(0); // Tuesday is not paid as worked...
    expect(held).toBe(2); // ...it is a whole day on hold (Wednesday, resumed at 10:00 before the middle of the morning half, is not)
  });
});

describe('work started and finished entirely outside working time', () => {
  it('counts a Saturday as worked when the whole task was done on it, but not for ordinary tasks', () => {
    const base = { start: '2026-10-09', due: '2026-10-12', est: 1, statusEvents: started('2026-10-10'), done: '2026-10-10' };
    const plain = task({ ...base });
    const whole = task({ ...base, offOnlyDays: new Set(['A|2026-10-10']) });
    const r = computeCredits([plain, whole], ctx).credits;
    expect(r.get(plain.id)!.people.get('A')?.days.has('2026-10-10') ?? false).toBe(false);
    expect(r.get(whole.id)!.people.get('A')!.days.has('2026-10-10')).toBe(true);
  });
});
