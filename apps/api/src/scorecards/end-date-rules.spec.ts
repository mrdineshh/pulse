import { ScorecardsService } from './scorecards.service';
import { halfMarks } from '@taskapp/shared-types';
import { addBusinessDays, effectiveDueDate, holdHalvesInIntervals } from '../common/business-days.util';

const D = (s: string) => new Date(`${s}T00:00:00Z`);
let seq = 0;
const done = { category: 'done', requiresHoldReason: false, isReviewStatus: false };
const working = { category: 'in_progress', requiresHoldReason: false, isReviewStatus: false };
const inReview = { category: 'in_progress', requiresHoldReason: false, isReviewStatus: true };

function row(o: Record<string, unknown> = {}) {
  const id = `t${++seq}`;
  return {
    id, title: id, assigneeId: 'A',
    dueDate: D('2026-10-07'), startDate: D('2026-10-05'), completedAt: null, createdAt: D('2026-10-01'),
    estimateValue: 3, estimateUnit: 'days', priority: { label: 'Medium' },
    status: working, timeLogs: [], collaborators: [], subtasks: [], parentTask: null,
    heldDays: 0, lastReviewSubmittedAt: null,
    ...o,
  };
}

function service(rows: unknown[], opts: { history?: unknown[]; pending?: string[] } = {}) {
  const members = ['A', 'B'].map((id) => ({ id, fullName: id, workCountry: 'IN', workState: 'KA' }));
  const prisma = {
    scorecardConfig: { findFirst: async () => null },
    department: { findUnique: async () => ({ name: 'GCP-Tech' }) },
    user: { findMany: async () => members },
    task: { findMany: async () => rows },
    customerCall: { findMany: async () => [] },
    workflowStatus: { findMany: async () => [] },
    activityLogEntry: { findMany: async () => opts.history ?? [] },
    overtimeRequest: { findMany: async () => (opts as { overtime?: unknown[] }).overtime ?? [] },
    callOvertimeRequest: { findMany: async () => [] },
    subtaskChangeRequest: { findMany: async () => (opts.pending ?? []).map((taskId) => ({ taskId })) },
    userLeave: { findMany: async () => [] },
  };
  return new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
}

const range = (from: string, to: string): [Date, Date] => [new Date(`${from}T00:00:00+05:30`), new Date(`${to}T23:59:59+05:30`)];
const [start, end] = range('2026-10-01', '2026-10-31');
const whyOf = (card: { marks?: { task_items?: { why: string[]; status: string; marks: number }[] } } | undefined) => (card?.marks?.task_items ?? []).flatMap((i) => i.why).join(' | ');

describe('the end date a task is judged against', () => {
  it('moves later by working days and skips weekends', () => {
    const none = new Set<string>();
    expect(addBusinessDays(D('2026-10-09'), 2, none).toISOString().slice(0, 10)).toBe('2026-10-13'); // Fri + 2 working days = Tue
    expect(effectiveDueDate(D('2026-10-07'), 0, none).toISOString().slice(0, 10)).toBe('2026-10-07');
    expect(effectiveDueDate(D('2026-10-07'), 2, none).toISOString().slice(0, 10)).toBe('2026-10-09');
  });

  it('counts time on hold in half days: a half counts when the task was on hold at the middle of it', () => {
    const marks = (k: string) => halfMarks(k);
    const none = new Set<string>();
    // on hold Wed 07 Oct 09:00 India time to Thu 08 Oct 15:00: both halves of Wednesday, the morning half of Thursday (the afternoon middle is 4:15 PM)
    expect(holdHalvesInIntervals([[new Date('2026-10-07T03:30:00Z'), new Date('2026-10-08T09:30:00Z')]], none, marks)).toBe(3);
    // paused for an hour in the morning: no middle of a half inside it, so nothing is counted
    expect(holdHalvesInIntervals([[new Date('2026-10-07T03:30:00Z'), new Date('2026-10-07T04:30:00Z')]], none, marks)).toBe(0);
    // put on hold in the evening: that day is not on hold at all
    expect(holdHalvesInIntervals([[new Date('2026-10-07T13:30:00Z'), new Date('2026-10-08T03:30:00Z')]], none, marks)).toBe(0);
    // a weekend never counts
    expect(holdHalvesInIntervals([[new Date('2026-10-10T03:30:00Z'), new Date('2026-10-11T09:30:00Z')]], none, marks)).toBe(0);
  });
});

describe('waiting is never held against the person', () => {
  const finishedLate = (extra: Record<string, unknown>) => row({ status: done, completedAt: new Date('2026-10-09T10:00:00Z'), ...extra }); // due Wed 7th, finished Fri 9th

  it('marks a task late when it really was late', async () => {
    const cards = await service([finishedLate({})]).computeDepartmentScorecards('d', start, end);
    // the daily rule has no late marks: only the days worked are paid
    expect(whyOf(cards.get('A'))).not.toContain('finished late');
    expect(whyOf(cards.get('A'))).toContain('Marks from the days worked');
  });

  it('judges it on the day it was sent for review, so the wait for approval is not held against the person', async () => {
    const cards = await service([finishedLate({ lastReviewSubmittedAt: new Date('2026-10-07T09:00:00Z') })]).computeDepartmentScorecards('d', start, end);
    expect(whyOf(cards.get('A'))).not.toContain('finished late');
    expect(whyOf(cards.get('A'))).not.toContain('taken off');
    expect(whyOf(cards.get('A'))).toContain('Marks from the days worked');
  });

  it('moves the end date later by the days the task waited On Hold', async () => {
    const cards = await service([finishedLate({ heldDays: 2 })]).computeDepartmentScorecards('d', start, end);
    expect(whyOf(cards.get('A'))).not.toContain('finished late');
    expect(whyOf(cards.get('A'))).toContain('Marks from the days worked');
  });

  it('takes nothing off an open task that is waiting for review or for an answer to a request for more time', async () => {
    const inReviewTask = row({ id: 'r1', status: inReview });
    const waitingForAnswer = row({ id: 'r2' });
    const plain = row({ id: 'r3' });
    const cards = await service([inReviewTask, waitingForAnswer, plain], { pending: ['r2'] }).computeDepartmentScorecards('d', start, end);
    const overdue = (cards.get('A')!.marks!.task_items ?? []).filter((i) => i.status === 'overdue');
    expect(overdue).toHaveLength(0); // the daily rule takes nothing off any open task
  });

  it('does not blame somebody for the time before the task was handed to them', async () => {
    // A had it first and passed it on after the end date (7 Oct); B got it on the 9th and finished the same day
    const t = row({
      id: 's1', status: done, completedAt: new Date('2026-10-09T10:00:00Z'), assigneeId: 'B', estimateValue: 8,
      collaborators: [
        { userId: 'A', startedAt: new Date('2026-10-05T04:00:00Z'), finishedAt: new Date('2026-10-09T04:00:00Z'), estimateUnit: null },
        { userId: 'B', startedAt: new Date('2026-10-09T05:00:00Z'), finishedAt: new Date('2026-10-09T10:00:00Z'), estimateUnit: null },
      ],
    });
    const cards = await service([t]).computeDepartmentScorecards('d', start, end);
    const bOverdue = (cards.get('B')!.marks!.task_items ?? []).filter((i) => i.status === 'overdue');
    expect(bOverdue).toHaveLength(0);
  });
});

describe('a shared task', () => {
  it('pays the person who handed it over for their own days, even while the task is still open', async () => {
    const t = row({
      id: 'sh', estimateValue: 4, dueDate: D('2026-10-08'), assigneeId: 'B',
      collaborators: [
        { userId: 'A', startedAt: new Date('2026-10-05T04:00:00Z'), finishedAt: new Date('2026-10-07T10:00:00Z'), estimateUnit: 'days' },
        { userId: 'B', startedAt: new Date('2026-10-08T04:00:00Z'), finishedAt: null, estimateUnit: null },
      ],
    });
    const cards = await service([t]).computeDepartmentScorecards('d', start, end);
    const a = (cards.get('A')!.marks!.task_items ?? []).find((i) => i.status === 'finished');
    expect(a).toBeDefined();
    expect(a!.marks).toBeGreaterThan(0);
  });
});

describe('priority marks', () => {
  const high = { key: 'high', label: 'High' };
  const worthOf = async (extra: Record<string, unknown>) => {
    const cards = await service([row({ status: done, completedAt: new Date('2026-10-07T10:00:00Z'), ...extra })]).computeDepartmentScorecards('d', start, end);
    return cards.get('A')!.marks!.task_items!.find((i) => i.status === 'finished')!.marks;
  };

  it('adds marks to a high priority task given by a manager', async () => {
    const plain = await worthOf({ priority: high });
    const given = await worthOf({ priority: high, assignedByHigher: true });
    expect(given).toBe(plain); // priority no longer changes marks (daily rule, 23 Dec 2026)
  });

  it('ignores the priority when the person made the task for themselves', async () => {
    const low = await worthOf({ priority: { key: 'low', label: 'Low' } });
    const self = await worthOf({ priority: high });
    expect(self).toBe(low);
  });

  it('takes more off a late high priority task given by a manager', async () => {
    const lateAt = new Date('2026-10-09T10:00:00Z');
    const dedOf = async (extra: Record<string, unknown>) => {
      const cards = await service([row({ status: done, completedAt: lateAt, ...extra })]).computeDepartmentScorecards('d', start, end);
      return cards.get('A')!.marks!.adjustments.find((a) => a.key === 'overdue')?.marks ?? 0;
    };
    const normal = await dedOf({ priority: high });
    const given = await dedOf({ priority: high, assignedByHigher: true });
    expect(given).toBe(normal); // late marks are gone under the daily rule
    expect(given).toBe(0);
  });
});
