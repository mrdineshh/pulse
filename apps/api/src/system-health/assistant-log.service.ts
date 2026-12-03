import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { bestMatches, normalise } from '../assistant/fuzzy';
import { OUTCOME_FIXABLE, OUTCOME_LABEL, type Classified, type Outcome, type TraceStep } from '../assistant/outcome';
import { scrub } from './scrub';
import { AliasesService } from './aliases.service';

export interface InteractionInput {
  userId: string;
  roleName: string;
  question: string;
  answer: string;
  classified: Classified;
  trace: TraceStep[];
  steps: number;
  turns: number;
  durationMs: number;
}

const KEEP_ALL_DAYS = 60;
const KEEP_REVIEWED_DAYS = 120;

/**
 * Every question put to the assistant, how it went, and why. A "no" always carries its reason. The ones an admin could improve are flagged
 * and wait for a decision (teach a name, add coverage, or leave them as they are when the answer was right).
 */
@Injectable()
export class AssistantLogService {
  private readonly logger = new Logger(AssistantLogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly aliases: AliasesService,
  ) {}

  /** Never throws and never makes the person wait. */
  record(i: InteractionInput): void {
    void this.save(i).catch((e) => this.logger.warn(`Could not log an assistant question: ${(e as Error).message}`));
  }

  private async save(i: InteractionInput) {
    const flagged = i.classified.flagged;
    await this.prisma.assistantInteraction.create({
      data: {
        userId: i.userId,
        roleName: i.roleName,
        question: scrub(i.question, 600).trim() || '(empty)',
        answer: scrub(i.answer, 1500),
        outcome: i.classified.outcome,
        reason: i.classified.reason ? scrub(i.classified.reason, 500) : null,
        flagged,
        review: flagged ? 'open' : 'none',
        trace: i.trace.slice(0, 20).map((t) => ({ name: t.name, ok: t.ok, status: t.status ?? null, note: t.note ? scrub(t.note, 160) : null })) as Prisma.InputJsonValue,
        steps: i.steps,
        turns: i.turns,
        durationMs: Math.round(i.durationMs),
      },
    });
  }

  /** Counts for the top of the page, over the last N days. */
  async summary(days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const [byOutcome, open, people, avg] = await Promise.all([
      this.prisma.assistantInteraction.groupBy({ by: ['outcome'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.assistantInteraction.count({ where: { flagged: true, review: 'open' } }),
      this.prisma.assistantInteraction.findMany({ where: { createdAt: { gte: since }, userId: { not: null } }, distinct: ['userId'], select: { userId: true } }),
      this.prisma.assistantInteraction.aggregate({ where: { createdAt: { gte: since } }, _avg: { durationMs: true } }),
    ]);
    const counts = Object.fromEntries(byOutcome.map((b) => [b.outcome, b._count._all])) as Record<string, number>;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const by = (...o: Outcome[]) => o.reduce((a, k) => a + (counts[k] ?? 0), 0);
    return {
      days,
      total,
      people: people.length,
      answered: by('answered'),
      declined_by_design: by('declined_access', 'declined_action', 'off_topic'),
      needs_a_look: by('not_found', 'declined_gap', 'clarify', 'error', 'slow'),
      open_to_review: open,
      average_seconds: Math.round(((avg._avg.durationMs ?? 0) / 1000) * 10) / 10,
      by_outcome: (Object.keys(OUTCOME_LABEL) as Outcome[]).map((o) => ({ outcome: o, label: OUTCOME_LABEL[o], count: counts[o] ?? 0, fixable: OUTCOME_FIXABLE[o] })),
    };
  }

  async list(q: { outcome?: string; review?: string; text?: string; days?: number; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(q.page) || 1);
    const pageSize = Math.min(Math.max(Number(q.pageSize) || 20, 5), 50);
    const where: Prisma.AssistantInteractionWhereInput = {
      ...(q.outcome === 'declined' ? { outcome: { in: ['declined_access', 'declined_action', 'off_topic', 'declined_gap', 'not_found'] } } : q.outcome === 'to_fix' ? { flagged: true } : q.outcome && q.outcome !== 'all' ? { outcome: q.outcome } : {}),
      ...(q.review && q.review !== 'all' ? { review: q.review } : {}),
      ...(q.days ? { createdAt: { gte: new Date(Date.now() - q.days * 86_400_000) } } : {}),
      ...(q.text ? { OR: [{ question: { contains: q.text, mode: 'insensitive' as const } }, { answer: { contains: q.text, mode: 'insensitive' as const } }, { reason: { contains: q.text, mode: 'insensitive' as const } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.assistantInteraction.count({ where }),
      this.prisma.assistantInteraction.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId).filter((x): x is string => !!x) } }, select: { id: true, fullName: true, avatarUrl: true } });
    const by = new Map(users.map((u) => [u.id, u]));
    const items = await Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        question: r.question,
        answer: r.answer,
        outcome: r.outcome,
        outcome_label: OUTCOME_LABEL[r.outcome as Outcome] ?? r.outcome,
        reason: r.reason,
        flagged: r.flagged,
        review: r.review,
        review_note: r.reviewNote,
        trace: (r.trace as unknown as { name: string; ok: boolean; status: string | null; note: string | null }[] | null) ?? [],
        steps: r.steps,
        turns: r.turns,
        duration_ms: r.durationMs,
        role_name: r.roleName,
        created_at: r.createdAt,
        user: r.userId ? by.get(r.userId) ?? null : null,
        suggestions: r.review === 'open' && (r.outcome === 'not_found' || r.outcome === 'clarify' || r.outcome === 'declined_gap') ? await this.suggestions(r.question) : [],
      })),
    );
    return { total, page, page_size: pageSize, items };
  }

  /** Departments and people the words of the question could mean, so an admin can teach with one click. */
  async suggestions(question: string) {
    const words = normalise(question).split(' ').filter((w) => w.length > 1);
    const grams = new Set<string>();
    for (let n = 1; n <= 3; n++) for (let i = 0; i + n <= words.length; i++) grams.add(words.slice(i, i + n).join(' '));
    const [depts, people] = await Promise.all([
      this.prisma.department.findMany({ select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { isActive: true }, select: { id: true, fullName: true }, take: 800 }),
    ]);
    const out: { kind: string; id: string; label: string; phrase: string; score: number }[] = [];
    const STOP = new Set(['the', 'team', 'how', 'is', 'my', 'what', 'who', 'are', 'for', 'and', 'tasks', 'task', 'show', 'give', 'me', 'of', 'in', 'on', 'performance', 'department']);
    for (const g of grams) {
      if (g.split(' ').every((w) => STOP.has(w))) continue;
      for (const m of bestMatches(g, depts, (d) => d.name, { threshold: 0.6, limit: 1 })) out.push({ kind: 'department', id: m.item.id, label: m.item.name, phrase: g, score: Math.round(m.score * 100) / 100 });
      for (const m of bestMatches(g, people, (p) => p.fullName, { threshold: 0.75, limit: 1 })) out.push({ kind: 'person', id: m.item.id, label: m.item.fullName, phrase: g, score: Math.round(m.score * 100) / 100 });
    }
    const best = new Map<string, (typeof out)[number]>();
    for (const o of out.sort((a, b) => b.score - a.score || b.phrase.length - a.phrase.length)) if (!best.has(`${o.kind}|${o.id}`)) best.set(`${o.kind}|${o.id}`, o);
    return [...best.values()].slice(0, 3);
  }

  private async mustBeFlagged(id: string) {
    const row = await this.prisma.assistantInteraction.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('That question is gone.');
    return row;
  }

  /** Teaches the assistant a name, closes this question and every other open one that used the same words. */
  async teach(id: string, input: { kind: string; alias: string; targetId: string }, adminId: string) {
    await this.mustBeFlagged(id);
    const alias = await this.aliases.create(input, adminId);
    const open = await this.prisma.assistantInteraction.findMany({ where: { flagged: true, review: 'open' }, select: { id: true, question: true } });
    const ids = open.filter((m) => m.id === id || ` ${normalise(m.question)} `.includes(` ${alias.alias} `)).map((m) => m.id);
    await this.prisma.assistantInteraction.updateMany({ where: { id: { in: ids } }, data: { review: 'taught', reviewById: adminId, reviewAt: new Date(), reviewNote: `Taught: "${alias.alias}" means ${alias.target_label}` } });
    return { alias, closed: ids.length };
  }

  /** "Leave as it is": the answer was right, or not worth fixing. */
  async review(id: string, adminId: string, review: 'left' | 'fixed' | 'open', note?: string) {
    const row = await this.mustBeFlagged(id);
    if (!row.flagged) throw new NotFoundException('That answer was fine: there is nothing to review.');
    await this.prisma.assistantInteraction.update({ where: { id }, data: { review, reviewById: review === 'open' ? null : adminId, reviewAt: review === 'open' ? null : new Date(), reviewNote: review === 'open' ? null : note?.slice(0, 300) ?? null } });
    return { success: true };
  }

  async housekeeping() {
    const all = await this.prisma.assistantInteraction.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_ALL_DAYS * 86_400_000) }, flagged: false } });
    const reviewed = await this.prisma.assistantInteraction.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_REVIEWED_DAYS * 86_400_000) }, review: { not: 'open' } } });
    return { interactions_purged: all.count + reviewed.count };
  }
}
