import { NotificationsService } from './notifications.service';

/** The "move it to In Progress" reminder for a new task or subtask: now when it starts today, later (by the daily job) when it starts ahead, once only, in the app only. */
describe('remindToStart', () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000);
  function make() {
    const logs: any[] = [];
    const svc: any = Object.create(NotificationsService.prototype);
    svc.logger = { warn: jest.fn() };
    svc.prisma = {
      organizationSettings: { findFirst: jest.fn().mockResolvedValue({ timezone: 'Asia/Kolkata' }) },
      reminderLog: {
        findFirst: jest.fn(async ({ where }: any) => logs.find((l) => l.subjectKey === where.subjectKey) ?? null),
        create: jest.fn(async ({ data }: any) => { logs.push(data); return data; }),
      },
    };
    svc.notify = jest.fn().mockResolvedValue(undefined);
    return svc as NotificationsService & { notify: jest.Mock };
  }
  const task = (startDate: Date | null, assigneeId: string | null = 'u1') => ({ id: 't1', title: 'Write report', assigneeId, startDate });

  it('tells the owner at once when the task starts today, in the app only', async () => {
    const s = make();
    expect(await s.remindToStart(task(new Date()))).toBe(true);
    expect(s.notify).toHaveBeenCalledWith('u1', 'start_task_reminder', expect.objectContaining({ today: true, taskId: 't1' }), ['in_app']);
  });
  it('also tells them at once when the start date has already passed', async () => {
    const s = make();
    expect(await s.remindToStart(task(day(-2)))).toBe(true);
    expect(s.notify).toHaveBeenCalledWith('u1', 'start_task_reminder', expect.objectContaining({ today: false }), ['in_app']);
  });
  it('tells at creation even when the start date is in the future', async () => {
    const s = make();
    expect(await s.remindToStart(task(day(3)))).toBe(true);
    expect(s.notify).toHaveBeenCalledWith('u1', 'start_task_reminder', expect.objectContaining({ today: false, future: true }), ['in_app']);
  });
  it('sends only once per task', async () => {
    const s = make();
    await s.remindToStart(task(new Date()));
    expect(await s.remindToStart(task(new Date()))).toBe(false);
    expect(s.notify).toHaveBeenCalledTimes(1);
  });
  it('does nothing without an owner or a start date', async () => {
    const s = make();
    expect(await s.remindToStart(task(new Date(), null))).toBe(false);
    expect(await s.remindToStart(task(null))).toBe(false);
    expect(s.notify).not.toHaveBeenCalled();
  });
});
