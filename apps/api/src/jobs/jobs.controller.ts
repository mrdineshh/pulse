import { Controller, ForbiddenException, Headers, HttpCode, HttpStatus, Logger, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { Public } from '../common/decorators/public.decorator';
import { AccessService } from '../common/access.service';
import { ManagerSyncService } from '../common/manager-sync.service';
import { PrismaService } from '../prisma/prisma.service';
import { TimerSweeperService } from '../tasks/timer-sweeper.service';
import { TasksService } from '../tasks/tasks.service';
import { OverdueEscalationService } from '../sla/overdue-escalation.service';
import { SLAEscalationService } from '../sla/sla-escalation.service';
import { ReportAggregationService } from '../reports/report-aggregation.service';
import { HolidaySyncService } from '../holiday-calendars/holiday-sync.service';
import { ReportScheduleDeliveryService } from '../reports/report-schedule-delivery.service';
import { RemindersService } from '../reminders/reminders.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RouteStatsService } from '../system-health/route-stats.service';
import { TriageService } from '../system-health/triage.service';
import { ChecksService } from '../system-health/checks.service';
import { DigestService } from '../system-health/digest.service';
import { IssuesService } from '../system-health/issues.service';
import { issueSink } from '../system-health/issue-sink';
import { getState, setState } from '../system-health/health-state';

/**
 * Cloud Scheduler entry point. Cloud Run only gives a container CPU while it is serving a request
 * and may scale to zero, so in-process setInterval timers are unreliable there — work-timer caps,
 * overdue reminders, SLA escalations and scheduled reports must not depend on someone having the
 * app open. Cloud Scheduler calls this once a minute; each job is individually guarded by a
 * database advisory lock, so overlapping or concurrent ticks are harmless.
 *
 * Authenticated with a shared secret (JOBS_TOKEN) rather than a user JWT. If JOBS_TOKEN is not
 * configured the endpoint is disabled.
 */
@ApiExcludeController()
@Controller('internal/jobs')
export class JobsController {
  private readonly logger = new Logger(JobsController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly timers: TimerSweeperService,
    private readonly overdue: OverdueEscalationService,
    private readonly sla: SLAEscalationService,
    private readonly aggregation: ReportAggregationService,
    private readonly reportDelivery: ReportScheduleDeliveryService,
    private readonly holidaySync: HolidaySyncService,
    private readonly managerSync: ManagerSyncService,
    private readonly access: AccessService,
    private readonly reminders: RemindersService,
    private readonly notifications: NotificationsService,
    private readonly tasks: TasksService,
    private readonly routeStats: RouteStatsService,
    private readonly triage: TriageService,
    private readonly checks: ChecksService,
    private readonly digest: DigestService,
    private readonly issues: IssuesService,
  ) {}

  private assertToken(provided: string | undefined) {
    const expected = this.config.get<string>('JOBS_TOKEN');
    if (!expected || !provided) throw new ForbiddenException('Jobs endpoint is not enabled');
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ForbiddenException('Invalid jobs token');
  }

  @Public()
  @SkipThrottle()
  @Post('tick')
  @HttpCode(HttpStatus.OK)
  async tick(@Headers('x-jobs-token') token?: string) {
    this.assertToken(token);

    const results: Record<string, unknown> = {};
    const run = async (name: string, fn: () => Promise<unknown>) => {
      try {
        results[name] = (await fn()) ?? 'skipped (locked)';
      } catch (err) {
        this.logger.error(`Job "${name}" failed: ${(err as Error).message}`, (err as Error).stack);
        results[name] = { error: (err as Error).message };
        // a scheduled job that fails is written to the system health log (and an admin is told when it keeps failing)
        issueSink.report({ source: 'job', message: `Scheduled job "${name}" failed: ${(err as Error).message}`, stack: (err as Error).stack ?? null, route: `job:${name}` });
      }
    };

    await run('timers', () => this.timers.runSweep());
    await run('due-dates', () => this.overdue.runCheckWithLock());
    await run('sla', () => this.sla.runCheckWithLock());
    await run('reminders', () => this.reminders.runWithLock());
    await run('held-emails', () => this.notifications.flushHeldEmails());
    await run('report-delivery', () => this.reportDelivery.checkAndDeliver());
    await run('report-aggregates', () => this.aggregation.refreshIfStale());
    await run('holidays', async () => {
      // Once a day is plenty for a calendar that changes a few times a year; retry hourly while the
      // live feed is unreachable (the bundled snapshot keeps things working meanwhile).
      // kept in the database, so a restart or a second server copy does not fetch the feed again
      const last = await getState<{ at?: number; fromFeed?: boolean }>(this.prisma, 'jobs.holidays.last', {});
      const wait = last.fromFeed ? 24 * 60 * 60 * 1000 : 60 * 60 * 1000;
      if (last.at && Date.now() - last.at < wait) return 'skipped (synced recently)';
      await setState(this.prisma, 'jobs.holidays.last', { at: Date.now(), fromFeed: last.fromFeed ?? false });
      const result = await this.holidaySync.sync();
      await setState(this.prisma, 'jobs.holidays.last', { at: Date.now(), fromFeed: result.source === 'feed' });
      return result;
    });
    await run('estimates', async () => {
      // an hourly check that a days estimate always equals the working days from start to end
      const last = await getState<{ at?: number }>(this.prisma, 'jobs.estimates.last', {});
      if (last.at && Date.now() - last.at < 60 * 60 * 1000) return 'skipped (checked recently)';
      const result = await this.tasks.syncDaysEstimates();
      if (typeof result !== 'string') await setState(this.prisma, 'jobs.estimates.last', { at: Date.now() }); // a skipped run (holidays not loaded yet) is retried on the next tick
      return result;
    });
    await run('leave', () => this.tasks.leaveSweep());
    await run('hold-sweep', () => this.tasks.holdSweep());
    await run('hold-rule-catch-up', () => this.tasks.migrateHoldRule());
    await run('marks-month-end', () => this.tasks.marksMonthEndNudge());
    await run('access', () => this.access.reconcile());
    await run('reporting-lines', () => this.managerSync.sync());
    await run('housekeeping', () => this.housekeeping());
    // system health: heartbeat, route statistics, analysis of new issues, self-checks every 15 minutes, the daily summary
    await run('health-heartbeat', async () => {
      await setState(this.prisma, 'jobs.lastTick', { at: new Date().toISOString() });
      return 'recorded';
    });
    await run('health-stats', async () => ({ written: await this.routeStats.flush() }));
    await run('health-analysis', async () => {
      const last = await getState<{ at?: number }>(this.prisma, 'health.analysis.last', {});
      if (last.at && Date.now() - last.at < 10 * 60_000) return 'skipped (analysed recently)';
      await setState(this.prisma, 'health.analysis.last', { at: Date.now() });
      return this.triage.runBatch(5);
    });
    await run('health-checks', async () => {
      const r = await this.checks.runDue();
      return r ? { ok: r.ok, trigger: r.trigger } : 'skipped (checked recently)';
    });
    await run('health-digest', () => this.digest.runIfDue());
    await run('health-housekeeping', async () => {
      const last = await getState<{ day?: string }>(this.prisma, 'health.housekeeping.last', {});
      const today = new Date().toISOString().slice(0, 10);
      if (last.day === today) return 'skipped (done today)';
      await setState(this.prisma, 'health.housekeeping.last', { day: today });
      return this.issues.housekeeping();
    });
    return { ok: true, results };
  }

  /** Trims data that only matters while recent: read in-app notifications and old delivery rows. */
  private async housekeeping() {
    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const purged = await this.prisma.notification.deleteMany({ where: { createdAt: { lt: cutoff } } });
    const reminders = await this.prisma.reminderLog.deleteMany({ where: { sentAt: { lt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) } } });
    const aggregates = await this.prisma.reportAggregateCache.deleteMany({
      where: { periodDate: { lt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000) } },
    });
    // reminders about a task that has since been archived or deleted can no longer be acted on
    const dead = await this.prisma.$executeRaw`DELETE FROM notifications n USING tasks t WHERE t.id::text = n.payload->>'taskId' AND t.deleted_at IS NOT NULL AND n.type IN ('due_soon','due_today','task_overdue','clock_in_reminder','clock_out_reminder','task_on_hold','stale_todo_escalation') AND n.created_at < now() - interval '2 days'`;
    // notifications about a task that was removed for good (purged, or turned into a call) open nothing, so they go too
    const gone = await this.prisma.$executeRaw`DELETE FROM notifications n WHERE n.payload->>'taskId' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id::text = n.payload->>'taskId')`;
    return { notifications_purged: purged.count, gone_task_notifications_purged: gone, aggregates_purged: aggregates.count, reminders_purged: reminders.count, dead_reminders_purged: dead };
  }
}
