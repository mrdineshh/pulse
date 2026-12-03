import { TasksService } from './tasks.service';

/** The one server answer to "is it overdue, and by how many working days". */
function flagsFor(tasks: any[], holidays: string[] = [], now = '2026-11-23T05:00:00Z', waiting: string[] = []) {
  jest.useFakeTimers().setSystemTime(new Date(now));
  const fake: any = {
    prisma: { user: { findMany: async () => [] }, subtaskChangeRequest: { findMany: async () => waiting.map((taskId) => ({ taskId })) } },
    holidayCalendars: { getHolidayDateKeys: async () => new Set(holidays) },
  };
  return (TasksService.prototype as any).overdueFlags.call(fake, tasks).finally(() => jest.useRealTimers()) as Promise<Map<string, { is_overdue: boolean; working_days_late: number }>>;
}
const open = (over: Record<string, unknown> = {}) => ({ id: 't', dueDate: new Date('2026-11-19T00:00:00Z'), heldDays: 0, graceDays: 1, status: { category: 'in_progress' }, assigneeId: null, ...over });

describe('overdue flags (what every screen shows)', () => {
  it('Thursday end date, asked on Friday: still the day of grace, not overdue', async () => {
    expect((await flagsFor([open()], [], '2026-11-20T05:00:00Z')).get('t')).toEqual({ is_overdue: false, working_days_late: 0 });
  });
  it('Thursday end date, asked on Monday: overdue by 2 working days (Friday and Monday)', async () => {
    expect((await flagsFor([open()])).get('t')).toEqual({ is_overdue: true, working_days_late: 2 });
  });
  it('a holiday on Friday does not count: Monday is still the grace day', async () => {
    // the owner's own holiday calendar is the one that counts
    expect((await flagsFor([open({ assigneeId: 'u1', assignee: { workCountry: 'IN', workState: 'KA' } })], ['2026-11-20'])).get('t')?.is_overdue).toBe(false);
  });
  it('a task whose end date was reset has no day of grace', async () => {
    expect((await flagsFor([open({ graceDays: 0 })], [], '2026-11-20T05:00:00Z')).get('t')?.is_overdue).toBe(true);
  });
  it('on hold, in review, excused or finished work is never overdue', async () => {
    const r = await flagsFor([
      open({ id: 'hold', onHoldSince: new Date() }), open({ id: 'review', status: { category: 'in_progress', isReviewStatus: true } }),
      open({ id: 'waived', overdueWaived: true }), open({ id: 'done', status: { category: 'done' } }),
    ]);
    for (const id of ['hold', 'review', 'waived', 'done']) expect(r.get(id)?.is_overdue).toBe(false);
  });
  it('a pending request for new dates excuses the task', async () => {
    expect((await flagsFor([open()], [], '2026-11-23T05:00:00Z', ['t'])).get('t')?.is_overdue).toBe(false);
  });
  it('time spent on hold moves the end date later', async () => {
    expect((await flagsFor([open({ heldDays: 2 })])).get('t')?.is_overdue).toBe(false);
  });
});
