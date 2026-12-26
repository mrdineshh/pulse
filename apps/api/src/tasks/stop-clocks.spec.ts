import { stopClocksOf } from './stop-clocks';

/** Found in the 24 Dec 2026 audit: deactivating or locking out a person cleared their running clock and threw the worked hours away. */
describe('stopClocksOf', () => {
  afterEach(() => jest.useRealTimers());

  it('banks the hours already worked for a running clock, and only once', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T13:00:00+05:30'));
    const logs: { minutes: number }[] = [];
    let timer: Date | null = new Date('2026-12-01T10:00:00+05:30');
    const prisma = {
      organizationSettings: { findFirst: async () => ({ timezone: 'Asia/Kolkata' }) },
      task: {
        findMany: async () => (timer ? [{ id: 't', timerStartedAt: timer, estimateUnit: 'hours' }] : []),
        updateMany: async () => { const had = !!timer; timer = null; return { count: had ? 1 : 0 }; },
        update: async () => ({}),
      },
      taskCollaborator: { findMany: async () => [] },
      timeLog: { create: async ({ data }: { data: { minutes: number } }) => { logs.push(data); }, aggregate: async () => ({ _sum: { minutes: logs.reduce((a, l) => a + l.minutes, 0) } }) },
    };
    expect(await stopClocksOf(prisma as never, 'u', 'x')).toBe(180);
    expect(await stopClocksOf(prisma as never, 'u', 'x')).toBe(0);
    expect(logs).toHaveLength(1);
  });
});
