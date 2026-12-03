import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { JobLockService } from '../common/job-lock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { HolidayCalendarsService } from '../holiday-calendars/holiday-calendars.service';
import { countBusinessDaysBetween, effectiveDueDate, GRACE_BUSINESS_DAYS, isBusinessDay, isOverdueOnBusinessDay } from '../common/business-days.util';
import { mailActionUrl, signMailAction } from '../common/mail-action-token';
import { getOrgTimezone } from '../common/time.util';
import { getOrgHolidays } from '@taskapp/shared-types';
import { MAIL_CLOSES_HOUR } from '../common/mail-window';

/**
 * Due-date monitoring (docs/10-OPEN-DECISIONS.md §I1). Every mail here goes to the task's owner only:
 *  - "Due soon": on the last working day before the due date, one mail that says the task is due tomorrow (or on Monday, after a weekend)
 *    and suggests hurrying up or asking the manager for more time.
 *  - "Due today": at 4:00 PM on the due day (never after 8:00 PM), one mail with buttons to mark it complete or move the date, so it can be done from the mail.
 *  - "Overdue": from the day after the due date, a mail every 2 days until it is finished, put on hold or its date is moved.
 *  - "Left on hold": a mail every 3 days (Organization Settings) while a task stays on hold.
 *  A task put on hold is neither due soon nor overdue, and work recorded afterwards for dates already over is never overdue.
 */
@Injectable()
export class OverdueEscalationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OverdueEscalationService.name);
  private timer?: ReturnType<typeof setInterval>;
  // Advisory lock key for this job (prevents multi-instance duplication).
  private readonly LOCK_KEY = 2_101_345_678;

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: JobLockService,
    private readonly notifications: NotificationsService,
    private readonly holidayCalendars: HolidayCalendarsService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    if (this.config.get<string>('RUN_INLINE_JOBS') === 'false') {
      this.logger.log('Inline jobs disabled. Overdue escalation runs via /internal/jobs/tick.');
      return;
    }
    const intervalMs = Number(this.config.get<string>('OVERDUE_CHECK_INTERVAL_MS') ?? 5 * 60_000);
    this.timer = setInterval(() => {
      this.runCheckWithLock().catch((err) => this.logger.error(`Overdue check failed: ${err.message}`, err.stack));
    }, intervalMs);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async runCheckWithLock() {
    return this.locks.runExclusive(this.LOCK_KEY, () => this.runCheck(), 'overdue-escalation');
  }

  /**
   * Tasks left On Hold too long: every N days (Organization Settings, default 3) the assignee and
   * whoever assigned the work get a nudge that names what it is waiting on.
   */
  async remindHeldTasks() {
    // like every other chasing mail, never on a weekend or holiday: it goes out on the next working day
    const { day } = await this.nowInfo();
    if (!isBusinessDay(new Date(`${day}T00:00:00Z`), getOrgHolidays())) return 0;
    const org = await this.prisma.organizationSettings.findFirst({ select: { onHoldReminderDays: true } });
    const days = org?.onHoldReminderDays ?? 3;
    const now = Date.now();
    const held = await this.prisma.task.findMany({
      where: { deletedAt: null, onHoldSince: { not: null } },
      select: { id: true, title: true, assigneeId: true, createdById: true, onHoldSince: true, onHoldRemindedAt: true, onHoldWaitingOn: true },
    });
    let reminded = 0;
    for (const t of held) {
      const last = (t.onHoldRemindedAt ?? t.onHoldSince)!.getTime();
      if (now - last < days * 24 * 60 * 60 * 1000) continue;
      const daysOnHold = Math.floor((now - t.onHoldSince!.getTime()) / (24 * 60 * 60 * 1000));
      const payload = { taskId: t.id, taskTitle: t.title, daysOnHold, waitingOn: t.onHoldWaitingOn };
      // the owner is the one who has to move it on: nobody else is mailed about a task that simply stays on hold
      if (t.assigneeId) await this.notifications.notify(t.assigneeId, 'task_on_hold', payload);
      await this.prisma.task.update({ where: { id: t.id }, data: { onHoldRemindedAt: new Date() } });
      reminded++;
    }
    return reminded;
  }

  private clock?: { at: number; day: string; hour: number };
  /** Today's date and the hour, on the organisation's clock. */
  private async nowInfo(): Promise<{ day: string; hour: number }> {
    if (!this.clock || Date.now() - this.clock.at > 30_000) {
      const tz = await getOrgTimezone(this.prisma);
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date())
        .reduce<Record<string, string>>((a, p) => ((a[p.type] = p.value), a), {});
      this.clock = { at: Date.now(), day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
    }
    return this.clock;
  }

  async runCheck() {
    await this.remindHeldTasks();
    const { day: todayKey, hour } = await this.nowInfo();
    const openTasks = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        dueDate: { not: null },
        assigneeId: { not: null },
        // paused work is neither due soon nor overdue, and neither is work that was recorded afterwards for dates already over
        onHoldSince: null,
        overdueWaived: false,
        // waiting for review, or for an answer to a request for more time, is nobody's fault: no reminders
        status: { category: { in: ['todo', 'in_progress'] }, isReviewStatus: false },
        subtaskChangeRequests: { none: { status: 'pending' } },
        assignee: { isActive: true },
      },
      include: { assignee: true },
    });

    const now = new Date();
    const origin = (this.config.get<string>('API_PUBLIC_URL') ?? this.config.get<string>('APP_BASE_URL') ?? this.config.get<string>('ALLOWED_ORIGIN') ?? '').split(/[,|]/)[0]?.trim() ?? '';
    const addDays = (key: string, n: number) => {
      const d = new Date(`${key}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    let reminded = 0;
    let escalated = 0;

    for (const task of openTasks) {
      if (!task.assignee || !task.dueDate) continue;
      const holidays = await this.holidayCalendars.getHolidayDateKeys(task.assignee.workCountry, task.assignee.workState);
      // judged against the end date moved later by the working days it waited On Hold
      const dueKey = effectiveDueDate(task.dueDate, task.heldDays, holidays).toISOString().slice(0, 10);

      // Earlier notifications for this task, so each (task, due date) pair is announced once and overdue mails keep their 2-day rhythm.
      const history = await this.prisma.activityLogEntry.findMany({
        where: { taskId: task.id, action: { in: ['due_soon_notified', 'overdue_escalated', 'due_today_nudged', 'overdue_reminded', 'grace_nudged'] } },
        select: { action: true, metadata: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      });
      const forThisDate = (h: { metadata: unknown }) => {
        const recorded = (h.metadata as { due_date?: string } | null)?.due_date;
        // Entries from before the due date was recorded count as "already sent" for any date.
        return recorded === undefined || recorded === dueKey;
      };
      const sentFor = (action: string) => history.some((h) => h.action === action && forThisDate(h));

      // ── Due soon: the last working day before the due date. The mail says when it is due, in words ──
      if (dueKey > todayKey && !sentFor('due_soon_notified')) {
        let before = addDays(dueKey, -1);
        for (let n = 0; n < 10 && !isBusinessDay(new Date(`${before}T00:00:00Z`), holidays); n++) before = addDays(before, -1);
        if (todayKey >= before) {
          const tomorrow = addDays(todayKey, 1) === dueKey;
          const weekday = WEEKDAYS[new Date(`${dueKey}T00:00:00Z`).getUTCDay()];
          await this.notifications.notify(task.assignee.id, 'due_soon', { taskId: task.id, taskTitle: task.title, dueDate: dueKey, dayLabel: tomorrow ? 'tomorrow' : `on ${weekday}` });
          await this.prisma.activityLogEntry.create({ data: { taskId: task.id, actorId: null, action: 'due_soon_notified', metadata: { due_date: dueKey } } });
          reminded++;
        }
      }

      // ── Due today, 4:00 PM: mark it complete or ask for more time, straight from the mail. Not after 8:00 PM: the mail could only go out the next day ──
      if (dueKey === todayKey && hour >= 16 && hour < MAIL_CLOSES_HOUR && !sentFor('due_today_nudged')) {
        const actions = origin
          ? [
              { label: 'Mark as complete', url: mailActionUrl(origin, 'complete', signMailAction({ taskId: task.id, userId: task.assignee.id, action: 'complete' })), tone: 'green' as const },
              { label: 'Ask for more time', url: mailActionUrl(origin, 'extend', signMailAction({ taskId: task.id, userId: task.assignee.id, action: 'extend' })), tone: 'amber' as const },
            ]
          : undefined;
        await this.notifications.notify(task.assignee.id, 'due_today', { taskId: task.id, taskTitle: task.title, dueDate: dueKey, actions });
        await this.prisma.activityLogEntry.create({ data: { taskId: task.id, actorId: null, action: 'due_today_nudged', metadata: { due_date: dueKey } } });
        reminded++;
      }

      // ── The day of grace (the first working day after the end date): people may have forgotten to mark it complete ──
      const effDueDate = effectiveDueDate(task.dueDate, task.heldDays, holidays);
      if ((task.graceDays ?? 1) > 0 && countBusinessDaysBetween(effDueDate, now, holidays) === GRACE_BUSINESS_DAYS && isBusinessDay(new Date(`${todayKey}T00:00:00Z`), holidays) && hour >= 10 && hour < MAIL_CLOSES_HOUR && !sentFor('grace_nudged')) {
        const actions = origin
          ? [{ label: 'Mark as complete', url: mailActionUrl(origin, 'complete', signMailAction({ taskId: task.id, userId: task.assignee.id, action: 'complete' })), tone: 'green' as const }]
          : undefined;
        await this.notifications.notify(task.assignee.id, 'grace_day', { taskId: task.id, taskTitle: task.title, dueDate: dueKey, actions });
        await this.prisma.activityLogEntry.create({ data: { taskId: task.id, actorId: null, action: 'grace_nudged', metadata: { due_date: dueKey } } });
        reminded++;
      }

      // ── Overdue: from the second working day after the due date (the first one is the day of grace), a mail every 2 days, until it is finished ──
      if (!isOverdueOnBusinessDay(effectiveDueDate(task.dueDate, task.heldDays, holidays), now, holidays, task.graceDays)) continue;
      if (!isBusinessDay(new Date(`${todayKey}T00:00:00Z`), holidays)) continue; // nobody is chased on a weekend or holiday
      const last = history.find((h) => (h.action === 'overdue_reminded' || h.action === 'overdue_escalated') && forThisDate(h));
      if (last && now.getTime() - last.createdAt.getTime() < 47 * 3_600_000) continue;
      await this.notifications.notify(task.assignee.id, 'task_overdue', { taskId: task.id, taskTitle: task.title, dueDate: dueKey, assigneeName: task.assignee.fullName });
      await this.prisma.activityLogEntry.create({ data: { taskId: task.id, actorId: null, action: 'overdue_reminded', metadata: { due_date: dueKey } } });
      escalated++;
    }

    if (reminded || escalated) this.logger.log(`Due-date check: ${reminded} reminder(s), ${escalated} overdue mail(s)`);
    return { reminded, escalated };
  }
}
