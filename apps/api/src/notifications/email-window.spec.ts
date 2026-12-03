import { NotificationsService } from './notifications.service';

/** notify() and the overnight flush, with fake services: no mail may be sent outside 8:00 AM to 8:00 PM. */
function setup() {
  const sent: string[] = [];
  const updates: { id: string; data: Record<string, unknown> }[] = [];
  const rows: any[] = [];
  const user = { id: 'u1', email: 'asha@example.com', fullName: 'Asha K', isActive: true, pushToken: null };
  const prisma = {
    user: { findUnique: async () => user },
    notificationPreference: { findMany: async () => [] },
    task: { findUnique: async () => null },
    organizationSettings: { findFirst: async () => ({ timezone: 'Asia/Kolkata' }) },
    notification: {
      create: async ({ data }: any) => { const r = { id: `n${rows.length + 1}`, ...data, sentAt: null, scheduledFor: null, user }; rows.push(r); return r; },
      update: async ({ where, data }: any) => { updates.push({ id: where.id, data }); Object.assign(rows.find((r) => r.id === where.id) ?? {}, data); return {}; },
      findMany: async ({ where }: any) => rows.filter((r) => r.channel === 'email' && !r.sentAt && r.scheduledFor && r.scheduledFor <= where.scheduledFor.lte),
      count: async () => rows.filter((r) => r.channel === 'email' && !r.sentAt && r.scheduledFor).length,
    },
  };
  const mail = { send: async (to: string, subject: string) => { sent.push(`${to}|${subject}`); return true; } };
  const webPush = { sendToUser: async () => 0 };
  const svc = new NotificationsService(prisma as any, mail as any, {} as any, webPush as any, { get: () => 'https://pulse.example' } as any);
  return { svc, sent, updates, rows };
}

describe('emails wait for 8:00 AM to 8:00 PM', () => {
  afterEach(() => jest.useRealTimers());

  it('sends a mail straight away at 10:00 AM', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-11-05T10:00:00+05:30'));
    const { svc, sent, rows } = setup();
    await svc.notify('u1', 'due_today', { taskTitle: 'Report' }, ['email']);
    expect(sent).toHaveLength(1);
    expect(rows[0].scheduledFor).toBeNull();
  });

  it('holds a 5:30 AM mail instead of sending it, and releases it at 8:00 AM', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-11-05T05:30:00+05:30'));
    const { svc, sent, rows } = setup();
    await svc.notify('u1', 'due_today', { taskTitle: 'Report' }, ['email']);
    expect(sent).toHaveLength(0);
    expect(rows[0].scheduledFor.toISOString()).toBe(new Date('2026-11-05T08:00:00+05:30').toISOString());

    // still closed at 7:59: nothing goes out
    jest.setSystemTime(new Date('2026-11-05T07:59:00+05:30'));
    expect(await svc.flushHeldEmails()).toBe('closed');
    expect(sent).toHaveLength(0);

    // the window opens
    jest.setSystemTime(new Date('2026-11-05T08:00:30+05:30'));
    const result = await svc.flushHeldEmails();
    expect(result).toMatchObject({ sent: 1 });
    expect(sent).toHaveLength(1);
    // and it is never sent twice
    await svc.flushHeldEmails();
    expect(sent).toHaveLength(1);
  });

  it('holds an 8:30 PM mail until the next morning', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-11-05T20:30:00+05:30'));
    const { svc, sent, rows } = setup();
    await svc.notify('u1', 'task_overdue', { taskTitle: 'Report' }, ['email']);
    expect(sent).toHaveLength(0);
    expect(rows[0].scheduledFor.toISOString()).toBe(new Date('2026-11-06T08:00:00+05:30').toISOString());
  });
});
