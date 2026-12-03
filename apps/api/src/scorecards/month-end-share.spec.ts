import { ScorecardsService } from './scorecards.service';

/** The owner's rules of 30 Nov 2026, end to end: 85% across the days, 15% on finishing, each closed month paid its own share. */
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const at = (s: string) => new Date(`${s}T04:00:00Z`); // 9:30 AM in India

const STATUSES = [
  { id: 'prog', category: 'in_progress', requiresHoldReason: false, isReviewStatus: false },
  { id: 'done', category: 'done', requiresHoldReason: false, isReviewStatus: false },
];

/** 10 working days in October (19 to 30) and 10 in November (2 to 13): 20 days of 5 marks, 100 in all. */
function task(o: { due: string; days: number; doneOn?: string; notes?: unknown[] }) {
  return {
    id: 'big', title: 'Big piece of work', assigneeId: 'A', startDate: D('2026-10-19'), dueDate: D(o.due), createdAt: at('2026-10-19'),
    completedAt: o.doneOn ? new Date(`${o.doneOn}T12:00:00Z`) : null, estimateValue: o.days, estimateUnit: 'days', priority: { key: 'medium', label: 'Medium' },
    heldDays: 0, graceDays: 1, status: o.doneOn ? STATUSES[1] : STATUSES[0], timeLogs: [], collaborators: [], subtasks: [], parentTask: null, dateNotes: o.notes ?? [],
  };
}

async function marks(row: ReturnType<typeof task>, month: 'Oct' | 'Nov') {
  const history = [{ taskId: 'big', action: 'status_changed', createdAt: at('2026-10-19'), metadata: { from: 'todo', to: 'prog' } }];
  if (row.completedAt) history.push({ taskId: 'big', action: 'status_changed', createdAt: row.completedAt, metadata: { from: 'prog', to: 'done' } });
  const prisma = {
    scorecardConfig: { findFirst: async () => null },
    department: { findUnique: async () => ({ name: 'Projects' }) },
    user: { findMany: async () => [{ id: 'A', fullName: 'A', workCountry: 'IN', workState: 'KA' }] },
    task: { findMany: async () => [row] },
    customerCall: { findMany: async () => [] },
    workflowStatus: { findMany: async () => STATUSES },
    activityLogEntry: { findMany: async () => history },
    overtimeRequest: { findMany: async () => [] },
    callOvertimeRequest: { findMany: async () => [] },
    subtaskChangeRequest: { findMany: async () => [] },
    userLeave: { findMany: async () => [] },
  };
  const svc = new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
  const [from, to] = month === 'Oct' ? ['2026-10-01', '2026-10-31'] : ['2026-11-01', '2026-11-30'];
  const card = (await svc.computeDepartmentScorecards('d', new Date(`${from}T00:00:00+05:30`), new Date(`${to}T23:59:59+05:30`))).get('A')!;
  return card.marks!.tasks;
}

describe('a task that runs from one month into the next', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-11-30T12:00:00Z')));
  afterEach(() => jest.useRealTimers());

  it('pays the closed month its days and their finishing share without waiting for the task to be finished', async () => {
    expect(await marks(task({ due: '2026-11-13', days: 20 }), 'Oct')).toBe(50);
  });

  it('does the same for a task that was typed in during November with its October days', async () => {
    const late = { ...task({ due: '2026-11-13', days: 20 }), createdAt: at('2026-11-02') };
    const finished = await marks(late, 'Oct');
    expect(finished).toBeGreaterThan(0);
    expect(finished % 5).toBe(0); // whole days of 5 marks: the 85% and the 15% together
  });

  it('leaves the closed month exactly as it was when the end date is moved later afterwards', async () => {
    const moved = task({ due: '2026-11-27', days: 30, notes: [{ kind: 'edited', fromDate: D('2026-11-13'), toDate: D('2026-11-27'), days: 0, createdAt: at('2026-11-10') }] });
    expect(await marks(moved, 'Oct')).toBe(50);
  });

  it('keeps the closed month unchanged when the task is finished late, and takes 5% in the month it ran late', async () => {
    const late = task({ due: '2026-11-13', days: 20, doneOn: '2026-11-20' });
    expect(await marks(late, 'Oct')).toBe(50);
    // November: 10 days of 5 marks, minus 5% of 100, plus 1 for finishing it
    expect(await marks(late, 'Nov')).toBe(46);
  });

  it('gives each month its own part when finished on time (and 1 mark for finishing in the last month)', async () => {
    const onTime = task({ due: '2026-11-13', days: 20, doneOn: '2026-11-13' });
    expect(await marks(onTime, 'Oct')).toBe(50);
    expect(await marks(onTime, 'Nov')).toBe(51);
  });

  it('pays nothing extra to a month that closed while the task was still due inside it: that share goes with the completion', async () => {
    // due 30 October; on 3 November the end date is moved to 13 November
    const notes = [{ kind: 'edited', fromDate: D('2026-10-30'), toDate: D('2026-11-13'), days: 0, createdAt: at('2026-11-03') }];
    expect(await marks(task({ due: '2026-11-13', days: 20, notes }), 'Oct')).toBe(42.5);
    const done = task({ due: '2026-11-13', days: 20, doneOn: '2026-11-13', notes });
    expect(await marks(done, 'Oct')).toBe(42.5);
    expect(await marks(done, 'Nov')).toBe(58.5); // its own 50, October's 7.5 and 1 for finishing
  });
});
