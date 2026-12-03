import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { VertexClient } from '../assistant/vertex.client';
import { getState, setState } from './health-state';
import { severityRank } from './scrub';

/** At most this many analyses a day, so the cost can never run away. */
export const DAILY_ANALYSIS_LIMIT = 10;
/** An issue is analysed again when it has grown this many times since the last analysis. */
const REANALYSE_GROWTH = 5;

const analysisSchema = z.object({
  summary: z.string().min(10).max(600),
  likely_cause: z.string().min(5).max(700),
  suggested_fix: z.string().min(5).max(900),
  user_impact: z.string().min(5).max(400),
  severity: z.enum(['critical', 'high', 'medium', 'low']),
  confidence: z.enum(['high', 'medium', 'low']),
  files: z.array(z.string().max(160)).max(6).default([]),
});
export type Analysis = z.infer<typeof analysisSchema>;

const SYSTEM = `You are the on-call engineer for Pulse, a task and performance management web app (NestJS API with Prisma and PostgreSQL, React front end).
You are given one grouped error with its stack and a few sample events. Explain it for an admin who is not a developer, then give the developer what they need.
Answer with ONE JSON object and nothing else, with exactly these keys:
summary: one or two plain sentences: what is going wrong, as the person using the app would feel it.
likely_cause: the most probable technical cause, naming the function or file when the stack shows it. Say "unclear" if you cannot tell.
suggested_fix: the concrete change to make (one short paragraph). Never suggest changing data by hand.
user_impact: who is affected and what they cannot do.
severity: critical (app or data unusable for many), high (a feature broken for some), medium (annoying, workaround exists), low (cosmetic or a one-off).
confidence: high, medium or low, for the likely cause.
files: up to 5 source file paths worth opening (use src/... paths; in the compiled stack dist/src/x.js means apps/api/src/x.ts).
Never invent facts that are not in the evidence. Plain words, no emojis.`;

/** Pulls the JSON object out of a model reply (it may arrive inside a code fence). */
export function parseAnalysis(text: string): Analysis | null {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = analysisSchema.safeParse(JSON.parse(cleaned.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Source file a compiled path came from, so "Files to look at" always points at real files. */
export function sourcePath(p: string): string {
  return p.replace(/^.*?(?:dist\/)?src\//, 'src/').replace(/\.js$/, '.ts');
}

@Injectable()
export class TriageService {
  private readonly logger = new Logger(TriageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly vertex: VertexClient,
  ) {}

  /** What was analysed today and what is left (shown on the page). */
  async budget() {
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const s = await getState<{ day?: string; used?: number }>(this.prisma, 'ai.daily', {});
    const used = s.day === today ? s.used ?? 0 : 0;
    return { day: today, used, limit: DAILY_ANALYSIS_LIMIT, left: Math.max(0, DAILY_ANALYSIS_LIMIT - used) };
  }

  private async spend() {
    const b = await this.budget();
    await setState(this.prisma, 'ai.daily', { day: b.day, used: b.used + 1 });
  }

  /** Issues that deserve an analysis now: never analysed, or grown a lot since. Most serious and most felt first. */
  async candidates(limit: number) {
    const open = await this.prisma.systemIssue.findMany({ where: { status: { in: ['new', 'investigating'] } }, orderBy: [{ lastSeenAt: 'desc' }], take: 100 });
    return open
      .filter((i) => !i.aiAnalyzedAt || i.occurrences >= Math.max(i.aiAnalyzedCount, 1) * REANALYSE_GROWTH)
      // a quiet one-off (low or medium, seen once, nobody hurt twice) is not worth a paid analysis: it is explained on request with the button
      .filter((i) => i.aiAnalyzedAt || ['critical', 'high'].includes(i.severity) || i.occurrences >= 2 || i.regressed || i.usersAffected >= 2)
      .filter((i) => i.source !== 'check' || !i.aiAnalyzedAt) // a failed check is plain enough: analyse once
      .sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || b.usersAffected - a.usersAffected || b.occurrences - a.occurrences)
      .slice(0, limit);
  }

  /** The scheduled run: a few of the most important issues. */
  async runBatch(max = 5) {
    const b = await this.budget();
    if (b.left <= 0) return { analysed: 0, skipped: 'daily limit reached' };
    let analysed = 0;
    for (const issue of await this.candidates(Math.min(max, b.left))) {
      const r = await this.analyse(issue.id).catch(() => null);
      if (r) analysed++;
    }
    return { analysed };
  }

  /** Analyses one issue (the scheduled run and the "Analyse again" button both come here). Returns null when the model gave nothing usable. */
  async analyse(issueId: string, opts: { force?: boolean } = {}): Promise<Analysis | null> {
    const issue = await this.prisma.systemIssue.findUnique({ where: { id: issueId } });
    if (!issue) return null;
    const budget = await this.budget();
    if (budget.left <= 0 && !opts.force) throw new Error('The daily limit of analyses has been used. It resets tomorrow.');
    const events = await this.prisma.systemIssueEvent.findMany({ where: { issueId }, orderBy: { occurredAt: 'desc' }, take: 4 });
    const evidence = [
      `Source: ${issue.source}`,
      `Where: ${issue.route ?? 'unknown'}`,
      `Title: ${issue.title}`,
      `Happened ${issue.occurrences} times to ${issue.usersAffected} people, first ${issue.firstSeenAt.toISOString()}, last ${issue.lastSeenAt.toISOString()}, release ${issue.release ?? 'unknown'}`,
      issue.regressed ? 'It had been marked fixed and came back.' : '',
      issue.sampleContext ? `Context: ${JSON.stringify(issue.sampleContext).slice(0, 800)}` : '',
      issue.sampleStack ? `Stack:\n${issue.sampleStack.slice(0, 3000)}` : '',
      ...events.map((e, i) => `Sample ${i + 1}: page=${e.page ?? '-'} status=${e.statusCode ?? '-'} duration=${e.durationMs ?? '-'}ms message=${e.message.slice(0, 300)}`),
    ].filter(Boolean).join('\n');

    let analysis: Analysis | null = null;
    let error: string | null = null;
    for (let attempt = 0; attempt < 2 && !analysis; attempt++) {
      try {
        const reply = await this.vertex.generate({ systemInstruction: SYSTEM, contents: [{ role: 'user', parts: [{ text: `${evidence}\n\nReturn the JSON object now.` }] }], purpose: 'analysis', thinkingBudget: 512, maxOutputTokens: 1500 });
        analysis = parseAnalysis(reply.text);
        if (!analysis) error = 'The model reply was not in the expected format.';
      } catch (e) {
        error = (e as Error).message.slice(0, 200);
      }
    }
    await this.spend();
    if (!analysis) {
      await this.prisma.systemIssue.update({ where: { id: issueId }, data: { aiError: error, aiAnalyzedAt: new Date(), aiAnalyzedCount: issue.occurrences } });
      this.logger.warn(`Analysis of issue ${issueId} failed: ${error}`);
      return null;
    }
    await this.prisma.systemIssue.update({
      where: { id: issueId },
      data: {
        aiSummary: analysis.summary,
        aiCause: analysis.likely_cause,
        aiSuggestion: analysis.suggested_fix,
        aiImpact: analysis.user_impact,
        aiFiles: analysis.files.map(sourcePath),
        aiSeverity: analysis.severity,
        aiConfidence: analysis.confidence,
        aiAnalyzedAt: new Date(),
        aiAnalyzedCount: issue.occurrences,
        aiError: null,
        // the model may raise the severity when the evidence shows it matters more; it can never lower what the counts established
        ...(severityRank(analysis.severity) > severityRank(issue.severity) ? { severity: analysis.severity } : {}),
      },
    });
    return analysis;
  }
}
