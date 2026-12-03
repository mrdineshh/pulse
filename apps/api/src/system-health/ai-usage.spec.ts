import { aiUsageSummary, costOf, recordAiUsage } from './ai-usage';

function fakePrisma() {
  const rows = new Map<string, unknown>();
  return {
    systemHealthState: {
      findUnique: async ({ where }: { where: { key: string } }) => (rows.has(where.key) ? { value: rows.get(where.key) } : null),
      upsert: async ({ where, create }: { where: { key: string }; create: { value: unknown } }) => { rows.set(where.key, create.value); },
    },
  } as never;
}

describe('the AI cost meter', () => {
  it('prices tokens at the list price (0.30 in, 2.50 out per million)', () => {
    expect(costOf(1_000_000, 0)).toBeCloseTo(0.3, 6);
    expect(costOf(0, 1_000_000)).toBeCloseTo(2.5, 6);
    expect(costOf(2000, 2400)).toBeCloseTo(0.0066, 4);
  });

  it('adds up calls by purpose and shows this month, today and where the month is heading', async () => {
    const prisma = fakePrisma();
    await recordAiUsage(prisma, 'assistant', 12000, 600);
    await recordAiUsage(prisma, 'assistant', 12000, 400);
    await recordAiUsage(prisma, 'analysis', 2000, 900);
    await recordAiUsage(prisma, 'check', 20, 1);
    const s = await aiUsageSummary(prisma);
    expect(s.total.calls).toBe(4);
    expect(s.by_purpose.find((p) => p.purpose === 'assistant')).toMatchObject({ calls: 2, input_tokens: 24000, output_tokens: 1000 });
    expect(s.today.calls).toBe(4);
    expect(s.total.cost_usd).toBeCloseTo(costOf(26020, 1901), 3);
    expect(s.projected_month_usd).toBeGreaterThanOrEqual(s.total.cost_usd);
  });

  it('never throws when the database is not there', async () => {
    await expect(recordAiUsage({ systemHealthState: { findUnique: async () => { throw new Error('down'); } } } as never, 'check', 1, 1)).resolves.toBeUndefined();
  });
});
