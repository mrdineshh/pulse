import { ScorecardsService } from './scorecards.service';

/** A tab left open across an update runs the old screen code: every figure it formats must still be a number (System health, 1 Dec 2026). */
describe('the score sent to a tab opened before the update', () => {
  it('still carries every figure the old screen formats', async () => {
    const prisma = {
      scorecardConfig: { findFirst: async () => null },
      department: { findUnique: async () => ({ name: 'GCP-Tech' }) },
      user: { findMany: async () => [{ id: 'A', fullName: 'A', workCountry: 'IN', workState: 'KA' }] },
      task: { findMany: async () => [] },
      customerCall: { findMany: async () => [] },
      workflowStatus: { findMany: async () => [] },
      activityLogEntry: { findMany: async () => [] },
      overtimeRequest: { findMany: async () => [] },
      callOvertimeRequest: { findMany: async () => [] },
      subtaskChangeRequest: { findMany: async () => [] },
      userLeave: { findMany: async () => [] },
    };
    const svc = new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
    const card = (await svc.computeDepartmentScorecards('d', new Date('2026-11-01T00:00:00+05:30'), new Date('2026-11-30T23:59:59+05:30'))).get('A')!;
    const v = card.marks!.variable as unknown as Record<string, unknown>;
    for (const key of ['task_target', 'task_target_own', 'call_target', 'count_target', 'finished_counted', 'output_score', 'throughput_score', 'reliability_score', 'work_score', 'call_fraction', 'call_bonus', 'progress_pct']) {
      expect([key, Number.isFinite(v[key])]).toEqual([key, true]);
    }
    expect(Object.values(v.weights as object).every((n) => Number.isFinite(n))).toBe(true);
  });
});
