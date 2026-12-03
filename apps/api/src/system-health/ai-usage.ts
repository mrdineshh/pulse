import type { PrismaService } from '../prisma/prisma.service';
import { getState, setState } from './health-state';

export type AiPurpose = 'assistant' | 'analysis' | 'check';

/** Gemini 2.5 Flash on Vertex AI, US dollars per million tokens. Override with ASSISTANT_PRICE_IN and ASSISTANT_PRICE_OUT if the price list changes. */
export const PRICE_IN_PER_M = Number(process.env.ASSISTANT_PRICE_IN ?? 0.3);
export const PRICE_OUT_PER_M = Number(process.env.ASSISTANT_PRICE_OUT ?? 2.5);
/** Rupees per US dollar, used only to show the cost in rupees on the health page. Override with USD_TO_INR when the rate moves. */
export const USD_TO_INR = Number(process.env.USD_TO_INR ?? 88);
const inr = (usd: number) => Math.round(usd * USD_TO_INR * 100) / 100;

interface Bucket { calls: number; input: number; output: number }
interface MonthUsage { purposes: Record<string, Bucket>; days: Record<string, Bucket> }

const monthOf = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 7);
const dayOf = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const add = (b: Bucket | undefined, input: number, output: number): Bucket => ({ calls: (b?.calls ?? 0) + 1, input: (b?.input ?? 0) + input, output: (b?.output ?? 0) + output });
export const costOf = (input: number, output: number) => (input * PRICE_IN_PER_M + output * PRICE_OUT_PER_M) / 1_000_000;

/** Adds one model call to this month's tally (tokens in, tokens out including the model's thinking). Approximate by design: it never blocks or fails the call. */
export async function recordAiUsage(prisma: PrismaService, purpose: AiPurpose, input: number, output: number): Promise<void> {
  try {
    const now = new Date();
    const key = `ai.usage.${monthOf(now)}`;
    const cur = await getState<MonthUsage>(prisma, key, { purposes: {}, days: {} });
    cur.purposes[purpose] = add(cur.purposes[purpose], input, output);
    const day = dayOf(now);
    cur.days[day] = add(cur.days[day], input, output);
    await setState(prisma, key, cur);
  } catch {
    /* the meter must never get in the way */
  }
}

/** This month so far: by purpose and by day, with the estimated cost and what the whole month is heading for. */
export async function aiUsageSummary(prisma: PrismaService) {
  const now = new Date();
  const cur = await getState<MonthUsage>(prisma, `ai.usage.${monthOf(now)}`, { purposes: {}, days: {} });
  const row = (b: Bucket) => ({ calls: b.calls, input_tokens: b.input, output_tokens: b.output, cost_usd: Math.round(costOf(b.input, b.output) * 10000) / 10000, cost_inr: inr(costOf(b.input, b.output)) });
  const purposes = ['assistant', 'analysis', 'check'].map((p) => ({ purpose: p, ...row(cur.purposes[p] ?? { calls: 0, input: 0, output: 0 }) }));
  const total = purposes.reduce((s, p) => ({ calls: s.calls + p.calls, input_tokens: s.input_tokens + p.input_tokens, output_tokens: s.output_tokens + p.output_tokens, cost_usd: s.cost_usd + p.cost_usd, cost_inr: s.cost_inr + p.cost_inr }), { calls: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, cost_inr: 0 });
  const today = cur.days[dayOf(now)] ?? { calls: 0, input: 0, output: 0 };
  const dayOfMonth = Number(dayOf(now).slice(8, 10));
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const spent = Math.round(total.cost_usd * 10000) / 10000;
  // (never below what is already spent: late in the month, rounding to cents used to show less than the spend so far)
  const projected = Math.max(spent, Math.round((spent / Math.max(1, dayOfMonth)) * daysInMonth * 10000) / 10000);
  return {
    month: monthOf(now),
    prices_usd_per_million_tokens: { input: PRICE_IN_PER_M, output: PRICE_OUT_PER_M },
    by_purpose: purposes,
    total: { ...total, cost_usd: spent, cost_inr: inr(spent) },
    today: row(today),
    projected_month_usd: projected,
    usd_to_inr: USD_TO_INR,
    projected_month_inr: inr(projected),
  };
}
