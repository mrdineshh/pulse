import { stillTrue, type HeldTask } from './held-mail';
import { NotificationsService } from './notifications.service';

const open: HeldTask = { deletedAt: null, completedAt: null, onHoldSince: null, timerStartedAt: null, endKey: '2026-11-29', status: { category: 'in_progress', isReviewStatus: false } };
const about = { taskId: 't1', taskTitle: 'Dates', dueDate: '2026-11-29' };

describe('a reminder written at night is looked at again before it is sent', () => {
  it('is not sent when the task was completed in the meantime', () => {
    const done = { ...open, completedAt: new Date('2026-11-29T17:36:00Z'), status: { category: 'done', isReviewStatus: false } };
    for (const type of ['due_today', 'due_soon', 'grace_day', 'task_overdue', 'clock_in_reminder', 'stale_todo_escalation']) {
      expect(stillTrue(type, about, done, '2026-11-29', '2026-11-29')).toBeNull();
    }
  });
  it('"due today" is not sent on a later day', () => {
    expect(stillTrue('due_today', about, open, '2026-11-29', '2026-11-30')).toBeNull();
    expect(stillTrue('due_today', about, open, '2026-11-29', '2026-11-29')).toEqual(about);
  });
  it('an end date moved later, a hold, a review or a deleted task makes it wrong', () => {
    expect(stillTrue('task_overdue', about, { ...open, endKey: '2026-12-03' }, '2026-11-30', '2026-11-30')).toBeNull();
    expect(stillTrue('task_overdue', about, { ...open, onHoldSince: new Date() }, '2026-11-30', '2026-11-30')).toBeNull();
    expect(stillTrue('task_overdue', about, { ...open, status: { category: 'in_progress', isReviewStatus: true } }, '2026-11-30', '2026-11-30')).toBeNull();
    expect(stillTrue('task_overdue', about, null, '2026-11-30', '2026-11-30')).toBeNull();
  });
  it('a task that is still open is still chased', () => {
    expect(stillTrue('task_overdue', about, open, '2026-11-30', '2026-12-01')).toEqual(about);
  });
  it('"ends tomorrow" is worded for the day it is read, and dropped once that day has come', () => {
    const soon = { ...about, dueDate: '2026-12-01', dayLabel: 'on Tuesday' };
    const task = { ...open, endKey: '2026-12-01' };
    expect(stillTrue('due_soon', soon, task, '2026-11-29', '2026-11-30')).toMatchObject({ dayLabel: 'tomorrow' });
    expect(stillTrue('due_soon', soon, task, '2026-11-30', '2026-12-01')).toBeNull();
  });
  it('mails that are not about the state of a task go out as written', () => {
    const p = { taskId: 't1', taskTitle: 'Dates' };
    expect(stillTrue('task_assigned', p, null, '2026-11-29', '2026-11-30')).toBe(p);
    expect(stillTrue('work_digest', {}, null, '2026-11-29', '2026-11-30')).toBeNull();
  });
});

describe('the 8:00 AM queue', () => {
  afterEach(() => jest.useRealTimers());
  it('drops the "due today" mail of a task completed the night before (30 Nov 2026)', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-11-30T08:00:30+05:30'));
    const sent: string[] = [];
    const row = { id: 'n1', type: 'due_today', payload: about, createdAt: new Date('2026-11-29T22:52:11+05:30'), user: { email: 'asha@example.com', fullName: 'Asha K', isActive: true } };
    const prisma = {
      organizationSettings: { findFirst: async () => ({ timezone: 'Asia/Kolkata' }) },
      task: { findUnique: async () => ({ deletedAt: null, completedAt: new Date('2026-11-29T23:06:56+05:30'), onHoldSince: null, timerStartedAt: null, dueDate: new Date('2026-11-29T00:00:00Z'), heldDays: 0, status: { category: 'done', isReviewStatus: false } }) },
      notification: { findMany: async () => [row], update: async () => ({}), updateMany: async () => ({ count: 1 }), count: async () => 0 },
    };
    const mail = { send: async (to: string) => { sent.push(to); return true; } };
    const svc = new NotificationsService(prisma as any, mail as any, { get: () => 'https://pulse.example' } as any, {} as any);
    expect(await svc.flushHeldEmails()).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(0);
  });
});
