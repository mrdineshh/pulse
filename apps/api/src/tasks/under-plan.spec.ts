import { TasksService } from './tasks.service';

/** A task of at least 3 planned days finished having used under 40% of its plan goes to a manager for its marks. */
function check(task: any, worked: number | null = null) {
  const fake: any = {
    prisma: { task: { findUnique: async () => task } },
    workedMinutesOf: async () => worked,
  };
  return (TasksService.prototype as any).isFarUnderPlan.call(fake, 't1') as Promise<boolean>;
}
const base = { parentTaskId: null, isGroup: false, startDate: new Date('2026-11-02T00:00:00Z'), dueDate: new Date('2026-11-06T00:00:00Z'), timeLogs: [] as { minutes: number }[] };

describe('finished far under the plan', () => {
  it('5 planned days, 1 hour clocked: held for a manager', async () => {
    expect(await check({ ...base, estimateValue: 8, estimateUnit: 'hours', timeLogs: [{ minutes: 60 }] })).toBe(true);
  });
  it('5 planned days, most of the hours clocked: not held', async () => {
    expect(await check({ ...base, estimateValue: 8, estimateUnit: 'hours', timeLogs: [{ minutes: 30 * 60 }] })).toBe(false);
  });
  it('a plan of under 3 days is never held', async () => {
    expect(await check({ ...base, dueDate: new Date('2026-11-03T00:00:00Z'), estimateValue: 8, estimateUnit: 'hours', timeLogs: [{ minutes: 10 }] })).toBe(false);
  });
  it('a day-based task is judged by the time it was In Progress', async () => {
    expect(await check({ ...base, estimateValue: 5, estimateUnit: 'days' }, 300)).toBe(true);
    expect(await check({ ...base, estimateValue: 5, estimateUnit: 'days' }, 5 * 480)).toBe(false);
  });
  it('subtasks and group tasks are never held', async () => {
    expect(await check({ ...base, parentTaskId: 'p', estimateValue: 8, estimateUnit: 'hours' })).toBe(false);
    expect(await check({ ...base, isGroup: true, estimateValue: 8, estimateUnit: 'hours' })).toBe(false);
  });
});
