import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { IssuesService } from './issues.service';
import { ChecksService, type CheckResult } from './checks.service';
import { RouteStatsService } from './route-stats.service';
import { getState, setState } from './health-state';
import { WORK_START_MINUTE } from '../common/time.util';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The daily summary for admins: what broke, what is still open, what the checks say and what the assistant could not answer. It is only sent when
 * there is something to say, so it stays worth reading.
 */
@Injectable()
export class DigestService {
  private readonly logger = new Logger(DigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly issues: IssuesService,
    private readonly checks: ChecksService,
    private readonly stats: RouteStatsService,
  ) {}

  /** Called by the minute scheduler; sends at most once a day, from 9:30 in the morning (India time). */
  async runIfDue(): Promise<string> {
    const ist = new Date(Date.now() + 5.5 * 3_600_000);
    const today = ist.toISOString().slice(0, 10);
    if (ist.getUTCHours() * 60 + ist.getUTCMinutes() < WORK_START_MINUTE) return 'not yet';
    const last = await getState<{ day?: string }>(this.prisma, 'digest.last', {});
    if (last.day === today) return 'already sent today';
    const result = await this.send();
    await setState(this.prisma, 'digest.last', { day: today, sent: result.sent });
    return result.sent ? `sent to ${result.people}` : 'nothing to report';
  }

  /** Builds the summary; sends it when there is something in it (or when forced). */
  async send(force = false): Promise<{ sent: boolean; people: number; headline: string; summary: string }> {
    const since = new Date(Date.now() - 24 * 3_600_000);
    const [newIssues, back, openSerious, misses, perf, latest] = await Promise.all([
      this.prisma.systemIssue.findMany({ where: { firstSeenAt: { gte: since } }, orderBy: [{ usersAffected: 'desc' }, { occurrences: 'desc' }], take: 5, select: { title: true, severity: true, occurrences: true, usersAffected: true, aiSummary: true } }),
      this.prisma.systemIssue.count({ where: { regressed: true, status: 'new' } }),
      this.prisma.systemIssue.count({ where: { status: { in: ['new', 'investigating'] }, severity: { in: ['critical', 'high'] } } }),
      this.prisma.assistantInteraction.count({ where: { flagged: true, review: 'open' } }),
      this.stats.summary(24),
      this.checks.latest(),
    ]);
    const failing = ((latest?.results ?? []) as CheckResult[]).filter((r) => r.status === 'fail');
    const warning = ((latest?.results ?? []) as CheckResult[]).filter((r) => r.status === 'warn');
    const parts: string[] = [];
    if (newIssues.length) parts.push(`${plural(newIssues.length, 'new problem')} found in the last day: ${newIssues.map((i) => `${i.title} (${i.severity}, ${plural(i.usersAffected, 'person', 'people')})`).slice(0, 3).join('; ')}.`);
    if (back) parts.push(`${plural(back, 'fixed problem has', 'fixed problems have')} come back.`);
    if (openSerious) parts.push(`${plural(openSerious, 'serious problem')} still open.`);
    if (failing.length) parts.push(`Checks failing: ${failing.map((f) => f.label).join(', ')}.`);
    else if (warning.length) parts.push(`Checks with a warning: ${warning.map((f) => f.label).join(', ')}.`);
    if (misses) parts.push(`The assistant gave ${plural(misses, 'answer')} that could be better: review them in System health.`);
    if (perf.calls && perf.error_rate_pct >= 1) parts.push(`${perf.error_rate_pct}% of the day's ${perf.calls} server calls failed.`);
    const interesting = parts.length > 0;
    const headline = failing.length ? `${plural(failing.length, 'check')} failing` : openSerious ? `${plural(openSerious, 'serious problem')} open` : newIssues.length ? `${plural(newIssues.length, 'new problem')}` : misses ? `${plural(misses, 'assistant question')} to review` : 'all quiet';
    const summary = interesting ? parts.join(' ') : 'Everything is quiet: no new problems, all checks passing.';
    if (!interesting && !force) return { sent: false, people: 0, headline, summary };
    const people = await this.issues.adminIds();
    for (const id of people) await this.notifications.notify(id, 'system_digest', { headline, summary, link: '/admin/system-health' }, ['in_app', 'email']);
    this.logger.log(`System health summary sent to ${people.length}: ${headline}`);
    return { sent: true, people: people.length, headline, summary };
  }
}
