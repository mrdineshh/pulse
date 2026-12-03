import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { JobLockService } from '../common/job-lock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TasksService } from './tasks.service';
import { getOrgTimezone, WORK_END_MINUTE, WORK_START_MINUTE } from '../common/time.util';
import { effectiveDueDate } from '../common/business-days.util';
import { getOrgHolidays } from '@taskapp/shared-types';

/**
 * Server-side enforcement of work-timer rules, so they hold even when nobody has the app open
 * (laptop asleep, tab closed): pausing a run once it reaches its estimate, a 24h runaway cut-off, and stopping timers
 * whose assignee has been deactivated.
 *
 * Runs from POST /internal/jobs/tick (Cloud Scheduler) in production; the in-process interval is
 * only for local development (RUN_INLINE_JOBS=false disables it).
 */
@Injectable()
export class TimerSweeperService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TimerSweeperService.name);
  private timer?: ReturnType<typeof setInterval>;
  private readonly LOCK_KEY = 1_795_403_127;

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: JobLockService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
    private readonly tasks: TasksService,
  ) {}

  onModuleInit() {
    if (this.config.get<string>('RUN_INLINE_JOBS') === 'false') {
      this.logger.log('Inline jobs disabled. Timer sweeper runs via /internal/jobs/tick.');
      return;
    }
    const intervalMs = Number(this.config.get<string>('TIMER_SWEEPER_INTERVAL_MS') ?? 60 * 1_000);
    this.timer = setInterval(() => {
      this.runSweep().catch((err) =>
        this.logger.error('Timer sweep failed: ' + (err instanceof Error ? err.message : err), err?.stack),
      );
    }, intervalMs);
    this.logger.log(`Timer sweeper started (interval=${intervalMs}ms, max=${this.maxSessionMinutes}min)`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private get maxSessionMinutes(): number {
    return Number(this.config.get<string>('MAX_TIMER_SESSION_MINUTES') ?? 1440);
  }

  /** Minutes this person has worked today: what is logged since midnight plus the clock that is running now. */
  private async minutesWorkedToday(userId: string, todayStart: Date, runningSince: Date): Promise<number> {
    const logged = (await this.prisma.timeLog.aggregate({ where: { userId, loggedAt: { gte: todayStart } }, _sum: { minutes: true } }))._sum.minutes ?? 0;
    const running = Math.max(0, (Date.now() - Math.max(runningSince.getTime(), todayStart.getTime())) / 60_000);
    return logged + running;
  }

  async runSweep(): Promise<{ stopped: number; errors: number } | undefined> {
    return this.locks.runExclusive(this.LOCK_KEY, () => this.sweep(), 'timer-sweeper');
  }

  private async sweep(): Promise<{ stopped: number; errors: number }> {
    const maxMs = this.maxSessionMinutes * 60 * 1_000;
    const cutoff = new Date(Date.now() - maxMs);
    let stopped = 0;
    let errors = 0;

    // 1) Enforce per-task daily caps.
    const running = await this.prisma.task.findMany({
      where: { timerStartedAt: { not: null } },
      select: { id: true, title: true, assigneeId: true, timerStartedAt: true, deletedAt: true, assignee: { select: { isActive: true } } },
    });
    const IST_MS = 330 * 60_000;
    const istDay = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
    const todayStart = new Date(Date.parse(`${istDay(new Date())}T00:00:00Z`) - IST_MS);
    const DAILY_MAX_MINUTES = 12 * 60;
    for (const t of running) {
      try {
        if (t.deletedAt || (t.assignee && !t.assignee.isActive)) {
          // Archived task or deactivated assignee: the timer has no business still running.
          await this.tasks.stopTimerBySystem(t.id, 'Auto-logged: timer stopped (task archived or assignee deactivated)');
          stopped++;
        } else if ((await this.tasks.pauseTimerAtDayEnd(t.id)) !== null) {
          // 6:30 PM: the working day is over. The person is told, and clocks in again when they next come in.
          stopped++;
          if (t.assigneeId) await this.notifications.notify(t.assigneeId, 'day_end_paused', { taskId: t.id, taskTitle: t.title, reason: 'it was 6:30 PM, the end of the working day' }, ['in_app']);
        } else if (t.timerStartedAt && istDay(t.timerStartedAt) < istDay(new Date())) {
          // a clock still running at midnight is stopped: nobody works through the night by accident
          await this.tasks.stopTimerBySystem(t.id, 'Auto-logged: clock stopped at midnight');
          stopped++;
          if (t.assigneeId) await this.notifications.notify(t.assigneeId, 'day_end_paused', { taskId: t.id, taskTitle: t.title, reason: 'it was midnight' }, ['in_app']);
        } else if (t.assigneeId && t.timerStartedAt && (await this.minutesWorkedToday(t.assigneeId, todayStart, t.timerStartedAt)) >= DAILY_MAX_MINUTES) {
          // at most 12 hours of work a day: the clock stops and the person is told
          await this.tasks.stopTimerBySystem(t.id, 'Auto-logged: clock stopped after 12 hours of work today');
          stopped++;
          await this.notifications.notify(t.assigneeId, 'day_end_paused', { taskId: t.id, taskTitle: t.title, reason: 'you reached 12 hours of work today' }, ['in_app']);
        } else {
          await this.tasks.checkAndAutoPauseDailyCap(t.id);
        }
      } catch (err) {
        errors++;
        this.logger.error(`Timer check failed for task ${t.id}: ${err instanceof Error ? err.message : err}`);
      }
    }

    // the personal clocks of group projects follow the same rules
    try {
      stopped += await this.tasks.sweepMemberTimers();
    } catch (err) {
      errors++;
      this.logger.error(`Group project clocks failed: ${err instanceof Error ? err.message : err}`);
    }

    // 2) Safety net: any single session older than the maximum is cut off.
    const runaway = await this.prisma.task.findMany({
      where: { timerStartedAt: { not: null, lt: cutoff }, deletedAt: null },
      include: { assignee: { select: { id: true, fullName: true, managerId: true } } },
    });

    for (const task of runaway) {
      try {
        const elapsedMs = Date.now() - task.timerStartedAt!.getTime();
        const cappedMinutes = this.maxSessionMinutes;

        await this.prisma.timeLog.create({
          data: {
            taskId: task.id,
            userId: task.assigneeId ?? task.createdById,
            minutes: cappedMinutes,
            note: `[Auto-stopped] Session exceeded ${this.maxSessionMinutes}min limit. Elapsed: ${Math.round(elapsedMs / 60000)}min (wall-clock). Only ${cappedMinutes}min logged.`,
            loggedAt: new Date(),
          },
        });

        const totalResult = await this.prisma.timeLog.aggregate({
          where: { taskId: task.id },
          _sum: { minutes: true },
        });
        await this.prisma.task.update({
          where: { id: task.id },
          data: { timerStartedAt: null, totalLoggedMinutes: totalResult._sum.minutes ?? cappedMinutes },
        });

        await this.prisma.activityLogEntry.create({
          data: {
            taskId: task.id,
            actorId: null,
            action: 'timer_auto_stopped',
            metadata: {
              reason: 'max_session_exceeded',
              maxMinutes: this.maxSessionMinutes,
              elapsedMinutes: Math.round(elapsedMs / 60000),
              cappedMinutes,
            },
          },
        });

        if (task.assigneeId) {
          await this.notifications.notify(task.assigneeId, 'timer_auto_stopped', {
            taskId: task.id,
            taskTitle: task.title,
            maxHours: Math.round(this.maxSessionMinutes / 60),
            loggedMinutes: cappedMinutes,
          });
        }

        stopped++;
        this.logger.warn(`Auto-stopped runaway timer: task=${task.id} elapsed=${Math.round(elapsedMs / 60000)}min capped=${cappedMinutes}min`);
      } catch (err) {
        errors++;
        this.logger.error(`Failed to auto-stop timer for task ${task.id}: ${err instanceof Error ? err.message : err}`);
      }
    }

    // 3) Gentle reminders so nobody forgets to clock in or out.
    try {
      await this.sendClockReminders();
    } catch (err) {
      errors++;
      this.logger.error(`Clock reminders failed: ${err instanceof Error ? err.message : err}`);
    }

    if (stopped > 0 || errors > 0) {
      this.logger.log(`Timer sweep: stopped=${stopped} errors=${errors}`);
    }
    return { stopped, errors };
  }

  /**
   * Hours-per-day tasks only (day-based tasks have no clock). Office hours are Monday to Friday, 9:30 AM to 6:30 PM:
   *  - from 9:30 on a working day, an In Progress task whose clock is not running gets an in-app "clock in" notice
   *    (this is what greets people the morning after the clock was paused at 6:30 PM);
   *  - the 6:30 PM pause itself is done in sweep() above.
   * Each notice is sent at most once per task per day (remembered in the activity log).
   */
  private async sendClockReminders(): Promise<void> {
    const tz = await getOrgTimezone(this.prisma);
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(new Date())
      .reduce<Record<string, string>>((a, p) => ((a[p.type] = p.value), a), {});
    const dayKey = `${parts.year}-${parts.month}-${parts.day}`;
    if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return;
    const minutesOfDay = Number(parts.hour) * 60 + Number(parts.minute);
    const sinceMidnightMs = (minutesOfDay * 60 + Number(parts.second)) * 1000;
    const dayStart = new Date(Date.now() - sinceMidnightMs);
    const dayDate = new Date(dayKey + 'T00:00:00.000Z');

    const wantIn = minutesOfDay >= WORK_START_MINUTE && minutesOfDay < WORK_END_MINUTE - 60;
    if (!wantIn) return;

    const already = await this.prisma.activityLogEntry.findMany({
      where: { action: { in: ['clock_in_reminded', 'clock_out_reminded'] }, createdAt: { gte: dayStart } },
      select: { taskId: true, action: true, metadata: true },
    });
    const sent = new Set(already.map((a) => `${a.action}:${a.taskId}`));
    const sentToPerson = new Set(already.map((a) => `${a.action}:${a.taskId}:${(a.metadata as { userId?: string } | null)?.userId ?? ''}`));

    if (wantIn) {
      const tasks = await this.prisma.task.findMany({
        where: {
          deletedAt: null,
          estimateUnit: 'hours',
          timerStartedAt: null,
          assigneeId: { not: null },
          assignee: { isActive: true },
          startDate: { lte: dayDate },
          // (a group project has a clock for each person: see below)
          OR: [{ workMode: null }, { workMode: { not: 'group' } }],
          status: { category: 'in_progress', isReviewStatus: false, requiresHoldReason: false },
          timeLogs: { none: { loggedAt: { gte: dayStart } } },
        },
        select: { id: true, title: true, assigneeId: true, dueDate: true, heldDays: true },
        take: 500,
      });
      for (const t of tasks) {
        if (sent.has(`clock_in_reminded:${t.id}`)) continue;
        // a task past its end date is not asked to clock in, but its end date counts the working days it waited On Hold
        if (t.dueDate && effectiveDueDate(t.dueDate, t.heldDays, getOrgHolidays()).getTime() < dayDate.getTime()) continue;
        // nobody is asked to clock in on a public holiday of the region they work in
        if (!(await this.tasks.isWorkingMoment(t.assigneeId))) continue;
        await this.notifications.notify(t.assigneeId!, 'clock_in_reminder', { taskId: t.id, taskTitle: t.title });
        await this.prisma.activityLogEntry.create({ data: { taskId: t.id, actorId: null, action: 'clock_in_reminded', metadata: { day: dayKey } } });
      }

      // each person on a group project planned in hours who has not started their own clock today
      const members = await this.prisma.taskCollaborator.findMany({
        where: { status: 'accepted', timerStartedAt: null, user: { isActive: true }, task: { deletedAt: null, workMode: 'group', estimateUnit: 'hours', startDate: { lte: dayDate }, status: { category: 'in_progress', isReviewStatus: false, requiresHoldReason: false } } },
        select: { userId: true, task: { select: { id: true, title: true, dueDate: true, heldDays: true } } },
        take: 500,
      });
      for (const { userId, task: t } of members) {
        if (sentToPerson.has(`clock_in_reminded:${t.id}:${userId}`)) continue;
        if (t.dueDate && effectiveDueDate(t.dueDate, t.heldDays, getOrgHolidays()).getTime() < dayDate.getTime()) continue;
        if (await this.prisma.timeLog.findFirst({ where: { taskId: t.id, userId, loggedAt: { gte: dayStart } }, select: { id: true } })) continue;
        if (!(await this.tasks.isWorkingMoment(userId))) continue;
        await this.notifications.notifyOne(userId, 'clock_in_reminder', { taskId: t.id, taskTitle: t.title });
        await this.prisma.activityLogEntry.create({ data: { taskId: t.id, actorId: null, action: 'clock_in_reminded', metadata: { day: dayKey, userId } } });
      }
    }
  }
}
