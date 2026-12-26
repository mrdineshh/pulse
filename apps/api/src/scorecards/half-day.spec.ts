import { ScorecardsService } from './scorecards.service';

/** A half-day task is worth half a day: worked all day it still counts 4 hours (2.5 marks), not 8. Found in the 24 Dec 2026 audit. */
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const ST = [
  { id: 'prog', category: 'in_progress', requiresHoldReason: false, isReviewStatus: false },
  { id: 'todo', category: 'todo', requiresHoldReason: false, isReviewStatus: false },
  { id: 'done', category: 'done', requiresHoldReason: false, isReviewStatus: false },
];
async function run(half: boolean) {
  const row = { id: 'm', title: 'x', assigneeId: 'A', startDate: D('2026-11-10'), dueDate: D('2026-11-10'), createdAt: new Date('2026-11-10T04:00:00Z'), completedAt: new Date('2026-11-10T12:00:00Z'),
    estimateValue: half ? 0.5 : 1, estimateUnit: 'days', dayPortion: half ? 'half' : null, priority: { key: 'medium', label: 'Medium' }, heldDays: 0, graceDays: 1, status: ST[2], timeLogs: [], collaborators: [], subtasks: [], parentTask: null, dateNotes: [] };
  const history = [
    { taskId: 'm', action: 'status_changed', createdAt: new Date('2026-11-10T04:05:00Z'), metadata: { from: 'todo', to: 'prog' } },
    { taskId: 'm', action: 'status_changed', createdAt: new Date('2026-11-10T12:00:00Z'), metadata: { from: 'prog', to: 'done' } },
  ];
  const prisma = { scorecardConfig: { findFirst: async () => null }, department: { findUnique: async () => ({ name: 'GCP-Tech' }) }, user: { findMany: async () => [{ id: 'A', fullName: 'A', workCountry: 'IN', workState: 'KA' }] }, task: { findMany: async () => [row] }, customerCall: { findMany: async () => [] }, workflowStatus: { findMany: async () => ST }, activityLogEntry: { findMany: async () => history }, overtimeRequest: { findMany: async () => [] }, callOvertimeRequest: { findMany: async () => [] }, subtaskChangeRequest: { findMany: async () => [] }, userLeave: { findMany: async () => [] } };
  const svc = new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
  const card = (await svc.computeDepartmentScorecards('d', new Date('2026-11-01T00:00:00+05:30'), new Date('2026-11-30T23:59:59+05:30'))).get('A')!;
  const i = card.marks!.task_items!.find((x) => x.task_id === 'm')!;
  return { hours: Math.round(i.days_worked * 8 * 100) / 100, marks: i.marks };
}

describe('half-day task', () => {
  it('counts at most 4 hours, and a full-day task the same work counts more', async () => {
    const half = await run(true);
    const full = await run(false);
    expect(half.hours).toBe(4);
    expect(full.hours).toBe(7);
    expect(half.marks).toBeLessThan(full.marks);
  });
});
