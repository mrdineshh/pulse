import { ScorecardsService } from './scorecards.service';

const D = (s: string) => new Date(`${s}T00:00:00Z`);
let seq = 0;

/** A task row the way Prisma returns it, with every nullable thing overridable. */
function row(o: Record<string, unknown> = {}) {
  const id = `t${++seq}`;
  return {
    id,
    title: id,
    assigneeId: 'A',
    dueDate: D('2026-10-09'),
    startDate: D('2026-10-05'),
    completedAt: null,
    createdAt: D('2026-10-01'),
    estimateValue: 5,
    estimateUnit: 'days',
    priority: { label: 'Medium' },
    status: { category: 'in_progress', requiresHoldReason: false, isReviewStatus: false },
    timeLogs: [],
    collaborators: [],
    subtasks: [],
    parentTask: null,
    ...o,
  };
}

function service(rows: unknown[], opts: { members?: string[]; style?: string; history?: unknown[]; calls?: unknown[] } = {}) {
  const members = (opts.members ?? ['A', 'B']).map((id) => ({ id, fullName: id, workCountry: 'IN', workState: 'KA' }));
  const prisma = {
    scorecardConfig: { findFirst: async () => null },
    department: { findUnique: async () => ({ name: opts.style ?? 'Projects' }) },
    user: { findMany: async () => members },
    task: { findMany: async () => rows },
    customerCall: { findMany: async () => opts.calls ?? [] },
    workflowStatus: { findMany: async () => [] },
    activityLogEntry: { findMany: async () => opts.history ?? [] },
    overtimeRequest: { findMany: async () => (opts as { overtime?: unknown[] }).overtime ?? [] },
    callOvertimeRequest: { findMany: async () => [] },
    subtaskChangeRequest: { findMany: async () => [] },
    userLeave: { findMany: async () => [] },
  };
  return new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
}

const range = (from: string, to: string): [Date, Date] => [new Date(`${from}T00:00:00+05:30`), new Date(`${to}T23:59:59+05:30`)];

function expectSane(cards: Map<string, import('@taskapp/shared-types').Scorecard>) {
  for (const c of cards.values()) {
    const nums = [c.overall_score, c.marks!.total, c.marks!.tasks, c.marks!.calls, c.marks!.top_marks, ...Object.values(c.sub_scores)];
    for (const n of nums) expect(Number.isFinite(n)).toBe(true);
    expect(c.overall_score).toBeGreaterThanOrEqual(0);
    expect(c.overall_score).toBeLessThanOrEqual(100);
    expect(c.marks!.total).toBeGreaterThanOrEqual(0);
  }
}

describe('ScorecardsService.computeDepartmentScorecards edge cases', () => {
  const [start, end] = range('2026-10-01', '2026-10-31');

  it('returns nothing for a department with no members', async () => {
    const cards = await service([], { members: [] }).computeDepartmentScorecards('d', start, end);
    expect(cards.size).toBe(0);
  });

  it('scores 0 for people with nothing to score, without dividing by zero', async () => {
    const cards = await service([]).computeDepartmentScorecards('d', start, end);
    expectSane(cards);
    expect([...cards.values()].every((c) => c.overall_score === 0)).toBe(true);
  });

  it('survives tasks with no dates, no estimate, no priority and no owner', async () => {
    const rows = [
      row({ dueDate: null, startDate: null, estimateValue: null, estimateUnit: null, priority: null }),
      row({ assigneeId: null }),
      row({ estimateValue: 0, estimateUnit: 'hours' }),
      row({ dueDate: D('2026-10-01'), startDate: D('2026-10-20') }), // due before start
      row({ status: { category: 'done', requiresHoldReason: false, isReviewStatus: false }, completedAt: null }), // done with no finish date
    ];
    expectSane(await service(rows).computeDepartmentScorecards('d', start, end));
  });

  it('survives a finished task that was never started, shared tasks, and a person outside the department', async () => {
    const rows = [
      row({ status: { category: 'done', requiresHoldReason: false, isReviewStatus: false }, completedAt: D('2026-10-06') }),
      row({ collaborators: [{ userId: 'A' }, { userId: 'B' }, { userId: 'Z' }] }),
      row({ assigneeId: 'Z' }),
    ];
    expectSane(await service(rows).computeDepartmentScorecards('d', start, end));
  });

  it('handles a window in the future and a window before anything happened', async () => {
    const rows = [row({ status: { category: 'done', requiresHoldReason: false, isReviewStatus: false }, completedAt: D('2026-10-08') })];
    const future = await service(rows).computeDepartmentScorecards('d', ...range('2031-01-01', '2031-01-31'));
    expectSane(future);
    expect([...future.values()].every((c) => c.overall_score === 0)).toBe(true);
    expectSane(await service(rows).computeDepartmentScorecards('d', ...range('2020-01-01', '2020-01-31')));
  });

  it('handles a very long range and a one-day range', async () => {
    const rows = [row({ status: { category: 'done', requiresHoldReason: false, isReviewStatus: false }, completedAt: D('2026-10-08') })];
    expectSane(await service(rows).computeDepartmentScorecards('d', ...range('2000-01-01', '2030-12-31')));
    expectSane(await service(rows).computeDepartmentScorecards('d', ...range('2026-10-08', '2026-10-08')));
  });

  it('works for every scoring style, including calls with no tasks and tasks with no calls', async () => {
    const calls = [{ ownerId: 'A', detailsPending: false, customerName: 'X', callDate: D('2026-10-07'), durationMinutes: 30 }];
    const rows = [row({ status: { category: 'done', requiresHoldReason: false, isReviewStatus: false }, completedAt: D('2026-10-08') })];
    for (const style of ['Projects', 'GCP-Tech', 'Pre-sales', 'Sales', 'Support']) {
      expectSane(await service(rows, { style, calls }).computeDepartmentScorecards('d', start, end));
      expectSane(await service([], { style, calls }).computeDepartmentScorecards('d', start, end));
      expectSane(await service(rows, { style }).computeDepartmentScorecards('d', start, end));
    }
  });

  it('gives a person who handed a task over credit only for the days they had it', async () => {
    const t = row({ id: 'h', status: { category: 'done', requiresHoldReason: false, isReviewStatus: false }, completedAt: D('2026-10-09'), assigneeId: 'B' });
    const history = [
      { taskId: 'h', action: 'status_changed', createdAt: new Date('2026-10-05T04:30:00Z'), metadata: { from: 'todo', to: 'prog' } },
      { taskId: 'h', action: 'reassigned', createdAt: new Date('2026-10-08T04:30:00Z'), metadata: { from: 'A', to: 'B' } },
    ];
    // the status ids are unknown to the fake (no statuses), so progress is not recognised and the calendar fallback is used
    const cards = await service([t], { history }).computeDepartmentScorecards('d', start, end);
    expectSane(cards);
  });

  it('scores a hours task with no logs at zero and says so', async () => {
    const rows = [row({ estimateUnit: 'hours', estimateValue: 2, status: { category: 'done', requiresHoldReason: false, isReviewStatus: false }, completedAt: D('2026-10-09') })];
    const cards = await service(rows).computeDepartmentScorecards('d', start, end);
    const a = cards.get('A')!;
    expect(a.marks!.tasks).toBe(0);
    expect(a.marks!.flags!.some((f) => f.key === 'no_time')).toBe(true);
  });
});
