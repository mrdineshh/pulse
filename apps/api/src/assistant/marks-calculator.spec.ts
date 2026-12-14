import { DEFAULT_SCORECARD_SETTINGS } from '@taskapp/shared-types';
import { buildTools } from './tools';

/** The calculator must add up exactly the way real scoring does: daily share while running, finishing marks on the finish, bonus on the FINISHING marks. */
function calculator(worth: number, days: number, settings = DEFAULT_SCORECARD_SETTINGS, boosted = false) {
  const prisma: any = {
    user: { findUnique: async () => ({ primaryDepartmentId: 'd1' }) },
    department: { findMany: async () => [{ id: 'd1', name: 'GCP-Tech' }], findUnique: async () => ({ id: 'd1', name: 'GCP-Tech' }) },
  };
  const scorecards: any = {
    taskWorth: async () => ({ worth_exact: worth, effort_days_exact: days, priority_bonus_pct: boosted ? 20 : 0 }),
    getConfig: async () => ({ settings }),
  };
  const none: any = {};
  return buildTools(prisma, none, none, scorecards, none, none, none, none).marks_calculator as (u: any, a: any) => Promise<any>;
}

describe('marks calculator arithmetic', () => {
  it('splits the worth into the daily part and the finishing part, and the bonus is a share of the finishing part', async () => {
    const r = await calculator(100, 10)({ sub: 'u1' }, { department: 'GCP-Tech', unit: 'days', value: 10, working_days: 10 });
    expect(r.marks_earned_while_in_progress_in_all).toBe(85);
    expect(r.marks_paid_on_finishing).toBe(15);
    expect(r.total_if_finished_on_time).toBe(100); // no on-time bonus any more
    expect(r.marks_for_a_full_8_hour_day_of_work).toBe(8.5);
  });

  it('a late finish keeps its finishing marks and has 5% of the task taken off once', async () => {
    const r = await calculator(100, 10)({ sub: 'u1' }, { department: 'GCP-Tech', unit: 'days', value: 10, working_days: 10 });
    expect(r.finishing_marks_if_finished_late).toBe(15);
    expect(r.deduction_if_overdue_marks).toBe(5);
    expect(r.total_if_finished_late).toBe(95); // 85 + 15 - 5
  });

  it('a task given by a manager with a priority costs double when late', async () => {
    const r = await calculator(120, 10, DEFAULT_SCORECARD_SETTINGS, true)({ sub: 'u1' }, { department: 'GCP-Tech', unit: 'days', value: 10, working_days: 10, priority: 'high', given_by_manager: true });
    expect(r.deduction_if_overdue_marks).toBe(12); // 5% of 120, doubled
  });

  it('a subtask is worth like any task by its own days: no bonus and no monthly limit any more', async () => {
    const r = await calculator(100, 10)({ sub: 'u1' }, { department: 'GCP-Tech', unit: 'days', value: 10, working_days: 10 });
    expect(r.bonus_per_finished_subtask).toBeUndefined();
    expect(String(r.subtasks)).toContain('No limit');
  });

  it('a department that scores per task earns the daily share across the days the task runs', async () => {
    const prisma: any = { user: { findUnique: async () => ({ primaryDepartmentId: 'd2' }) }, department: { findMany: async () => [{ id: 'd2', name: 'Support' }], findUnique: async () => ({ id: 'd2', name: 'Support' }) } };
    const scorecards: any = { taskWorth: async () => ({ worth_exact: 5, effort_days_exact: 1, priority_bonus_pct: 0 }), getConfig: async () => ({ settings: { ...DEFAULT_SCORECARD_SETTINGS, department_styles: { d2: 'support' } } }) };
    const none: any = {};
    const r = await (buildTools(prisma, none, none, scorecards, none, none, none, none).marks_calculator as any)({ sub: 'u1' }, { department: 'Support', unit: 'days', value: 3, working_days: 3 });
    expect(r.marks_per_working_day_in_progress).toBe(1.42); // 85% of 5 over 3 days
    expect(r.marks_for_a_full_8_hour_day_of_work).toBeUndefined();
  });

  it('a department with no scoring rules yet has no marks to calculate', async () => {
    const prisma: any = { user: { findUnique: async () => ({ primaryDepartmentId: 'd3' }) }, department: { findMany: async () => [{ id: 'd3', name: 'Finance & Revenue' }], findUnique: async () => ({ id: 'd3', name: 'Finance & Revenue' }) } };
    const scorecards: any = { taskWorth: async () => null, getConfig: async () => ({ settings: DEFAULT_SCORECARD_SETTINGS }) };
    const none: any = {};
    const r = await (buildTools(prisma, none, none, scorecards, none, none, none, none).marks_calculator as any)({ sub: 'u1' }, { department: 'Finance', unit: 'days', value: 3, working_days: 3 });
    expect(String(r.error)).toContain('no scoring rules yet');
  });
});
