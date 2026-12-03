import { TasksService } from './tasks.service';

/** Marks waiting for a manager must be answered by the end of the month: in the last 3 working days, and the first 5 days of the next month, deciders are told daily. */
function world(pending: { id: string; marksRequestedAt: Date | null }[], remembered: Record<string, unknown> = {}) {
  const state = new Map<string, unknown>(Object.entries(remembered));
  const sent: { to: string; type: string; payload: any }[] = [];
  const fake: any = {
    prisma: {
      organizationSettings: { findFirst: async () => ({ timezone: 'Asia/Kolkata' }) },
      systemHealthState: {
        findUnique: async ({ where }: any) => (state.has(where.key) ? { value: state.get(where.key) } : null),
        upsert: async ({ where, create }: any) => { state.set(where.key, create.value); },
      },
      task: { findMany: async () => pending.map((p) => ({ ...p, createdById: 'creator', assigneeId: 'owner', departmentId: 'd1' })) },
      user: { findMany: async () => [{ id: 'admin1' }] },
    },
    notifications: { notify: async (to: string, type: string, payload: any) => { sent.push({ to, type, payload }); } },
    reviewerIdsFor: async () => ['manager1', 'head1'],
  };
  const run = () => (TasksService.prototype as any).marksMonthEndNudge.call(fake);
  return { run, sent, state };
}

const at = (iso: string) => { jest.useFakeTimers(); jest.setSystemTime(new Date(iso)); };
afterEach(() => jest.useRealTimers());

describe('month-end marks decisions', () => {
  it('nothing is sent in the middle of the month', async () => {
    at('2026-11-10T05:00:00Z'); // 10:30 India time
    const w = world([{ id: 't1', marksRequestedAt: new Date('2026-11-05T00:00:00Z') }]);
    expect(await w.run()).toBe('outside the month-end days');
    expect(w.sent).toHaveLength(0);
  });

  it('in the last 3 working days every decider is told how many are waiting', async () => {
    at('2026-11-27T05:00:00Z'); // Friday: Friday and Monday 30th are the last working days
    const w = world([{ id: 't1', marksRequestedAt: new Date('2026-11-20T00:00:00Z') }, { id: 't2', marksRequestedAt: new Date('2026-11-24T00:00:00Z') }]);
    const r = await w.run();
    expect(r).toMatchObject({ notified: 2, waiting: 2, left_over: 0 });
    expect(w.sent.map((s) => s.to).sort()).toEqual(['head1', 'manager1']);
    expect(w.sent[0].type).toBe('marks_month_end');
    expect(w.sent[0].payload).toMatchObject({ count: 2, leftOver: false });
  });

  it('only once a day, and not before 9:30 in the morning', async () => {
    at('2026-11-27T03:45:00Z'); // 9:15 India time
    const early = world([{ id: 't1', marksRequestedAt: null }]);
    expect(await early.run()).toBe('not yet');
    at('2026-11-27T05:00:00Z');
    const w = world([{ id: 't1', marksRequestedAt: null }]);
    await w.run();
    expect(await w.run()).toBe('already told today');
    expect(w.sent).toHaveLength(2);
  });

  it('in the first days of the next month the deciders and the admins are told what was left over', async () => {
    at('2026-12-02T05:00:00Z');
    const w = world([{ id: 't1', marksRequestedAt: new Date('2026-11-20T00:00:00Z') }]);
    const r = await w.run();
    expect(r).toMatchObject({ waiting: 1, left_over: 1 });
    expect(w.sent.map((s) => s.to).sort()).toEqual(['admin1', 'head1', 'manager1']);
    expect(w.sent.every((s) => s.payload.leftOver === true && s.payload.old === 1)).toBe(true);
  });

  it('nothing waiting means nobody is told', async () => {
    at('2026-11-27T05:00:00Z');
    const w = world([]);
    expect(await w.run()).toBe('nothing waiting');
    expect(w.sent).toHaveLength(0);
  });
});
