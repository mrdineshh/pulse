import { OverdueEscalationService } from './overdue-escalation.service';

/** The due-date mails, with fake services and a fake clock (organisation time is India). */
function setup(task: { dueDate: string; parentTaskId?: string | null }, history: { action: string; createdAt: Date; metadata?: unknown }[] = []) {
  const notified: { userId: string; type: string; payload: Record<string, any> }[] = [];
  const logged: string[] = [];
  const assignee = { id: 'owner', fullName: 'Asha K', workCountry: 'IN', workState: 'KA', managerId: 'boss' };
  const prisma = {
    organizationSettings: { findFirst: async () => ({ timezone: 'Asia/Kolkata', onHoldReminderDays: 3 }) },
    task: {
      findMany: async (args: any) => ((args?.where?.onHoldSince && typeof args.where.onHoldSince === 'object') ? [] : [{ id: 't1', title: 'Quarterly report', dueDate: new Date(`${task.dueDate}T00:00:00Z`), assignee, assigneeId: 'owner', parentTaskId: task.parentTaskId ?? null }]),
      update: async () => ({}),
    },
    activityLogEntry: {
      findMany: async () => history.map((h) => ({ metadata: { due_date: task.dueDate }, ...h })).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      create: async ({ data }: any) => { logged.push(data.action); return {}; },
    },
  };
  const notifications = { notify: async (userId: string, type: string, payload: Record<string, any>) => { notified.push({ userId, type, payload }); } };
  const holidayCalendars = { getHolidayDateKeys: async () => new Set<string>() };
  const config = { get: (k: string) => (k === 'APP_BASE_URL' ? 'https://pulse.example' : undefined) };
  const svc = new OverdueEscalationService(prisma as any, {} as any, notifications as any, holidayCalendars as any, config as any);
  return { svc, notified, logged };
}
const at = (iso: string) => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date(`${iso}+05:30`));

describe('the due-date mails', () => {
  afterEach(() => jest.useRealTimers());

  it('says "tomorrow" the day before the due date, to the owner only, once', async () => {
    at('2026-11-04T10:00:00'); // Wednesday
    const { svc, notified } = setup({ dueDate: '2026-11-05' });
    await svc.runCheck();
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ userId: 'owner', type: 'due_soon' });
    expect(notified[0].payload.dayLabel).toBe('tomorrow');
    expect(notified[0].payload.dueDate).toBe('2026-11-05');
  });

  it('does not send it again once it has been sent', async () => {
    at('2026-11-04T12:00:00');
    const { svc, notified } = setup({ dueDate: '2026-11-05' }, [{ action: 'due_soon_notified', createdAt: new Date('2026-11-04T10:00:00+05:30') }]);
    await svc.runCheck();
    expect(notified).toHaveLength(0);
  });

  it('on a Friday for work due Monday it names the day', async () => {
    at('2026-11-06T10:00:00'); // Friday
    const { svc, notified } = setup({ dueDate: '2026-11-09' });
    await svc.runCheck();
    expect(notified[0].payload.dayLabel).toBe('on Monday');
  });

  it('is silent two days ahead and on the due day itself before 4 PM', async () => {
    at('2026-11-03T10:00:00');
    const a = setup({ dueDate: '2026-11-05' });
    await a.svc.runCheck();
    expect(a.notified).toHaveLength(0);
    at('2026-11-05T15:59:00');
    const b = setup({ dueDate: '2026-11-05' }, [{ action: 'due_soon_notified', createdAt: new Date('2026-11-04T10:00:00+05:30') }]);
    await b.svc.runCheck();
    expect(b.notified).toHaveLength(0);
  });

  it('at 4 PM on the due day sends the mail with a "mark complete" and an "ask for more time" button', async () => {
    at('2026-11-05T16:00:00');
    const { svc, notified } = setup({ dueDate: '2026-11-05' }, [{ action: 'due_soon_notified', createdAt: new Date('2026-11-04T10:00:00+05:30') }]);
    await svc.runCheck();
    expect(notified).toHaveLength(1);
    expect(notified[0].type).toBe('due_today');
    const labels = notified[0].payload.actions.map((a: any) => a.label);
    expect(labels).toEqual(['Mark as complete', 'Ask for more time']);
    expect(notified[0].payload.actions[0].url).toContain('https://pulse.example/api/v1/mail-actions/complete?t=');
    expect(notified[0].payload.actions[1].url).toContain('/mail-actions/extend?t=');
  });

  it('a subtask gets the same two buttons', async () => {
    at('2026-11-05T16:30:00');
    const { svc, notified } = setup({ dueDate: '2026-11-05', parentTaskId: 'main' }, [{ action: 'due_soon_notified', createdAt: new Date('2026-11-04T10:00:00+05:30') }]);
    await svc.runCheck();
    expect(notified[0].payload.actions[1].label).toBe('Ask for more time');
  });

  it('gives one day of grace (a "mark it complete" nudge), then chases the overdue task every 2 days, to the owner only', async () => {
    const histDue = [{ action: 'due_soon_notified', createdAt: new Date('2026-10-30T10:00:00+05:30') }, { action: 'due_today_nudged', createdAt: new Date('2026-11-02T16:00:00+05:30') }];
    // due Monday 2 Nov: Tuesday is the day of grace, so the owner is only asked to mark it complete
    at('2026-11-03T10:00:00');
    const grace = setup({ dueDate: '2026-11-02' }, histDue);
    await grace.svc.runCheck();
    expect(grace.notified).toHaveLength(1);
    expect(grace.notified[0]).toMatchObject({ userId: 'owner', type: 'grace_day' });

    // Wednesday: still not marked, so it is overdue now
    at('2026-11-04T10:00:00');
    const first = setup({ dueDate: '2026-11-02' }, [...histDue, { action: 'grace_nudged', createdAt: new Date('2026-11-03T10:00:00+05:30') }]);
    await first.svc.runCheck();
    expect(first.notified).toHaveLength(1);
    expect(first.notified[0]).toMatchObject({ userId: 'owner', type: 'task_overdue' });

    // a day later: not yet
    at('2026-11-05T10:00:00');
    const next = setup({ dueDate: '2026-11-02' }, [...histDue, { action: 'grace_nudged', createdAt: new Date('2026-11-03T10:00:00+05:30') }, { action: 'overdue_reminded', createdAt: new Date('2026-11-04T10:00:00+05:30') }]);
    await next.svc.runCheck();
    expect(next.notified).toHaveLength(0);

    // two days later: again
    at('2026-11-06T10:05:00');
    const again = setup({ dueDate: '2026-11-02' }, [...histDue, { action: 'grace_nudged', createdAt: new Date('2026-11-03T10:00:00+05:30') }, { action: 'overdue_reminded', createdAt: new Date('2026-11-04T10:00:00+05:30') }]);
    await again.svc.runCheck();
    expect(again.notified).toHaveLength(1);
    expect(again.notified.every((n) => n.userId === 'owner')).toBe(true);
  });

  it('does not chase on a weekend', async () => {
    at('2026-11-07T10:00:00'); // Saturday
    const { svc, notified } = setup({ dueDate: '2026-11-02' }, [{ action: 'due_soon_notified', createdAt: new Date('2026-10-30T10:00:00+05:30') }, { action: 'due_today_nudged', createdAt: new Date('2026-11-02T16:00:00+05:30') }, { action: 'overdue_reminded', createdAt: new Date('2026-11-04T10:00:00+05:30') }]);
    await svc.runCheck();
    expect(notified).toHaveLength(0);
  });
});
