import { ScorecardsService } from './scorecards.service';

/** What a person really gets for work at night and at the weekend (marks and hours used), through the whole scorecard. October 2026: the 9th is a Friday, the 10th a Saturday. */
const at = (day: string, time = '10:00') => new Date(`${day}T${time}:00+05:30`);
const D = (s: string) => new Date(`${s}T00:00:00Z`);

type T = { half?: boolean; until?: string; id?: string; day: string; from: string; to?: string; unit?: 'days' | 'hours'; created?: string; logs?: { minutes: number; time: string }[]; parent?: string };

function service(tasks: T[], overtime: unknown[] = []) {
  const history: unknown[] = [];
  const rows = tasks.map((t, i) => {
    const id = t.id ?? `t${i}`;
    history.push({ taskId: id, action: 'status_changed', createdAt: at(t.day, t.from), metadata: { from: 'new', to: 'go' } });
    if (t.to) history.push({ taskId: id, action: 'status_changed', createdAt: at(t.day, t.to), metadata: { from: 'go', to: 'done' } });
    return {
      id, title: id, assigneeId: 'A', dayPortion: t.half ? 'morning' : null, dueDate: D(t.until ?? t.day), startDate: D(t.day), createdAt: at(t.day, t.created ?? t.from),
      completedAt: t.to ? at(t.day, t.to) : null, estimateValue: t.unit === 'hours' ? 8 : 1, estimateUnit: t.unit ?? 'days', priority: null,
      status: { category: t.to ? 'done' : 'in_progress', requiresHoldReason: false, isReviewStatus: false },
      timeLogs: (t.logs ?? []).map((l) => ({ minutes: l.minutes, loggedAt: at(t.day, l.time), userId: 'A' })),
      collaborators: [], subtasks: tasks.filter((x) => x.parent === id).map((x) => ({ id: x.id, startDate: D(x.day), dueDate: D(x.day), createdAt: at(x.day, x.from) })),
      parentTask: t.parent ? { id: t.parent, title: t.parent, workMode: null, estimateValue: 1, estimateUnit: 'days', startDate: D(t.day), dueDate: D(t.day), assigneeId: 'A', createdAt: at(t.day, '09:30'), timeLogs: [], priority: null, assignedByHigher: false, subtasks: [{ id }] } : null,
    };
  });
  // like the database, only the fields asked for come back
  const pick = (args: { select?: Record<string, unknown> }) => rows.map((r) => (args.select ? Object.fromEntries(Object.entries(r).filter(([k]) => k in args.select!)) : r));
  const prisma = {
    scorecardConfig: { findFirst: async () => null },
    department: { findUnique: async () => ({ name: 'GCP-Tech' }) },
    user: { findMany: async () => [{ id: 'A', fullName: 'A', workCountry: 'IN', workState: 'KA' }] },
    task: { findMany: async (args: { select?: Record<string, unknown> }) => pick(args) },
    customerCall: { findMany: async () => [] },
    workflowStatus: { findMany: async () => [{ id: 'new', category: 'todo' }, { id: 'go', category: 'in_progress' }, { id: 'done', category: 'done' }] },
    activityLogEntry: { findMany: async () => history },
    overtimeRequest: { findMany: async () => overtime },
    callOvertimeRequest: { findMany: async () => [] },
    subtaskChangeRequest: { findMany: async () => [] },
    requestReminder: { findMany: async () => [] },
    userLeave: { findMany: async () => [] },
  };
  return new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
}

async function run(tasks: T[], overtime: unknown[] = []) {
  const s = service(tasks, overtime);
  const card = (await s.computeDepartmentScorecards('d', at('2026-10-01', '00:00'), at('2026-10-31', '23:59'))).get('A')!;
  const used = (await s.workedHours('d'));
  const hours = [...used.values()].reduce((a, people) => a + [...(people.get('A')?.values() ?? [])].reduce((x, h) => x + h, 0), 0);
  return { marks: card.marks!.tasks, bonus: card.marks!.bonus_marks, hours };
}

const FRI = '2026-10-09';
const SAT = '2026-10-10';
const claim = (taskId: string, day: string, minutes: number, status = 'approved') => ({ taskId, userId: 'A', day, endDay: null, minutes, status });
const fullDay: T = { id: 'day', day: FRI, from: '09:30', to: '18:30' };
// one hour is 0.625 marks, with the bonus 0.6875
const HOUR = 0.625;

describe('overtime at night and at the weekend, in marks', () => {
  it('a full working day is 5 marks and no bonus', async () => {
    expect(await run([fullDay])).toEqual({ marks: 5, bonus: 0, hours: 8 });
  });

  it.each([['a task', undefined], ['a subtask of that day task', 'day']])('%s done in an hour at night earns that hour and the bonus, on top of the day', async (_, parent) => {
    const night: T = { id: 'night', day: FRI, from: '21:00', to: '22:00', parent };
    const got = await run([fullDay, night]);
    expect(got.marks).toBeCloseTo(5 + HOUR * 1.1, 1);
    expect(got.bonus).toBeCloseTo(HOUR * 0.1, 1);
    expect(got.hours).toBe(9);
  });

  it('a night piece that also has an approved claim is paid once', async () => {
    const got = await run([{ id: 'night', day: FRI, from: '21:00', to: '22:00' }], [claim('night', FRI, 60)]);
    expect(got.marks).toBeCloseTo(HOUR * 1.1, 1);
    expect(got.hours).toBe(1);
  });

  it('an approved evening claim is paid with the bonus; a pending one is not paid', async () => {
    expect((await run([fullDay], [claim('day', FRI, 120)])).marks).toBeCloseTo(5 + 2 * HOUR * 1.1, 1);
    expect((await run([fullDay], [claim('day', FRI, 120, 'pending')])).marks).toBe(5);
  });

  it('evening claims stop at 4 hours a day', async () => {
    expect((await run([fullDay], [claim('day', FRI, 600)])).marks).toBeCloseTo(5 + 4 * HOUR * 1.1, 1);
  });

  it('a weekend day task finished at 11:10 counts from 9:30: 2 hours', async () => {
    const got = await run([{ day: SAT, from: '10:45', to: '11:10' }]);
    expect(got.hours).toBe(2);
    expect(got.marks).toBeCloseTo(2 * HOUR * 1.1, 1);
  });

  it('a weekend day task finished in the evening is a whole day, once, even with an approved claim', async () => {
    const got = await run([{ id: 'we', day: SAT, from: '10:00', to: '19:00' }], [claim('we', SAT, 480)]);
    expect(got.hours).toBe(8);
    expect(got.marks).toBeCloseTo(5 * 1.1, 1);
  });

  it('clocked time of an hours task on a weekend is paid with no request', async () => {
    const got = await run([{ day: SAT, from: '10:00', to: '13:00', unit: 'hours', logs: [{ minutes: 180, time: '13:00' }] }]);
    expect(got.marks).toBeCloseTo(3 * HOUR * 1.1, 1);
  });

  it('a half day task on a weekend stops at 4 hours', async () => {
    const got = await run([{ day: SAT, from: '10:00', to: '18:30', half: true }]);
    expect(got.hours).toBe(4);
    expect(got.marks).toBeCloseTo(4 * HOUR * 1.1, 1);
  });

  it('a half day task on a working day is 4 hours and half a day of marks', async () => {
    const got = await run([{ day: FRI, from: '09:30', to: '18:30', half: true }]);
    expect(got).toEqual({ marks: 2.5, bonus: 0, hours: 4 });
  });

  it('a task that was a half day and later got more days is not cut to 4 hours', async () => {
    const got = await run([{ day: FRI, from: '09:30', to: '18:30', half: true, until: '2026-10-12' }]);
    expect(got.hours).toBe(8);
  });

  it.each([['clock and claim for the same Saturday are shown once', 180], ['a claim with nothing on the clock is shown', 0]])('hours task: %s', async (_, clock) => {
    const s = service([{ id: 'h', day: SAT, from: '10:00', unit: 'hours', logs: clock ? [{ minutes: clock, time: '13:00' }] : [] }], [claim('h', SAT, 180)]);
    const card = (await s.computeDepartmentScorecards('d', at('2026-10-01', '00:00'), at('2026-10-31', '23:59'))).get('A')!;
    const added = [...(s.autoHoursOf(await s.workedHours('d')).get('h')?.get('A')?.values() ?? [])].reduce((x, m) => x + m, 0);
    // the task page is the clock plus what was added; the scorecard says the same
    expect((clock + added) / 60).toBe(3);
    expect(card.marks!.task_items!.find((i) => i.task_id === 'h')!.hours_total).toBe(3);
  });

  it('a weekend day task created after 5 PM counts from when it was created', async () => {
    const got = await run([{ day: SAT, from: '18:00', to: '20:00' }]);
    expect(got.hours).toBe(2);
    expect(got.marks).toBeCloseTo(2 * HOUR * 1.1, 1);
  });

  it('two tasks on one weekend day share 8 hours and neither gets more than it worked', async () => {
    const got = await run([{ id: 'a', day: SAT, from: '09:30', to: '10:15' }, { id: 'b', day: SAT, from: '09:30', to: '18:30' }]);
    expect(got.hours).toBe(8);
    expect(got.marks).toBeCloseTo(5 * 1.1, 1);
  });

  it('a whole weekend day clocked on an hours task is paid in full, not stopped at 4 hours', async () => {
    const got = await run([{ day: '2026-10-09', from: '10:00', unit: 'hours', logs: [] }, { id: 'h', day: SAT, from: '09:30', unit: 'hours', logs: [{ minutes: 480, time: '18:30' }] }]);
    expect(got.marks).toBeCloseTo(5 * 1.1, 1);
  });

  it('overtime comes on top of the 20 marks a day', async () => {
    const six = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ ...fullDay, id: `d${n}` }));
    const got = await run(six, [claim('d1', FRI, 240)]);
    expect(got.marks).toBeCloseTo(20 + 4 * HOUR * 1.1, 0);
  });
});
