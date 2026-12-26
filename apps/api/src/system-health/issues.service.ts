import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { currentRelease, issueSink, type IssueReport } from './issue-sink';
import { baseSeverity, cleanContext, escalate, fingerprintOf, normaliseRoute, scrub, severityRank, titleOf, type Severity } from './scrub';

/** The only people who get the system health mails. */
export const SYSTEM_HEALTH_RECIPIENTS = ['sujeeth.k@econz.net'];

/** The same error is written at most this often per instance; the hits in between are counted and added with the next write. */
const SAME_ERROR_GAP_MS = 5_000;
/** A hard ceiling on database writes from error reports, so an error storm can never become a second problem. */
const MAX_WRITES_PER_MINUTE = 120;
/** An admin is told about the same issue at most this often. */
const ALERT_GAP_MS = 6 * 60 * 60 * 1000;
const EVENTS_KEPT_PER_ISSUE = 100;
const EVENT_DAYS = 60;

export interface IssueListQuery {
  status?: string;
  severity?: string;
  source?: string;
  q?: string;
  days?: number;
  page?: number;
  pageSize?: number;
}

/**
 * Records every problem, groups repeats into one issue, tells admins about the ones that matter, and notices when a fixed issue comes back.
 * Nothing here ever throws into the caller: monitoring must never be the thing that breaks the app.
 */
@Injectable()
export class IssuesService implements OnModuleInit {
  private readonly logger = new Logger(IssuesService.name);
  private readonly recent = new Map<string, { at: number; pending: number }>();
  private writesThisMinute = 0;
  private minuteStartedAt = Date.now();
  private dropped = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    issueSink.attach((r) => {
      void this.record(r);
    });
  }

  private flushTimer?: ReturnType<typeof setTimeout>;

  /** Repeats that arrived inside the gap are counted a moment later, even when nothing else arrives to carry them. */
  private scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      void this.flushPending();
    }, SAME_ERROR_GAP_MS + 500);
    this.flushTimer.unref?.();
  }

  private async flushPending() {
    for (const [fp, v] of [...this.recent.entries()]) {
      if (v.pending <= 0) continue;
      const add = v.pending;
      v.pending = 0;
      try {
        await this.prisma.systemIssue.update({ where: { fingerprint: fp }, data: { occurrences: { increment: add }, lastSeenAt: new Date() } });
      } catch {
        /* the issue was removed in the meantime */
      }
    }
  }

  /** How many reports were dropped by the safety ceiling since the app started (shown on the health page). */
  droppedReports() {
    return this.dropped;
  }

  async record(report: IssueReport): Promise<void> {
    try {
      const now = Date.now();
      if (now - this.minuteStartedAt > 60_000) {
        this.minuteStartedAt = now;
        this.writesThisMinute = 0;
      }
      const message = scrub(report.message, 1000) || 'Unknown error';
      const routeText = report.route ?? report.page;
      const route = routeText ? normaliseRoute(scrub(routeText, 200)) : null;
      const stack = report.stack ? scrub(report.stack, 6000) : null;
      const fp = fingerprintOf({ source: report.source, message, route, stack });

      const seen = this.recent.get(fp);
      if (seen && now - seen.at < SAME_ERROR_GAP_MS) {
        seen.pending++;
        this.scheduleFlush();
        return;
      }
      if (this.writesThisMinute >= MAX_WRITES_PER_MINUTE) {
        this.dropped++;
        return;
      }
      this.writesThisMinute++;
      const pending = seen?.pending ?? 0;
      this.recent.set(fp, { at: now, pending: 0 });
      if (this.recent.size > 5000) this.recent.clear();

      const release = report.release ?? currentRelease();
      const userId = report.userId ?? null;
      const eventData = {
        userId,
        roleName: report.roleName ?? null,
        page: report.page ? scrub(report.page, 300) : null,
        release,
        requestId: report.requestId ? scrub(report.requestId, 80) : null,
        statusCode: report.statusCode ?? null,
        durationMs: report.durationMs != null ? Math.round(report.durationMs) : null,
        message,
        stack,
        context: cleanContext(report.context) as Prisma.InputJsonValue | undefined,
      };

      const existing = await this.prisma.systemIssue.findUnique({ where: { fingerprint: fp } });
      if (!existing) {
        const severity = baseSeverity(report.source, report.statusCode, message);
        const created = await this.prisma.systemIssue.create({
          data: {
            fingerprint: fp,
            source: report.source,
            title: titleOf(report.source, message, route),
            route,
            severity,
            occurrences: 1 + pending,
            usersAffected: userId ? 1 : 0,
            release,
            sampleStack: stack,
            sampleContext: eventData.context,
            events: { create: eventData },
          },
        });
        await this.maybeAlert(created.id, { isNew: true });
        return;
      }

      let usersAffected = existing.usersAffected;
      if (userId) {
        const before = await this.prisma.systemIssueEvent.findFirst({ where: { issueId: existing.id, userId }, select: { id: true } });
        if (!before) usersAffected++;
      }
      const occurrences = existing.occurrences + 1 + pending;
      // a fixed issue that happens again (more than 5 minutes after it was marked fixed, so a request already in flight does not count) is back
      const regressed = existing.status === 'fixed' && !!existing.statusAt && now - existing.statusAt.getTime() > 5 * 60_000;
      const severity = escalate(baseSeverity(existing.source, report.statusCode, message), usersAffected, occurrences);
      await this.prisma.systemIssue.update({
        where: { id: existing.id },
        data: {
          occurrences,
          usersAffected,
          lastSeenAt: new Date(),
          release,
          severity: severityRank(severity) > severityRank(existing.severity) ? severity : existing.severity,
          ...(regressed ? { status: 'new', regressed: true, statusNote: null } : {}),
          events: { create: eventData },
        },
      });
      await this.maybeAlert(existing.id, { regressed, wasSeverity: existing.severity });
    } catch (e) {
      this.logger.warn(`Could not record an issue: ${(e as Error).message}`);
    }
  }

  /** Admins hear at once about a new serious problem, a fixed one that came back, or one that just became serious. */
  private async maybeAlert(issueId: string, why: { isNew?: boolean; regressed?: boolean; wasSeverity?: string }) {
    const issue = await this.prisma.systemIssue.findUnique({ where: { id: issueId } });
    if (!issue || issue.status === 'ignored') return;
    const serious = severityRank(issue.severity) >= severityRank('high');
    const becameSerious = !!why.wasSeverity && severityRank(why.wasSeverity) < severityRank('high') && serious;
    if (!serious || !(why.isNew || why.regressed || becameSerious)) return;
    // at most one mail about the same problem in 6 hours, also when it keeps coming and going (each return used to mail again)
    if (issue.alertedAt && Date.now() - issue.alertedAt.getTime() < ALERT_GAP_MS) return;
    await this.prisma.systemIssue.update({ where: { id: issue.id }, data: { alertedAt: new Date() } });
    for (const adminId of await this.adminIds()) {
      await this.notifications.notify(
        adminId,
        'system_issue',
        { title: issue.title, severity: issue.severity, count: issue.occurrences, users: issue.usersAffected, regressed: issue.regressed, source: issue.source, link: "/admin/system-health/issues", issueId: issue.id },
        ['in_app', 'email'],
      );
    }
  }

  /**
   * Who is told about system problems (the alert mail and the daily summary): only Sujeeth, as the owner asked on 2026-11-23, and no other admin.
   * To add someone later, add their sign-in email to SYSTEM_HEALTH_RECIPIENTS.
   */
  async adminIds(): Promise<string[]> {
    const rows = await this.prisma.user.findMany({
      where: { isActive: true, email: { in: SYSTEM_HEALTH_RECIPIENTS, mode: 'insensitive' } },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  // ---------------------------------------------------------------------------------------------- reading

  async list(q: IssueListQuery) {
    const page = Math.max(1, Number(q.page) || 1);
    const pageSize = Math.min(Math.max(Number(q.pageSize) || 25, 5), 100);
    const where: Prisma.SystemIssueWhereInput = {
      ...(q.status === 'open' ? { status: { in: ['new', 'investigating'] } } : q.status && q.status !== 'all' ? { status: q.status } : {}),
      ...(q.severity && q.severity !== 'all' ? { severity: q.severity } : {}),
      ...(q.source && q.source !== 'all' ? { source: q.source } : {}),
      ...(q.days ? { lastSeenAt: { gte: new Date(Date.now() - q.days * 86_400_000) } } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' as const } }, { route: { contains: q.q, mode: 'insensitive' as const } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.systemIssue.count({ where }),
      this.prisma.systemIssue.findMany({
        where,
        orderBy: [{ lastSeenAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, source: true, title: true, route: true, severity: true, status: true, occurrences: true, usersAffected: true, firstSeenAt: true, lastSeenAt: true, regressed: true, aiSummary: true, aiAnalyzedAt: true },
      }),
    ]);
    // the most serious first inside the page, then the newest
    rows.sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || b.lastSeenAt.getTime() - a.lastSeenAt.getTime());
    return { total, page, page_size: pageSize, issues: rows };
  }

  async detail(id: string) {
    const issue = await this.prisma.systemIssue.findUnique({ where: { id } });
    if (!issue) return null;
    const events = await this.prisma.systemIssueEvent.findMany({ where: { issueId: id }, orderBy: { occurredAt: 'desc' }, take: 25 });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(events.map((e) => e.userId).filter((u): u is string => !!u))] } }, select: { id: true, fullName: true, avatarUrl: true } });
    const byId = new Map(users.map((u) => [u.id, u]));
    // how it has trended: hits per day over the last 14 days (from the kept events)
    const since = new Date(Date.now() - 14 * 86_400_000);
    const perDay = await this.prisma.$queryRaw<{ day: Date; n: bigint }[]>`SELECT date_trunc('day', occurred_at) AS day, count(*) AS n FROM system_issue_events WHERE issue_id = ${id} AND occurred_at >= ${since} GROUP BY 1 ORDER BY 1`;
    return {
      issue,
      events: events.map((e) => ({ ...e, user: e.userId ? byId.get(e.userId) ?? null : null })),
      per_day: perDay.map((d) => ({ day: d.day.toISOString().slice(0, 10), count: Number(d.n) })),
      fix_prompt: this.fixPrompt(issue, events),
    };
  }

  /** Everything a developer (or Claude) needs to start fixing this issue, ready to paste. */
  fixPrompt(issue: { id: string; title: string; source: string; route: string | null; severity: string; occurrences: number; usersAffected: number; firstSeenAt: Date; lastSeenAt: Date; release: string | null; sampleStack: string | null; aiSummary: string | null; aiCause: string | null; aiSuggestion: string | null; aiFiles: unknown }, events: { page: string | null; message: string; statusCode: number | null; requestId: string | null }[]): string {
    const files = Array.isArray(issue.aiFiles) ? (issue.aiFiles as string[]) : [];
    const lines = [
      `Please investigate and fix this problem found by Pulse system health.`,
      ``,
      `Problem: ${issue.title}`,
      `Where: ${issue.source}${issue.route ? ` at ${issue.route}` : ''}`,
      `How serious: ${issue.severity}; happened ${issue.occurrences} times to ${issue.usersAffected} people between ${issue.firstSeenAt.toISOString()} and ${issue.lastSeenAt.toISOString()}${issue.release ? ` (release ${issue.release})` : ''}`,
      events[0]?.message ? `Latest message: ${events[0].message}` : '',
      events[0]?.requestId ? `Request id (search the logs for it): ${events[0].requestId}` : '',
      issue.aiSummary ? `\nAI analysis: ${issue.aiSummary}` : '',
      issue.aiCause ? `Likely cause: ${issue.aiCause}` : '',
      issue.aiSuggestion ? `Suggested fix: ${issue.aiSuggestion}` : '',
      files.length ? `Files to look at: ${files.join(', ')}` : '',
      issue.sampleStack ? `\nStack:\n${issue.sampleStack.slice(0, 2500)}` : '',
      ``,
      `Find the root cause, fix it for every case (not only this one), add a test, and tell me what you changed. Do not deploy until I say so.`,
    ];
    return lines.filter((l) => l !== '').join('\n');
  }

  async setStatus(id: string, userId: string, status: string, note?: string) {
    if (!['new', 'investigating', 'fixed', 'ignored'].includes(status)) throw new Error('Unknown status');
    return this.prisma.systemIssue.update({ where: { id }, data: { status, statusNote: note?.slice(0, 500) ?? null, statusById: userId, statusAt: new Date(), ...(status === 'fixed' ? { regressed: false } : {}) } });
  }

  /** The numbers on the overview: how things stand, and the last 14 days as a trend. */
  async overview() {
    const now = Date.now();
    const day = new Date(now - 86_400_000);
    const [open, critical, newToday, regressed, events24h, trend, top, bySource] = await Promise.all([
      this.prisma.systemIssue.count({ where: { status: { in: ['new', 'investigating'] } } }),
      this.prisma.systemIssue.count({ where: { status: { in: ['new', 'investigating'] }, severity: { in: ['critical', 'high'] } } }),
      this.prisma.systemIssue.count({ where: { firstSeenAt: { gte: day } } }),
      this.prisma.systemIssue.count({ where: { status: { in: ['new', 'investigating'] }, regressed: true } }),
      // who met a problem in the last day (newest first; a person is listed once, with their latest problem)
      this.prisma.systemIssueEvent.findMany({ where: { occurredAt: { gte: day }, userId: { not: null } }, orderBy: { occurredAt: 'desc' }, take: 500, select: { userId: true, occurredAt: true, issue: { select: { id: true, title: true, status: true } } } }),
      this.prisma.$queryRaw<{ day: Date; n: bigint }[]>`SELECT date_trunc('day', occurred_at) AS day, count(*) AS n FROM system_issue_events WHERE occurred_at >= ${new Date(now - 14 * 86_400_000)} GROUP BY 1 ORDER BY 1`,
      this.prisma.systemIssue.findMany({ where: { status: { in: ['new', 'investigating'] } }, orderBy: [{ usersAffected: 'desc' }, { occurrences: 'desc' }], take: 5, select: { id: true, title: true, severity: true, source: true, occurrences: true, usersAffected: true, lastSeenAt: true, regressed: true } }),
      this.prisma.systemIssue.groupBy({ by: ['source'], where: { status: { in: ['new', 'investigating'] } }, _count: { _all: true } }),
    ]);
    const perDay = new Map(trend.map((t) => [t.day.toISOString().slice(0, 10), Number(t.n)]));
    const days: { day: string; count: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now - i * 86_400_000).toISOString().slice(0, 10);
      days.push({ day: d, count: perDay.get(d) ?? 0 });
    }
    const affected = new Map<string, { user_id: string; times: number; last_at: Date; issue_id: string; issue_title: string; issue_status: string }>();
    for (const e of events24h) {
      const cur = affected.get(e.userId!);
      if (cur) cur.times++;
      else affected.set(e.userId!, { user_id: e.userId!, times: 1, last_at: e.occurredAt, issue_id: e.issue.id, issue_title: e.issue.title, issue_status: e.issue.status });
    }
    const people = await this.prisma.user.findMany({ where: { id: { in: [...affected.keys()] } }, select: { id: true, fullName: true, avatarUrl: true } });
    const personOf = new Map(people.map((p) => [p.id, p]));
    return {
      open,
      serious: critical,
      new_today: newToday,
      regressed,
      people_affected_24h: affected.size,
      people_affected: [...affected.values()].map((a) => ({ ...a, name: personOf.get(a.user_id)?.fullName ?? 'Someone who has left', avatar_url: personOf.get(a.user_id)?.avatarUrl ?? null })),
      trend: days,
      top,
      by_source: bySource.map((b) => ({ source: b.source, count: b._count._all })),
      reports_dropped: this.dropped,
    };
  }

  /** Old events and old settled issues are removed, so the tables stay small. */
  async housekeeping() {
    // a slow or lost-connection report of low weight that did not come back for two days closes itself, so the list holds only what still needs a look
    const closed = await this.prisma.systemIssue.updateMany({
      where: { status: 'new', severity: 'low', source: { in: ['slow', 'request'] }, occurrences: { lte: 2 }, lastSeenAt: { lt: new Date(Date.now() - 2 * 86_400_000) } },
      data: { status: 'fixed', statusAt: new Date(), statusNote: 'Closed by itself: a one-off slow or lost-connection report that did not come back for two days.' },
    });
    // a slow or lost-connection report that came back once after being fixed, of medium weight or less, and has been quiet for two days goes back
    // to fixed (it would otherwise stay "came back" for ever, as one slow answer on the day of a fix did); if it happens again it comes back again
    const settled = await this.prisma.systemIssue.updateMany({
      where: { status: 'new', regressed: true, severity: { in: ['low', 'medium'] }, source: { in: ['slow', 'request'] }, lastSeenAt: { lt: new Date(Date.now() - 2 * 86_400_000) } },
      data: { status: 'fixed', regressed: false, statusAt: new Date(), statusNote: 'Closed by itself: it came back once and then stayed quiet for two days.' },
    });
    // a few slow answers of any weight (the analysis may rate them high) that did not come back for five days were a one-off, such as a restart: they would
    // otherwise keep the "serious issues" check and the daily mail alarmed for ever; if it happens again it comes back again
    await this.prisma.systemIssue.updateMany({
      where: { status: 'new', source: 'slow', occurrences: { lte: 5 }, lastSeenAt: { lt: new Date(Date.now() - 5 * 86_400_000) } },
      data: { status: 'fixed', regressed: false, statusAt: new Date(), statusNote: 'Closed by itself: a few slow answers that did not come back for five days.' },
    });
    // a burst that used every database connection slot (a few failed calls in a few minutes) that did not come back for a day was a one-off
    await this.prisma.systemIssue.updateMany({
      where: { status: 'new', source: 'server', occurrences: { lte: 10 }, sampleStack: { contains: 'Too many database connections' }, lastSeenAt: { lt: new Date(Date.now() - 86_400_000) } },
      data: { status: 'fixed', regressed: false, statusAt: new Date(), statusNote: 'Closed by itself: a short burst that used every database connection and did not come back for a day.' },
    });
    const events = await this.prisma.systemIssueEvent.deleteMany({ where: { occurredAt: { lt: new Date(Date.now() - EVENT_DAYS * 86_400_000) } } });
    const trimmed = await this.prisma.$executeRaw`DELETE FROM system_issue_events WHERE id IN (SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY issue_id ORDER BY occurred_at DESC) AS rn FROM system_issue_events) x WHERE x.rn > ${EVENTS_KEPT_PER_ISSUE})`;
    const issues = await this.prisma.systemIssue.deleteMany({ where: { status: { in: ['fixed', 'ignored'] }, lastSeenAt: { lt: new Date(Date.now() - 120 * 86_400_000) } } });
    const stats = await this.prisma.systemRouteStat.deleteMany({ where: { hour: { lt: new Date(Date.now() - 30 * 86_400_000) } } });
    const runs = await this.prisma.systemCheckRun.deleteMany({ where: { startedAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } });
    const logged = await this.prisma.assistantInteraction.deleteMany({ where: { flagged: false, createdAt: { lt: new Date(Date.now() - 60 * 86_400_000) } } });
    const reviewed = await this.prisma.assistantInteraction.deleteMany({ where: { review: { notIn: ['open', 'none'] }, createdAt: { lt: new Date(Date.now() - 120 * 86_400_000) } } });
    return { one_off_closed: closed.count + settled.count, events_purged: events.count, events_trimmed: trimmed, issues_purged: issues.count, route_stats_purged: stats.count, check_runs_purged: runs.count, assistant_log_purged: logged.count + reviewed.count };
  }
}

export type { Severity };
export { normaliseRoute };
