import { Injectable } from '@nestjs/common';
import { getOrgHolidays } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { VertexClient } from '../assistant/vertex.client';
import { RouteStatsService } from './route-stats.service';
import { IssuesService } from './issues.service';
import { currentRelease, issueSink } from './issue-sink';
import { fingerprintOf } from './scrub';
import { getState, setState } from './health-state';

export type CheckStatus = 'pass' | 'warn' | 'fail';
export interface CheckResult {
  key: string;
  label: string;
  /** What this check proves, in plain words. */
  proves: string;
  status: CheckStatus;
  ms: number;
  detail: string;
}

type Trigger = 'schedule' | 'manual' | 'startup';

/**
 * Self-checks: small, fast tests of the things that must work (database, migrations, scheduled jobs, the assistant, email, holidays, error rate).
 * They run once after every update, then every 15 minutes, and on demand. They are always run from inside a request (the once-a-minute job call),
 * never from a timer: on Cloud Run an instance gets almost no processor time between requests, so a timer-run check timed out and reported working
 * things (the assistant, the database) as broken. A check that fails is tried once more before it counts; one that then fails becomes a critical
 * issue and an alert, and one that recovers closes its own issue.
 */
@Injectable()
export class ChecksService {
  private running = false;
  /** How long to wait before a failed check is tried again. */
  retryDelayMs = 3_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly vertex: VertexClient,
    private readonly stats: RouteStatsService,
    private readonly issues: IssuesService,
  ) {}

  /**
   * Called by the once-a-minute job. The first call after an update runs the checks straight away (marked as run after an update); after that they
   * run when the last run is 15 minutes old. Null means nothing was due.
   */
  async runDue() {
    const last = await this.latest();
    if (!last || last.release !== currentRelease()) return this.run('startup');
    if (Date.now() - new Date(last.started_at).getTime() < 14 * 60_000) return null;
    return this.run('schedule');
  }

  private async timed(key: string, label: string, proves: string, fn: () => Promise<{ status: CheckStatus; detail: string }>): Promise<CheckResult> {
    const t0 = Date.now();
    const once = async (): Promise<{ status: CheckStatus; detail: string }> => {
      try {
        return await Promise.race([fn(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('did not answer within 20 seconds')), 20_000).unref?.())]);
      } catch (e) {
        return { status: 'fail', detail: (e as Error).message.slice(0, 200) };
      }
    };
    let r = await once();
    // a momentary blip (a busy connection pool, a dropped call to the model) is not a broken system: try once more before saying it failed
    if (r.status === 'fail') {
      await new Promise((done) => setTimeout(done, this.retryDelayMs));
      r = await once();
    }
    return { key, label, proves, status: r.status, detail: r.detail, ms: Date.now() - t0 };
  }

  private async checks(trigger: Trigger, previous: CheckResult[] | null): Promise<CheckResult[]> {
    const prev = new Map((previous ?? []).map((r) => [r.key, r]));
    return Promise.all([
      this.timed('database', 'Database', 'The app can read from its database quickly.', async () => {
        const t0 = Date.now();
        await this.prisma.$queryRaw`SELECT 1`;
        const ms = Date.now() - t0;
        return ms > 1500 ? { status: 'warn', detail: `Answered, but slowly (${ms} ms).` } : { status: 'pass', detail: `Answered in ${ms} ms.` };
      }),
      this.timed('migrations', 'Database structure', 'Every database change shipped with this version has been applied.', async () => {
        const rows = await this.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL`;
        const pending = Number(rows[0]?.n ?? 0);
        return pending === 0 ? { status: 'pass', detail: 'All changes are applied.' } : { status: 'fail', detail: `${pending} database change${pending === 1 ? ' is' : 's are'} unfinished.` };
      }),
      this.timed('records', 'Tasks and people', 'The main tables answer a real query.', async () => {
        const [users, task] = await Promise.all([this.prisma.user.count({ where: { isActive: true } }), this.prisma.task.findFirst({ where: { deletedAt: null }, select: { id: true } })]);
        return { status: 'pass', detail: `${users} active people${task ? ', tasks readable' : ', no tasks yet'}.` };
      }),
      this.timed('jobs', 'Scheduled jobs', 'The once-a-minute background work (timers, reminders, escalations) is running.', async () => {
        if (process.env.RUN_INLINE_JOBS === 'false' && !process.env.K_REVISION) return { status: 'pass', detail: 'Not applicable on this machine.' };
        const beat = await getState<{ at?: string }>(this.prisma, 'jobs.lastTick', {});
        if (!beat.at) return { status: trigger === 'startup' ? 'pass' : 'warn', detail: trigger === 'startup' ? 'Just started: the first run is due within a minute.' : 'No run has been recorded yet.' };
        const age = Date.now() - Date.parse(beat.at);
        return age < 5 * 60_000 ? { status: 'pass', detail: `Last ran ${Math.max(1, Math.round(age / 60_000))} minute${age < 90_000 ? '' : 's'} ago.` } : { status: 'fail', detail: `Last ran ${Math.round(age / 60_000)} minutes ago: the scheduler may have stopped.` };
      }),
      this.timed('assistant', 'Assistant', 'The AI model that powers the assistant and the analysis here answers.', async () => {
        // the AI model is reached with the server's own identity: on a developer's machine without that access there is nothing to check, so it is not a problem
        if (!process.env.K_REVISION && !process.env.ASSISTANT_TOKEN_COMMAND && !process.env.ASSISTANT_GCP_PROJECT) return { status: 'pass', detail: 'Not applicable on this machine: the model is reached from the server.' };
        // the model is asked at most once every 6 hours (a manual run always asks), with no thinking and a one-word answer: about a tenth of a cent a day
        const old = prev.get('assistant');
        const last = await getState<{ at?: number }>(this.prisma, 'check.assistant', {});
        if (trigger === 'schedule' && old && old.status !== 'fail' && last.at && Date.now() - last.at < 6 * 60 * 60_000) return { status: old.status, detail: `${old.detail.replace(/ \(checked.*\)$/, '')} (checked earlier)` };
        const t0 = Date.now();
        const reply = await this.vertex.generate({ systemInstruction: 'Reply with the single word ok.', contents: [{ role: 'user', parts: [{ text: 'ping' }] }], purpose: 'check', thinkingBudget: 0, maxOutputTokens: 8 });
        await setState(this.prisma, 'check.assistant', { at: Date.now() });
        return reply.text.trim() ? { status: 'pass', detail: `The model answered in ${Math.round((Date.now() - t0) / 100) / 10} seconds.` } : { status: 'fail', detail: 'The model answered with nothing.' };
      }),
      this.timed('email', 'Outgoing email', 'Email is set up, so alerts and reminders can reach people.', async () => {
        const row = await this.prisma.integrationSetting.findUnique({ where: { key: 'smtp' }, select: { config: true, encryptedConfig: true } });
        const ok = !!row && (Object.keys((row.config as object) ?? {}).length > 0 || !!row.encryptedConfig);
        return ok ? { status: 'pass', detail: 'Email sending is set up.' } : { status: 'warn', detail: 'Email is not set up, so alerts reach people only inside the app.' };
      }),
      this.timed('holidays', 'Company holidays', 'The holiday calendar is loaded, so working days are counted correctly.', async () => {
        const n = getOrgHolidays().size;
        return n > 0 ? { status: 'pass', detail: `${n} holidays loaded.` } : { status: 'warn', detail: 'No holidays are loaded yet, so every weekday counts as a working day.' };
      }),
      this.timed('scoring', 'Scoring rules', 'The scoring rules can be read.', async () => {
        const cfg = await this.prisma.scorecardConfig.findFirst({ select: { id: true } });
        return { status: 'pass', detail: cfg ? 'Custom scoring rules found.' : 'Using the standard scoring rules.' };
      }),
      this.timed('activity_size', 'Activity history', 'The page-visit history (kept forever) is not growing faster than the database can comfortably hold.', async () => {
        const r = await this.prisma.$queryRaw<{ n: bigint; bytes: bigint; first: Date | null }[]>`SELECT count(*) AS n, pg_total_relation_size('user_activity') AS bytes, min(created_at) AS first FROM user_activity`;
        const n = Number(r[0]?.n ?? 0), mb = Math.round(Number(r[0]?.bytes ?? 0) / 1_048_576);
        const days = r[0]?.first ? Math.max(1, Math.round((Date.now() - r[0].first.getTime()) / 86_400_000)) : 1;
        const perMonthMb = Math.round((mb / days) * 30);
        const detail = `${n.toLocaleString('en-IN')} rows, ${mb} MB, about ${perMonthMb} MB more each month. Kept until an admin asks to clear it.`;
        return mb > 1024 ? { status: 'warn', detail: `${detail} It is over 1 GB: ask for the old rows to be cleared.` } : { status: 'pass', detail };
      }),
      this.timed('task_owners', 'Every task has an owner', 'No open task is left without a person doing it.', async () => {
        const n = await this.prisma.task.count({ where: { deletedAt: null, assigneeId: null, isGroup: false, status: { category: { in: ['todo', 'in_progress'] } } } });
        return n === 0 ? { status: 'pass', detail: 'Every open task has an owner.' } : { status: 'warn', detail: `${n} open task${n === 1 ? ' has' : 's have'} no owner: give ${n === 1 ? 'it' : 'each'} to a person (All Tasks, click the owner).` };
      }),
      this.timed('scoring_coverage', 'Scoring coverage', 'Every active employee is scored in a department. Managers, heads, Management, admins and Viewers are not scored.', async () => {
        const people = await this.prisma.user.findMany({ where: { isActive: true }, select: { fullName: true, roles: { select: { departmentOverride: true, role: { select: { name: true } } } } } });
        // an employee is scored in the departments where the Employee role is tied to that department; leaders and admins have their own view
        const covered = (p: (typeof people)[number]) => p.roles.some((r) => (r.role.name === 'Employee' && !!r.departmentOverride) || ['Manager', 'Head', 'Management', 'Admin', 'Viewer'].includes(r.role.name));
        const missed = people.filter((p) => !covered(p));
        if (missed.length === 0) return { status: 'pass', detail: `All ${people.length} active people are covered.` };
        const names = missed.slice(0, 5).map((p) => p.fullName).join(', ');
        return { status: 'warn', detail: `${missed.length} active ${missed.length === 1 ? 'person has' : 'people have'} no scorecard, so their work earns no marks: ${names}${missed.length > 5 ? ' and more' : ''}. Open Users and give them the Employee role in their department.` };
      }),
      this.timed('errors', 'Error rate', 'Very few calls to the server fail.', async () => {
        const { calls, errors } = await this.stats.recentErrors(60);
        if (calls < 20) return { status: 'pass', detail: `Only ${calls} calls this hour, nothing to judge.` };
        const pct = Math.round((errors / calls) * 1000) / 10;
        return pct >= 5 ? { status: 'fail', detail: `${pct}% of calls this hour failed (${errors} of ${calls}).` } : pct >= 1 ? { status: 'warn', detail: `${pct}% of calls this hour failed (${errors} of ${calls}).` } : { status: 'pass', detail: `${pct}% of ${calls} calls this hour failed.` };
      }),
      this.timed('open_issues', 'Serious open issues', 'No serious problem is waiting for someone to look at it.', async () => {
        const n = await this.prisma.systemIssue.count({ where: { status: 'new', severity: { in: ['critical', 'high'] }, source: { not: 'check' } } });
        return n === 0 ? { status: 'pass', detail: 'None waiting.' } : { status: 'warn', detail: `${n} serious issue${n === 1 ? ' is' : 's are'} still new.` };
      }),
    ]);
  }

  /** Runs every check, saves the run, and raises or closes issues for checks that changed. */
  async run(trigger: Trigger = 'manual') {
    if (this.running) return this.latest();
    this.running = true;
    try {
      const t0 = Date.now();
      const last = await this.prisma.systemCheckRun.findFirst({ orderBy: { startedAt: 'desc' } });
      const previous = (last?.results as unknown as CheckResult[] | undefined) ?? null;
      const results = await this.checks(trigger, previous);
      const ok = results.every((r) => r.status !== 'fail');
      const run = await this.prisma.systemCheckRun.create({ data: { trigger, durationMs: Date.now() - t0, ok, release: currentRelease(), results: results as never } });
      await this.reconcile(results, previous);
      return { id: run.id, started_at: run.startedAt, duration_ms: run.durationMs, ok, trigger, release: run.release, results };
    } finally {
      this.running = false;
    }
  }

  /** A check that just began failing becomes a critical issue; one that passes again closes its own issue. */
  private async reconcile(now: CheckResult[], previous: CheckResult[] | null) {
    const was = new Map((previous ?? []).map((r) => [r.key, r.status]));
    for (const r of now) {
      const route = `check:${r.key}`;
      const fp = fingerprintOf({ source: 'check', message: `Check failed: ${r.label}`, route });
      if (r.status === 'fail') {
        issueSink.report({ source: 'check', message: `Check failed: ${r.label}`, route, context: { detail: r.detail, proves: r.proves } });
      } else if (was.get(r.key) === 'fail') {
        await this.prisma.systemIssue.updateMany({ where: { fingerprint: fp, status: { in: ['new', 'investigating'] } }, data: { status: 'fixed', statusNote: 'Recovered by itself: the check passes again.', statusAt: new Date() } });
      }
    }
  }

  async latest() {
    const run = await this.prisma.systemCheckRun.findFirst({ orderBy: { startedAt: 'desc' } });
    return run ? { id: run.id, started_at: run.startedAt, duration_ms: run.durationMs, ok: run.ok, trigger: run.trigger, release: run.release, results: run.results as unknown as CheckResult[] } : null;
  }

  async history(limit = 20) {
    const runs = await this.prisma.systemCheckRun.findMany({ orderBy: { startedAt: 'desc' }, take: limit });
    return runs.map((r) => ({ id: r.id, started_at: r.startedAt, duration_ms: r.durationMs, ok: r.ok, trigger: r.trigger, release: r.release, failed: (r.results as unknown as CheckResult[]).filter((c) => c.status === 'fail').map((c) => c.label), warned: (r.results as unknown as CheckResult[]).filter((c) => c.status === 'warn').map((c) => c.label) }));
  }
}
