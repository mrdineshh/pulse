import { ScorecardsService } from './scorecards.service';

/** Found on 1 Dec 2026: a task created already In Progress showed a whole 8 hours at 11 in the morning, while other open tasks showed 2. */
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const STATUSES = [
  { id: 'prog', category: 'in_progress', requiresHoldReason: false, isReviewStatus: false },
  { id: 'todo', category: 'todo', requiresHoldReason: false, isReviewStatus: false },
];

async function today(start: string, created: string, history: unknown[], more: Record<string, unknown>[] = []) {
  const row = {
    id: 'm', title: 'Long piece of work', assigneeId: 'A', startDate: D(start), dueDate: D('2026-12-07'), createdAt: new Date(`${created}T00:00:00Z`), completedAt: null,
    estimateValue: 60, estimateUnit: 'days', priority: { key: 'medium', label: 'Medium' }, heldDays: 0, graceDays: 1, status: STATUSES[0], timeLogs: [], collaborators: [], subtasks: [], parentTask: null, dateNotes: [],
  };
  const prisma = {
    scorecardConfig: { findFirst: async () => null },
    department: { findUnique: async () => ({ name: 'GCP-Tech' }) },
    user: { findMany: async () => [{ id: 'A', fullName: 'A', workCountry: 'IN', workState: 'KA' }] },
    task: { findMany: async () => [row, ...more.map((o) => ({ ...row, ...o }))] },
    customerCall: { findMany: async () => [] },
    workflowStatus: { findMany: async () => STATUSES },
    activityLogEntry: { findMany: async () => history },
    overtimeRequest: { findMany: async () => [] },
    callOvertimeRequest: { findMany: async () => [] },
    subtaskChangeRequest: { findMany: async () => [] },
    userLeave: { findMany: async () => [] },
  };
  const svc = new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
  const card = (await svc.computeDepartmentScorecards('d', new Date('2026-12-01T00:00:00+05:30'), new Date('2026-12-31T23:59:59+05:30'))).get('A')!;
  const item = card.marks!.task_items!.find((i) => i.task_id === 'm');
  const of = (id: string) => (card.marks!.task_items!.find((i) => i.task_id === id)?.days_worked ?? 0) * 8;
  return { hours: (item?.days_worked ?? 0) * 8, marks: item?.marks ?? 0, all: card.marks!.task_items!.reduce((a, i) => a + i.days_worked * 8, 0), of };
}

describe('today counts only as far as it has gone', () => {
  const at = (time: string) => jest.useFakeTimers().setSystemTime(new Date(`2026-12-01T${time}:00+05:30`));
  afterEach(() => jest.useRealTimers());

  it('is 2 hours at 11:20 for a task created already In Progress, started before the day it was entered', async () => {
    at('11:20');
    expect((await today('2026-10-05', '2026-11-02', [])).hours).toBe(2);
  });
  it('is the same for one entered on its start day', async () => {
    at('11:20');
    expect((await today('2026-11-30', '2026-11-30', [])).hours).toBe(2);
  });
  it('is nothing before the working day starts, and a whole day once it is over', async () => {
    at('08:00');
    expect((await today('2026-10-05', '2026-11-02', [])).hours).toBe(0);
    at('19:00');
    expect((await today('2026-10-05', '2026-11-02', [])).hours).toBe(8);
  });
  it('adds up to no more than the hours that have passed, however many tasks are open', async () => {
    at('11:20');
    const got = await today('2026-10-05', '2026-11-02', [], [{ id: 'n' }, { id: 'o' }]);
    expect(got.all).toBe(2);
    at('19:00');
    expect((await today('2026-10-05', '2026-11-02', [], [{ id: 'n' }, { id: 'o' }])).all).toBe(8);
  });
  it('gives a task finished today only the hours it worked, and the open ones only what is left of the time passed', async () => {
    at('11:20');
    const history = [{ taskId: 'f', action: 'status_changed', createdAt: new Date('2026-12-01T04:00:00Z'), metadata: { from: 'todo', to: 'prog' } }, { taskId: 'f', action: 'status_changed', createdAt: new Date('2026-12-01T05:00:00Z'), metadata: { from: 'prog', to: 'done' } }];
    const done = { id: 'f', completedAt: new Date('2026-12-01T05:00:00Z'), status: { id: 'done', category: 'done', requiresHoldReason: false, isReviewStatus: false }, startDate: D('2026-12-01'), createdAt: new Date('2026-12-01T04:00:00Z'), dueDate: D('2026-12-01'), estimateValue: 1 };
    const got = await today('2026-10-05', '2026-11-02', history, [done]);
    expect(got.of('f')).toBe(1);
    expect(got.hours).toBe(1);
  });
  it('matches a task that has its stage history', async () => {
    at('11:20');
    const history = [{ taskId: 'm', action: 'status_changed', createdAt: new Date('2026-11-02T05:00:00Z'), metadata: { from: 'todo', to: 'prog' } }];
    expect((await today('2026-10-05', '2026-11-02', history)).hours).toBe(2);
  });
});
