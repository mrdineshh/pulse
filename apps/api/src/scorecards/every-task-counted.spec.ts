import { ScorecardsService } from './scorecards.service';

/** Found by auditing every task before the 30 Nov 2026 release: real work that earned nothing. */
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const at = (s: string, time = '04:00') => new Date(`${s}T${time}:00Z`); // 04:00Z is 9:30 AM in India

const STATUSES = [
  { id: 'todo', category: 'todo', requiresHoldReason: false, isReviewStatus: false },
  { id: 'prog', category: 'in_progress', requiresHoldReason: false, isReviewStatus: false },
  { id: 'done', category: 'done', requiresHoldReason: false, isReviewStatus: false },
];

let seq = 0;
function task(o: Record<string, unknown>) {
  return {
    id: `t${++seq}`, title: `t${seq}`, assigneeId: 'A', startDate: D('2026-11-10'), dueDate: D('2026-11-10'), createdAt: at('2026-11-10'),
    completedAt: at('2026-11-10', '12:00'), estimateValue: 1, estimateUnit: 'days', priority: { key: 'medium', label: 'Medium' }, heldDays: 0, graceDays: 1,
    status: STATUSES[2], timeLogs: [], collaborators: [], subtasks: [], parentTask: null, dateNotes: [], ...o,
  };
}

/** The task marks of person A in November, by task id. */
async function marks(rows: ReturnType<typeof task>[], history: unknown[] = []) {
  const prisma = {
    scorecardConfig: { findFirst: async () => null },
    department: { findUnique: async () => ({ name: 'GCP-Tech' }) },
    user: { findMany: async () => [{ id: 'A', fullName: 'A', workCountry: 'IN', workState: 'KA' }] },
    task: { findMany: async () => rows },
    customerCall: { findMany: async () => [] },
    workflowStatus: { findMany: async () => STATUSES },
    activityLogEntry: { findMany: async () => history },
    overtimeRequest: { findMany: async () => [] },
    callOvertimeRequest: { findMany: async () => [] },
    subtaskChangeRequest: { findMany: async () => [] },
    userLeave: { findMany: async () => [] },
  };
  const svc = new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
  const card = (await svc.computeDepartmentScorecards('d', new Date('2026-11-01T00:00:00+05:30'), new Date('2026-11-30T23:59:59+05:30'))).get('A')!;
  const out = new Map<string, number>();
  for (const i of card.marks!.task_items!) out.set(i.task_id!, (out.get(i.task_id!) ?? 0) + i.marks);
  return out;
}

const started = (id: string, when = at('2026-11-10')) => ({ taskId: id, action: 'status_changed', createdAt: when, metadata: { from: 'todo', to: 'prog' } });
const finished = (id: string, when = at('2026-11-10', '12:00')) => ({ taskId: id, action: 'status_changed', createdAt: when, metadata: { from: 'prog', to: 'done' } });

describe('every piece of real work is counted', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-11-30T12:00:00Z')));
  afterEach(() => jest.useRealTimers());

  it('an hour really on the clock is paid even when a day task finishes the same day', async () => {
    const whole = task({});
    const hour = task({ estimateUnit: 'hours', estimateValue: 1, timeLogs: [{ minutes: 60, loggedAt: at('2026-11-10', '08:00'), userId: 'A' }] });
    const got = await marks([whole, hour], [started(whole.id), finished(whole.id)]);
    expect(got.get(hour.id)).toBeGreaterThan(0.5); // one hour is an eighth of a 5 mark day (nothing extra for finishing under the daily rule)
    expect(got.get(whole.id)).toBeGreaterThan(3.5);
  });

  it('a task whose planned days are used up does not take the day from one that can be paid', async () => {
    // planned for 9 November only, worked that day, then finished on the 10th with nothing left to be paid for
    const used = task({ startDate: D('2026-11-09'), dueDate: D('2026-11-09'), createdAt: at('2026-11-09') });
    const next = task({});
    const got = await marks([used, next], [started(used.id, at('2026-11-09')), started(next.id), finished(used.id), finished(next.id)]);
    expect(got.get(next.id)).toBeGreaterThanOrEqual(3.2); // (it shares its day with the other task: 75% of its 7 worked hours)
  });

  it('a task created for nobody and given to someone afterwards counts its earlier days for them', async () => {
    const t = task({ startDate: D('2026-11-09'), dueDate: D('2026-11-09'), createdAt: at('2026-11-12'), completedAt: at('2026-11-12') });
    const given = { taskId: t.id, action: 'reassigned', createdAt: at('2026-11-12', '05:00'), metadata: { from: null, to: 'A' } };
    expect((await marks([t], [given])).get(t.id)).toBeGreaterThanOrEqual(5);
  });

  it('a task typed in after its start and finished without being moved to In Progress still counts its days', async () => {
    const t = task({ startDate: D('2026-11-09'), dueDate: D('2026-11-10'), createdAt: at('2026-11-10'), estimateValue: 2 });
    const done = { taskId: t.id, action: 'status_changed', createdAt: at('2026-11-10', '12:00'), metadata: { from: 'todo', to: 'done' } };
    expect((await marks([t], [done])).get(t.id)).toBeGreaterThanOrEqual(10);
  });
});
