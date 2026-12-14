import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { IssuesService } from './issues.service';
import { ChecksService, type CheckResult } from './checks.service';
import { RouteStatsService } from './route-stats.service';
import { getState, setState } from './health-state';
import { WORK_START_MINUTE, getOrgTimezone } from '../common/time.util';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const compact = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));

type IssueRow = { id?: string; title: string; severity: string; occurrences: number; usersAffected: number; lastSeenAt: Date };
type Tone = 'green' | 'amber' | 'red';

export interface DigestFacts {
  newIssues: IssueRow[];
  back: IssueRow[];
  serious: IssueRow[];
  checks: CheckResult[];
  misses: number;
  calls: number;
  errors: number;
  errorRatePct: number;
  /** Formats a moment for the reader (organisation time zone). */
  when: (d: Date) => string;
}

/**
 * The words and the layout of the daily summary, worked out from the facts alone (no database), so it can be tested. The headline is taken
 * from the same list as the text: it says "all clear" only when there is nothing in the list.
 */
export function buildDigest(f: DigestFacts) {
  const failing = f.checks.filter((r) => r.status === 'fail');
  const warning = f.checks.filter((r) => r.status === 'warn');
  const passing = f.checks.filter((r) => r.status === 'pass').length;
  const badErrors = f.calls > 0 && f.errorRatePct >= 1;

  // what needs a look, most serious first; the first entry is the headline
  const items: { headline: string; sentence: string; tone: Tone }[] = [];
  if (failing.length) items.push({ headline: `${plural(failing.length, 'check')} failing`, sentence: `${plural(failing.length, 'check is', 'checks are')} failing: ${failing.map((c) => c.label).join(', ')}.`, tone: 'red' });
  if (f.serious.length) items.push({ headline: `${plural(f.serious.length, 'serious problem')} open`, sentence: `${plural(f.serious.length, 'serious problem is', 'serious problems are')} still open.`, tone: 'red' });
  if (badErrors) items.push({ headline: `${f.errorRatePct}% of calls failed`, sentence: `${f.errorRatePct}% of the day's ${f.calls} server calls failed.`, tone: 'red' });
  if (f.back.length) items.push({ headline: `${plural(f.back.length, 'problem')} came back`, sentence: `${plural(f.back.length, 'problem that was fixed has', 'problems that were fixed have')} come back in the last day.`, tone: 'amber' });
  if (f.newIssues.length) items.push({ headline: plural(f.newIssues.length, 'new problem'), sentence: `${plural(f.newIssues.length, 'new problem was', 'new problems were')} found in the last day.`, tone: 'amber' });
  if (warning.length) items.push({ headline: `${plural(warning.length, 'check')} with a warning`, sentence: `${plural(warning.length, 'check has', 'checks have')} a warning: ${warning.map((c) => c.label).join(', ')}.`, tone: 'amber' });
  if (f.misses) items.push({ headline: `${plural(f.misses, 'assistant answer')} to review`, sentence: `The assistant gave ${plural(f.misses, 'answer')} that could be better.`, tone: 'amber' });

  const quiet = items.length === 0;
  const tone: Tone = items.some((i) => i.tone === 'red') ? 'red' : quiet ? 'green' : 'amber';
  const headline = quiet ? 'all clear' : items[0].headline;
  const summary = quiet ? 'All checks are passing and nothing new went wrong in the last day.' : items.map((i) => i.sentence).join(' ');

  // the problem's own title may hold a colon ("Slow response: GET ..."): it is softened so the card splits title and details in the right place
  const issueLine = (i: IssueRow) => `• ${i.title.replace(/:\s+/g, ' · ')}: last seen ${f.when(i.lastSeenAt)} · ${plural(i.occurrences, 'time')} · ${plural(i.usersAffected, 'person', 'people')}`;
  const sections = [
    failing.length ? { heading: 'Checks failing', tone: 'red', lines: failing.map((c) => `• ${c.label}: ${c.detail}`) } : null,
    f.serious.length ? { heading: 'Serious and still open', tone: 'red', lines: f.serious.map(issueLine) } : null,
    f.back.length ? { heading: 'Came back', tone: 'amber', lines: f.back.map(issueLine) } : null,
    f.newIssues.length ? { heading: 'New in the last day', tone: 'amber', lines: f.newIssues.map(issueLine) } : null,
    warning.length ? { heading: 'Checks with a warning', tone: 'amber', lines: warning.map((c) => `• ${c.label}: ${c.detail}`) } : null,
  ].filter((s): s is { heading: string; tone: string; lines: string[] } => s !== null);

  const total = f.checks.length;
  // short labels, each with a line under it, so the four tiles are the same height
  const stats = [
    { label: 'Checks', value: total ? `${passing}/${total}` : '–', sub: failing.length ? `${failing.length} failing` : warning.length ? `${warning.length} with a warning` : 'all passing', tone: failing.length ? 'red' : warning.length ? 'amber' : 'green' },
    { label: 'Problems', value: String(f.serious.length + f.back.length + f.newIssues.length), sub: 'need a look', tone: f.serious.length ? 'red' : f.back.length + f.newIssues.length ? 'amber' : 'green' },
    { label: 'Server calls', value: compact(f.calls), sub: 'last 24 hours', tone: 'blue' },
    { label: 'Failed calls', value: String(f.errors), sub: `${f.calls ? f.errorRatePct : 0}% of calls`, tone: badErrors ? 'red' : f.errors ? 'amber' : 'green' },
  ];
  const next = quiet
    ? undefined
    : failing.length || f.serious.length
      ? 'Open System health and look at the red items first.'
      : 'Open System health, look at each problem, then mark it Fixed or Ignored so it stops showing here.';

  return { quiet, tone, headline, summary, sections, stats, next };
}

/**
 * The daily summary for admins: what broke, what came back, what the checks say and what the assistant could not answer. It is only sent when
 * there is something to say, so it stays worth reading (a day without a mail is a quiet day).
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
    const pick = { id: true, title: true, severity: true, occurrences: true, usersAffected: true, lastSeenAt: true } as const;
    const [newIssues, back, serious, misses, perf, latest, tz] = await Promise.all([
      this.prisma.systemIssue.findMany({ where: { firstSeenAt: { gte: since } }, orderBy: [{ usersAffected: 'desc' }, { occurrences: 'desc' }], take: 5, select: pick }),
      // "came back" means it came back in the last day; an older return is not news every morning (it stays on the System health page)
      this.prisma.systemIssue.findMany({ where: { regressed: true, status: 'new', lastSeenAt: { gte: since }, firstSeenAt: { lt: since } }, orderBy: { lastSeenAt: 'desc' }, take: 5, select: pick }),
      this.prisma.systemIssue.findMany({ where: { status: { in: ['new', 'investigating'] }, severity: { in: ['critical', 'high'] } }, orderBy: { lastSeenAt: 'desc' }, take: 5, select: pick }),
      this.prisma.assistantInteraction.count({ where: { flagged: true, review: 'open' } }),
      this.stats.summary(24),
      this.checks.latest(),
      getOrgTimezone(this.prisma),
    ]);
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
    // a serious problem is listed once, under serious, even when it is also new or came back
    const seriousIds = new Set(serious.map((i) => i.id));
    const d = buildDigest({
      newIssues: newIssues.filter((i) => !seriousIds.has(i.id)), back: back.filter((i) => !seriousIds.has(i.id)), serious, misses,
      checks: (latest?.results ?? []) as CheckResult[],
      calls: perf.calls, errors: perf.errors, errorRatePct: perf.error_rate_pct,
      when: (x) => fmt.format(x).replace(',', ''),
    });
    if (d.quiet && !force) return { sent: false, people: 0, headline: d.headline, summary: d.summary };
    const people = await this.issues.adminIds();
    const payload = { headline: d.headline, summary: d.summary, tone: d.tone, sections: d.sections, stats: d.stats, stacked: false, next: d.next, link: '/admin/system-health' };
    for (const id of people) await this.notifications.notify(id, 'system_digest', payload, ['in_app', 'email']);
    this.logger.log(`System health summary sent to ${people.length}: ${d.headline}`);
    return { sent: true, people: people.length, headline: d.headline, summary: d.summary };
  }
}
