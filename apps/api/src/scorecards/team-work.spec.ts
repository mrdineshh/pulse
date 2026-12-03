import { ScorecardsService } from './scorecards.service';

/** Group projects and collaborators with their own days (owner, 1 Dec 2026). A day of a days task is worth 5 marks here; finishing adds 1. */
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const at = (s: string, time = '04:00') => new Date(`${s}T${time}:00Z`); // 04:00Z is 9:30 AM in India, 13:00Z is 6:30 PM

const STATUSES = [
  { id: 'todo', category: 'todo', requiresHoldReason: false, isReviewStatus: false },
  { id: 'prog', category: 'in_progress', requiresHoldReason: false, isReviewStatus: false },
  { id: 'done', category: 'done', requiresHoldReason: false, isReviewStatus: false },
];

const person = (userId: string, o: Record<string, unknown> = {}) => ({
  userId, status: 'accepted', joinedOn: D('2026-11-09'), leftOn: null, pastSpans: null, createdAt: at('2026-11-09'), startedAt: at('2026-11-09'), finishedAt: null, estimateUnit: null, plannedStart: null, plannedEnd: null, partEstimate: null, ...o,
});

/** A task planned for the five working days 9 to 13 November. */
const task = (o: Record<string, unknown> = {}) => ({
  id: 't', title: 'Recruiter agent', assigneeId: 'A', createdById: 'A', workMode: null as string | null, startDate: D('2026-11-09'), dueDate: D('2026-11-13'), createdAt: at('2026-11-09'),
  completedAt: at('2026-11-13', '13:00') as Date | null, estimateValue: 5, estimateUnit: 'days', priority: { key: 'medium', label: 'Medium' }, heldDays: 0, graceDays: 1,
  status: STATUSES[2], timeLogs: [] as unknown[], collaborators: [] as unknown[], subtasks: [], parentTask: null, dateNotes: [], ...o,
});

const history = (to: string | null = '2026-11-13') => [
  { taskId: 't', action: 'status_changed', createdAt: at('2026-11-09'), metadata: { from: 'todo', to: 'prog' } },
  ...(to ? [{ taskId: 't', action: 'status_changed', createdAt: at(to, '13:00'), metadata: { from: 'prog', to: 'done' } }] : []),
];

async function score(row: ReturnType<typeof task>, events: unknown[], leave: { userId: string; fromDate: Date; toDate: Date }[] = []) {
  const prisma = {
    scorecardConfig: { findFirst: async () => null },
    department: { findUnique: async () => ({ name: 'Projects' }) },
    user: { findMany: async () => ['A', 'B'].map((id) => ({ id, fullName: id, workCountry: 'IN', workState: 'KA' })) },
    task: { findMany: async () => [row] },
    customerCall: { findMany: async () => [] },
    workflowStatus: { findMany: async () => STATUSES },
    activityLogEntry: { findMany: async () => events },
    overtimeRequest: { findMany: async () => [] },
    callOvertimeRequest: { findMany: async () => [] },
    subtaskChangeRequest: { findMany: async () => [] },
    userLeave: { findMany: async () => leave },
  };
  const svc = new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
  const cards = await svc.computeDepartmentScorecards('d', new Date('2026-11-01T00:00:00+05:30'), new Date('2026-11-30T23:59:59+05:30'));
  const of = (id: string) => {
    const items = cards.get(id)!.marks!.task_items!;
    return {
      marks: Math.round(items.reduce((a, i) => a + i.marks, 0) * 10) / 10,
      late: items.filter((i) => i.status === 'overdue').reduce((a, i) => a + i.marks, 0),
      statuses: items.map((i) => i.status),
      why: items.flatMap((i) => i.why ?? []).join(' | '),
    };
  };
  return { A: of('A'), B: of('B') };
}

beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-11-30T12:00:00Z')));
afterEach(() => jest.useRealTimers());

describe('a group project', () => {
  const project = (b: Record<string, unknown> = {}, o: Record<string, unknown> = {}) => task({ workMode: 'group', collaborators: [person('A'), person('B', b)], ...o });

  it('gives one person alone the whole of a task', async () => {
    expect((await score(task(), history())).A.marks).toBe(26);
  });

  it('gives each of two people three quarters of it', async () => {
    const got = await score(project(), history());
    expect(got.A.marks).toBeCloseTo(19.8, 1); // 18.75 and 1 for finishing
    expect(got.B.marks).toBeCloseTo(19.8, 1);
    expect(got.B.why).toContain('group project');
  });

  it('shares only from the day somebody joins', async () => {
    const got = await score(project({ joinedOn: D('2026-11-11') }), history());
    expect(got.A.marks).toBeCloseTo(22.3, 1); // two days alone, three together
    expect(got.B.marks).toBeCloseTo(12.3, 1); // three days together
  });

  it('leaves someone taken off with the days before, and the other in full afterwards', async () => {
    const got = await score(project({ status: 'left', leftOn: D('2026-11-11') }), history());
    expect(got.B.marks).toBeCloseTo(7.5, 1);
    expect(got.A.marks).toBeCloseTo(23.5, 1);
  });

  it('does not count a leave day for the person who was away', async () => {
    const got = await score(project(), history(), [{ userId: 'B', fromDate: D('2026-11-10'), toDate: D('2026-11-10') }]);
    expect(got.B.marks).toBeCloseTo(16, 1);
    expect(got.A.marks).toBeCloseTo(19.8, 1);
  });

  it('marks both late when it is finished late, each on their own share', async () => {
    const got = await score(project({}, { completedAt: at('2026-11-18', '13:00') }), history('2026-11-18'));
    expect(got.A.late).toBeCloseTo(-0.9, 1);
    expect(got.B.late).toBeCloseTo(-0.9, 1);
  });

  it('does not mark late someone who was taken off before the end date', async () => {
    const got = await score(project({ status: 'left', leftOn: D('2026-11-11') }, { completedAt: at('2026-11-18', '13:00') }), history('2026-11-18'));
    expect(got.B.late).toBe(0);
    expect(got.A.late).toBeLessThan(0);
  });

  it('counts each person’s own clock on a project planned in hours', async () => {
    const log = (userId: string, day: string, minutes: number) => ({ userId, minutes, loggedAt: at(day, '09:00') });
    const row = project({}, { estimateUnit: 'hours', estimateValue: 8, dueDate: D('2026-11-10'), completedAt: at('2026-11-10', '13:00'), timeLogs: [log('A', '2026-11-09', 480), log('A', '2026-11-10', 480), log('B', '2026-11-09', 240), log('B', '2026-11-10', 240)] });
    const got = await score(row, history('2026-11-10'));
    expect(got.A.marks).toBeCloseTo(8.5, 1); // two full days at three quarters, and 1
    expect(got.B.marks).toBeCloseTo(4.75, 0); // two half days at three quarters, and 1
  });
});

describe('collaborators, one after another', () => {
  const relay = (a: Record<string, unknown>, b: Record<string, unknown>, o: Record<string, unknown> = {}) =>
    task({
      workMode: 'relay', assigneeId: 'B',
      collaborators: [
        person('A', { plannedStart: D('2026-11-09'), plannedEnd: D('2026-11-11'), partEstimate: 3, ...a }),
        person('B', { plannedStart: D('2026-11-12'), plannedEnd: D('2026-11-13'), partEstimate: 2, startedAt: null, ...b }),
      ],
      ...o,
    });

  it('pays each person for their own part', async () => {
    const got = await score(relay({ finishedAt: at('2026-11-11', '13:00') }, { startedAt: at('2026-11-12') }), history());
    expect(got.A.marks).toBeCloseTo(16, 1);
    expect(got.B.marks).toBeCloseTo(11, 1);
  });

  it('marks late only the person whose own part ran late', async () => {
    const got = await score(relay({ finishedAt: at('2026-11-11', '13:00') }, { startedAt: at('2026-11-12') }, { completedAt: at('2026-11-18', '13:00') }), history('2026-11-18'));
    expect(got.A.late).toBe(0);
    expect(got.B.late).toBeCloseTo(-0.5, 1);
  });

  it('shows the waiting person their part, with nothing earned and nothing taken', async () => {
    const got = await score(relay({}, {}, { assigneeId: 'A', completedAt: null, status: STATUSES[1] }), history(null));
    expect(got.B.marks).toBe(0);
    expect(got.B.late).toBe(0);
    expect(got.B.why).toContain('waiting for your turn');
    expect(got.A.late).toBeLessThan(0); // their own part ended on the 11th and is still open
  });
});
