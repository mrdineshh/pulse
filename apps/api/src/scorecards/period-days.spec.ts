import { ScorecardsService } from './scorecards.service';

/** Found on 1 Dec 2026: a call dated 30 November was counted again in December, because the screen's period starts at midnight in India. */
const calls = [
  { id: 'c1', ownerId: 'A', detailsPending: false, customerName: 'Nov', callDate: new Date('2026-11-30T00:00:00Z'), durationMinutes: 30, createdAt: new Date('2026-11-30T14:00:00Z') },
  { id: 'c2', ownerId: 'A', detailsPending: false, customerName: 'Dec', callDate: new Date('2026-12-01T00:00:00Z'), durationMinutes: 30, createdAt: new Date('2026-12-01T05:00:00Z') },
  { id: 'c3', ownerId: 'A', detailsPending: false, customerName: 'DecEnd', callDate: new Date('2026-12-31T00:00:00Z'), durationMinutes: 30, createdAt: new Date('2026-12-31T05:00:00Z') },
  { id: 'c4', ownerId: 'A', detailsPending: false, customerName: 'Jan', callDate: new Date('2027-01-01T00:00:00Z'), durationMinutes: 30, createdAt: new Date('2027-01-01T05:00:00Z') },
];

async function callsIn(from: string, to: string) {
  const prisma = {
    scorecardConfig: { findFirst: async () => null },
    department: { findUnique: async () => ({ name: 'Projects' }) },
    user: { findMany: async () => [{ id: 'A', fullName: 'A', workCountry: 'IN', workState: 'KA' }] },
    task: { findMany: async () => [] },
    // answers like the database: only the calls whose date falls between the two days asked for
    customerCall: { findMany: async ({ where }: { where: { callDate: { gte: Date; lte: Date } } }) => calls.filter((c) => c.callDate >= where.callDate.gte && c.callDate <= where.callDate.lte) },
    workflowStatus: { findMany: async () => [] },
    activityLogEntry: { findMany: async () => [] },
    overtimeRequest: { findMany: async () => [] },
    callOvertimeRequest: { findMany: async () => [] },
    subtaskChangeRequest: { findMany: async () => [] },
    userLeave: { findMany: async () => [] },
  };
  const svc = new ScorecardsService(prisma as never, { getHolidayDateKeys: async () => new Set<string>() } as never);
  // exactly what the scorecard screen sends
  const card = (await svc.computeDepartmentScorecards('d', new Date(`${from}T00:00:00+05:30`), new Date(`${to}T23:59:59.999+05:30`))).get('A')!;
  return card.marks!.stats.calls;
}

describe('a call counts in the month written on it, once', () => {
  it('leaves the last day of the month before out', async () => {
    expect(await callsIn('2026-12-01', '2026-12-31')).toBe(2);
  });
  it('counts it in its own month', async () => {
    expect(await callsIn('2026-11-01', '2026-11-30')).toBe(1);
  });
  it('keeps one day to one day', async () => {
    expect(await callsIn('2026-12-01', '2026-12-01')).toBe(1);
  });
});
