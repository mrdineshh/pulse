import { mailActionsFor } from '../common/mail-action-token';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getOrgHolidays, MANDATORY_ALERT_TYPES, notificationCategoryOf } from '@taskapp/shared-types';
import type { NotificationChannel, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from './mail/mail.service';
import { getOrgTimezone } from '../common/time.util';
import { isMailTime, nextMailTime } from '../common/mail-window';
import { effectiveDueDate } from '../common/business-days.util';
import { factsFor, messageFor } from './messages';
import { startIsClosed } from '../tasks/past-entry.util';
import { needsTask, stillTrue, type HeldTask } from './held-mail';
import { renderEmailHtml, type EmailBars, type EmailChart, type EmailMeter, type EmailSection, type EmailStacked, type EmailStat } from './mail/mail-template';
import { PushService } from './push/push.service';
import { WebPushService } from './push/web-push.service';

type Payload = Record<string, unknown>;

/** Kinds that are never sent by email: the bell and the desktop alert are enough. */
export const NO_EMAIL_TYPES: ReadonlySet<string> = new Set([
  'effort_budget_exceeded', // past the time estimate
  'task_action_requested', // archive / delete / convert-to-call requests
  'task_action_decided',
  'past_entry_created', // work recorded for earlier dates
  'backdate_requested', // work further back than two weeks
  'backdate_decided',
  'subtask_change_request', // a request to change a subtask's owner or dates
  'subtask_change_decided',
  'kudos_received',
  'timer_auto_stopped', // a runaway timer was stopped
  'task_marks_requested', // marks waiting for a manager's decision
  'task_marks_decided',
  'request_reminder', // "remind them" on a waiting request
  'date_extended', // an owner used their one extension: higher roles are told in the app only
  'invite_unanswered',
  'request_taken_over',
  'leave_notice',
  'on_leave_hold',
  'request_escalated',
  'start_task_reminder', // in the app and as a desktop alert, never by email
]);

/**
 * Mails the system sends on its own (reminders, digests, summaries) go out between 8:00 AM and 8:00 PM only. A mail that follows
 * something a person just did (sending work for review, approving it, assigning a task, asking for time) is sent straight away, even at
 * night, because people do work late and the other person should hear about it.
 */
export function isSystemTimedMail(type: string, payload: Record<string, unknown>): boolean {
  switch (type) {
    case 'due_soon':
    case 'due_today':
    case 'grace_day':
    case 'sla_breach':
    case 'clock_in_reminder':
    case 'clock_out_reminder':
    case 'day_end_paused':
    case 'timer_auto_stopped':
    case 'effort_budget_exceeded':
    case 'work_digest':
    case 'review_digest':
    case 'weekly_summary':
    case 'week_warmup':
    case 'low_activity_reminder':
    case 'missing_details_reminder':
    case 'stale_todo_escalation':
    case 'stale_review_escalation':
    case 'one_task_reminder':
      return true;
    case 'task_overdue':
      return !payload.byPerson; // a manager marking an entry overdue is a person's action
    case 'task_on_hold':
      return !!payload.daysOnHold; // the "still on hold" reminder is the system's; putting a task on hold is a person's action
    default:
      return false;
  }
}

/** In-app + email + push notifications per docs/05-FEATURES.md §1.5, 02-DATA-MODEL.md §7. */
/** Notices about a task that everyone on a group project hears, when they are sent to its owner. */
const TEAM_NOTICES = new Set(['due_soon', 'due_today', 'grace_day', 'task_overdue', 'start_task_reminder', 'stale_todo_escalation', 'task_on_hold', 'status_changed', 'task_approved', 'review_changes_requested', 'task_marks_decided', 'date_extended', 'sla_breach']);

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly push: PushService,
    private readonly webPush: WebPushService,
    private readonly config: ConfigService,
  ) {}

  /**
   * A head of department can decide anything a manager can. When a head answers a request that was waiting for somebody else's manager,
   * that manager is told in the app (no mail) that it has been taken care of, so they do not have to act on it.
   */
  async tellManagerOfHeadDecision(opts: { requesterId: string | null | undefined; deciderId: string; what: string; decision: string; taskId?: string | null }): Promise<void> {
    try {
      if (!opts.requesterId || opts.requesterId === opts.deciderId) return;
      const [requester, decider] = await Promise.all([
        this.prisma.user.findUnique({ where: { id: opts.requesterId }, select: { managerId: true } }),
        this.prisma.user.findUnique({ where: { id: opts.deciderId }, select: { fullName: true, roles: { select: { role: { select: { name: true } } } } } }),
      ]);
      const managerId = requester?.managerId;
      if (!managerId || managerId === opts.deciderId || !decider) return;
      if (!decider.roles.some((r) => r.role.name === 'Head')) return;
      await this.notify(managerId, 'request_taken_over', { taskId: opts.taskId ?? undefined, taskTitle: opts.what, byName: decider.fullName, decision: opts.decision }, ['in_app']);
    } catch { /* telling the manager is a courtesy: it never stops the decision */ }
  }

  /** Link back into the app for the email body (the SPA's public origin). */
  private appUrl(payload: Payload): string | null {
    const origin = (this.config.get<string>('APP_BASE_URL') ?? this.config.get<string>('ALLOWED_ORIGIN') ?? '').split(/[,|]/)[0]?.trim();
    if (!origin) return null;
    if (typeof payload.link === 'string' && payload.link.startsWith('/')) return `${origin}${payload.link}`;
    return payload.taskId ? `${origin}/tasks/${payload.taskId}` : origin;
  }

  /** The same message as the plain-text email, laid out in the blue Pulse template. */
  private emailHtml(type: string, payload: Payload, recipientName: string): string {
    const link = this.appUrl(payload);
    const sections = Array.isArray(payload.sections) ? (payload.sections as EmailSection[]) : [];
    const message = messageFor(type, payload);
    const facts = sections.length > 0 || type === 'announcement' ? [] : factsFor(type, payload);
    const named = facts.find((f) => f.label === 'Task' || f.label === 'Customer')?.value;
    return renderEmailHtml({
      title: named && message.title.endsWith(`: ${named}`) ? message.title.slice(0, -(named.length + 2)) : message.title,
      preheader: message.body.split('\n')[0],
      greeting: `Hi ${recipientName},`,
      body: sections.length > 0 ? String(payload.summary ?? '') : message.body,
      facts,
      sections,
      chart: payload.chart && typeof payload.chart === 'object' ? (payload.chart as EmailChart) : undefined,
      stats: Array.isArray(payload.stats) ? (payload.stats as EmailStat[]) : undefined,
      bars: payload.bars && typeof payload.bars === 'object' ? (payload.bars as EmailBars) : undefined,
      stacked: payload.stacked && typeof payload.stacked === 'object' ? (payload.stacked as EmailStacked) : undefined,
      meter: payload.meter && typeof payload.meter === 'object' ? (payload.meter as EmailMeter) : undefined,
      button: link ? { label: message.button, url: link } : undefined,
      actions: Array.isArray(payload.actions) ? (payload.actions as { label: string; url: string; tone?: 'green' | 'amber' | 'blue' | 'red' }[]) : undefined,
      tag: message.tag,
    });
  }

  private emailBody(type: string, payload: Payload, recipientName: string): string {
    const link = this.appUrl(payload);
    const sections = Array.isArray(payload.sections) ? (payload.sections as EmailSection[]) : [];
    const message = messageFor(type, payload);
    return [
      `Hi ${recipientName},`,
      '',
      sections.length > 0 ? String(payload.summary ?? '') : message.body,
      sections.map((x) => `\n${x.heading}\n${x.lines.join('\n')}`).join('\n'),
      '',
      ...(sections.length > 0 || type === 'announcement' ? [] : factsFor(type, payload).map((f) => `${f.label}: ${f.value}`)),
      link ? `\nOpen in Pulse: ${link}` : '',
      '',
      'Pulse',
      'You can choose which e-mails you get in Settings, under Notifications.',
    ]
      .filter((line, i, all) => !(line === '' && all[i - 1] === ''))
      .join('\n');
  }

  /**
   * Fans a notification out to the user's enabled channels. Never throws: a failed email or push
   * must not fail (or roll back the response of) the task operation that triggered it, so every
   * channel is attempted independently and errors are logged.
   */
  async notify(
    userId: string,
    type: string,
    payload: Payload,
    channels: NotificationChannel[] = ['in_app', 'email'],
  ) {
    await this.notifyOne(userId, type, payload, channels);
    // a group project: what its owner is told about the task, everyone else on it is told too (never the person who did it)
    for (const other of await this.alsoOnProject(userId, type, payload)) {
      // (buttons inside a mail act as whoever they are signed for, so each person gets their own)
      const own = Array.isArray(payload.actions) ? ({ ...payload, actions: mailActionsFor(payload.actions as { url: string }[], other) } as Payload) : payload;
      await this.notifyOne(other, type, own, channels);
    }
  }

  private async alsoOnProject(userId: string, type: string, payload: Payload): Promise<string[]> {
    if (!TEAM_NOTICES.has(type) || typeof payload.taskId !== 'string') return [];
    try {
      const task = await this.prisma.task.findUnique({ where: { id: payload.taskId }, select: { workMode: true, assigneeId: true, collaborators: { where: { status: 'accepted' }, select: { userId: true } } } });
      if (!task || task.workMode !== 'group' || task.assigneeId !== userId) return [];
      return task.collaborators.map((c) => c.userId).filter((id) => id !== userId && id !== payload.actorId);
    } catch {
      return [];
    }
  }

  /** One notice to one person (notify also tells the rest of a group project). */
  async notifyOne(
    userId: string,
    type: string,
    payload: Payload,
    channels: NotificationChannel[] = ['in_app', 'email'],
  ) {
    try {
      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (!user || !user.isActive) return;

      // Push fires for the same event set as in-app/email once a device is registered
      // (docs/05-FEATURES.md §2.6) — callers don't need to opt in per-call, they just get it
      // automatically if (and only if) the user has ever registered a push token.
      const withPush = user.pushToken && !channels.includes('push') ? [...channels, 'push' as const] : channels;

      // Per-event, per-channel opt-out (docs/05-FEATURES.md §1.5): a stored, explicit disable
      // is the only thing that removes a channel here — absence of a row means enabled, so this
      // never has to special-case new notification types or channels that predate a user's
      // preference rows.
      // In-app is mandatory: everyone always gets it. Email and desktop alerts follow the person's own choices.
      // A few reminders (low score, missing details, work left waiting) are mandatory: they are always sent.
      const mandatory = (MANDATORY_ALERT_TYPES as string[]).includes(type);
      const disabled = mandatory
        ? []
        : await this.prisma.notificationPreference.findMany({
            where: { userId, type, channel: { in: ['email', 'push'] }, enabled: false },
            select: { channel: true },
          });
      const disabledChannels = new Set(disabled.map((d) => d.channel));
      const effectiveChannels = withPush.filter((c) => c === 'in_app' || !disabledChannels.has(c));
      if (!effectiveChannels.includes('in_app') && channels.includes('in_app')) effectiveChannels.unshift('in_app');
      // some kinds are never emailed
      if (NO_EMAIL_TYPES.has(type)) {
        const at = effectiveChannels.indexOf('email');
        if (at >= 0) effectiveChannels.splice(at, 1);
      }

      // A subtask is always named together with its task ("Task › Subtask") in subjects, mails and the bell.
      if (typeof payload.taskId === 'string' && typeof payload.taskTitle === 'string' && !payload.taskTitle.includes(' › ')) {
        const parent = await this.prisma.task.findUnique({ where: { id: payload.taskId }, select: { parentTask: { select: { title: true, isGroup: true } } } }).catch(() => null);
        if (parent?.parentTask && !parent.parentTask.isGroup) payload = { ...payload, taskTitle: `${parent.parentTask.title} › ${payload.taskTitle}`, isSubtask: true };
      }
      const subject = messageFor(type, payload).title;

      // The channels run side by side, and the save waits at most 1.5 s for them: a slow mail server must never freeze a button.
      // Whatever is still running carries on in the background.
      const deliver = async (channel: NotificationChannel) => {
        try {
          const notification = await this.prisma.notification.create({
            data: { userId, type, payload: payload as Prisma.InputJsonValue, channel },
          });
          this.forgetList(userId);

          if (channel === 'in_app') {
            // The alert on the person's desktop / phone browser, even when Pulse is not open.
            if (!disabledChannels.has('push')) await this.webPush.sendToUser(userId, this.pushContent(type, payload, subject, notification.id));
          } else if (channel === 'email') {
            // Emails go out between 8:00 AM and 8:00 PM only. At any other time it is held, and sent when the window opens.
            const timed = isSystemTimedMail(type, payload);
            const tz = await getOrgTimezone(this.prisma);
            const now = new Date();
            if (timed && !isMailTime(now, tz)) {
              await this.prisma.notification.update({ where: { id: notification.id }, data: { scheduledFor: nextMailTime(now, tz) } });
              return;
            }
            await this.deliverEmail(notification.id, user, type, payload, subject, !timed);
          } else if (channel === 'push' && user.pushToken) {
            await this.push.send(user.pushToken, subject, messageFor(type, payload).body);
            await this.prisma.notification.update({ where: { id: notification.id }, data: { sentAt: new Date() } });
          }
        } catch (err) {
          this.logger.warn(`Notification channel "${channel}" failed for ${type} → ${userId}: ${(err as Error).message}`);
        }
      };
      const all = Promise.all(effectiveChannels.map(deliver));
      await Promise.race([all, new Promise<void>((r) => setTimeout(r, 1500).unref?.())]);
    } catch (err) {
      this.logger.error(`notify(${type}) failed for user ${userId}: ${(err as Error).message}`);
    }
  }

  /**
   * Asks the owner of a new task or subtask to move it to In Progress when it starts. It goes out at once when the start date is today
   * (or already past), and otherwise the daily reminder job sends it on the start date. In the app and as a desktop alert only, never by
   * email, and only once per task.
   */
  async remindToStart(task: { id: string; title: string; assigneeId: string | null; startDate: Date | null; dueDate?: Date | null; enteredForPastDates?: boolean | null }): Promise<boolean> {
    try {
      if (!task.assigneeId || !task.startDate) return false;
      const tz = await getOrgTimezone(this.prisma);
      const key = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
      const startKey = key(task.startDate);
      const todayKey = key(new Date());
      // told at creation whatever the start date is; the reminder job only catches tasks made before this rule
      const sent = await this.prisma.reminderLog.findFirst({ where: { kind: 'start_task', subjectKey: task.id }, select: { id: true } });
      if (sent) return false;
      await this.prisma.reminderLog.create({ data: { kind: 'start_task', subjectKey: task.id, userId: task.assigneeId } });
      const [y, m, d] = startKey.split('-');
      const pastOver = startIsClosed(task, Date.parse(`${todayKey}T00:00:00Z`));
      await this.notify(task.assigneeId, 'start_task_reminder', { taskId: task.id, taskTitle: task.title, today: startKey === todayKey, future: startKey > todayKey, startDate: `${d}-${m}-${y}`, ...(pastOver ? { pastOver } : {}) }, ['in_app']);
      return true;
    } catch (err) {
      this.logger.warn(`Start reminder for task ${task.id} failed: ${(err as Error).message}`);
      return false;
    }
  }

  private async deliverEmail(notificationId: string, user: { email: string; fullName: string }, type: string, payload: Payload, subject: string, ignoreWindow = false) {
    const firstName = user.fullName.split(' ')[0] || user.fullName;
    const sent = await this.mail.send(user.email, subject, this.emailBody(type, payload, firstName), [], { html: this.emailHtml(type, payload, firstName), ignoreWindow });
    // sentAt means the mail server accepted it — not set when SMTP is unconfigured or the send failed.
    if (sent) await this.prisma.notification.update({ where: { id: notificationId }, data: { sentAt: new Date() } });
  }

  /**
   * Sends the emails that were held overnight. It runs every minute and does nothing until the window is open, so they go out from 8:00 AM.
   * A held mail is only tried once: it is released from the queue whether or not the mail server accepted it.
   */
  async flushHeldEmails(): Promise<{ sent: number; waiting: number } | 'closed'> {
    const tz = await getOrgTimezone(this.prisma);
    const now = new Date();
    if (!isMailTime(now, tz)) return 'closed';
    const due = await this.prisma.notification.findMany({
      where: { channel: 'email', sentAt: null, scheduledFor: { not: null, lte: now } },
      orderBy: { scheduledFor: 'asc' },
      take: 300,
      include: { user: true },
    });
    let sent = 0;
    const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    for (const n of due) {
      try {
        // released first: a crash mid-send must never send the same mail twice
        await this.prisma.notification.update({ where: { id: n.id }, data: { scheduledFor: null } });
        if (!n.user.isActive) continue;
        const written = (n.payload ?? {}) as Payload;
        // a reminder written last night is only sent if it is still true this morning
        const payload = stillTrue(n.type, written, needsTask(n.type, written) ? await this.heldTask(String(written.taskId)) : null, dayKey(n.createdAt ?? now), dayKey(now));
        if (!payload) continue;
        await this.deliverEmail(n.id, n.user, n.type, payload, messageFor(n.type, payload).title, false);
        sent++;
      } catch (err) {
        this.logger.warn(`Held email ${n.id} failed: ${(err as Error).message}`);
      }
    }
    const waiting = await this.prisma.notification.count({ where: { channel: 'email', sentAt: null, scheduledFor: { not: null } } });
    return { sent, waiting };
  }

  /** The task a held reminder speaks about, as it stands now. */
  private async heldTask(id: string): Promise<HeldTask | null> {
    const task = await this.prisma.task.findUnique({
      where: { id },
      select: { deletedAt: true, completedAt: true, onHoldSince: true, timerStartedAt: true, dueDate: true, heldDays: true, status: { select: { category: true, isReviewStatus: true } } },
    });
    if (!task) return null;
    const endKey = task.dueDate ? effectiveDueDate(task.dueDate, task.heldDays, getOrgHolidays()).toISOString().slice(0, 10) : null;
    return { ...task, endKey };
  }

  /** What the browser alert says. Clicking it opens the notification in full. */
  private pushContent(type: string, payload: Payload, subject: string, notificationId: string) {
    const announcement = type === 'announcement';
    return {
      title: announcement ? String(payload.title ?? 'Message from your admin') : subject,
      // just the subject: the full text opens in Pulse when the alert is clicked
      body: 'Click to read it in Pulse.',
      url: `/notifications?open=${notificationId}`,
      tag: notificationId,
    };
  }

  /** The in-app page a notification points at, if any. */
  private targetOf(payload: Payload): string | null {
    if (typeof payload.link === 'string' && payload.link.startsWith('/')) return payload.link;
    if (payload.taskId) return `/tasks/${payload.taskId}`;
    if (payload.callId) return `/tasks?view=calls&call=${payload.callId}`;
    return null;
  }

  /** A stored notification plus everything needed to read it in full. */
  private present<T extends { type: string; payload: Prisma.JsonValue }>(row: T) {
    const payload = (row.payload ?? {}) as Payload;
    const announcement = row.type === 'announcement';
    const message = messageFor(row.type, payload);
    return {
      ...row,
      title: message.title,
      body: announcement ? String(payload.message ?? '') : message.body,
      link: this.targetOf(payload),
      category: notificationCategoryOf(row.type),
      facts: factsFor(row.type, payload),
    };
  }

  /**
   * An admin's message to a chosen group of people (everyone, whole departments, or named people). Goes through the
   * normal delivery path, so each person's own notification preferences still apply. Returns how many people it reached.
   */
  async broadcast(
    sender: { id: string; name: string },
    input: { title: string; message: string; link?: string; everyone?: boolean; departmentIds?: string[]; userIds?: string[]; email?: boolean },
  ) {
    const where: Prisma.UserWhereInput = { isActive: true };
    if (!input.everyone) {
      const ors: Prisma.UserWhereInput[] = [];
      if (input.userIds?.length) ors.push({ id: { in: input.userIds } });
      if (input.departmentIds?.length) ors.push({ primaryDepartmentId: { in: input.departmentIds } }, { departments: { some: { departmentId: { in: input.departmentIds } } } });
      if (ors.length === 0) return { sent: 0 };
      where.OR = ors;
    }
    const people = await this.prisma.user.findMany({ where, select: { id: true } });
    const channels: NotificationChannel[] = input.email ? ['in_app', 'email'] : ['in_app'];
    for (const p of people) {
      await this.notify(p.id, 'announcement', { title: input.title, message: input.message, link: input.link, senderName: sender.name, senderId: sender.id }, channels);
    }
    return { sent: people.length };
  }

  // Notification bell (docs/10-OPEN-DECISIONS.md §M9) — a fixed 30-day window rather than
  // pagination, since the bell is meant to show "what's recent," not be a full archive browser.
  // Only the in-app rows are listed: the email/push rows of the same event exist for delivery
  // bookkeeping and would otherwise show up as duplicates of every notification.
  /**
   * The bell asks every few seconds from every open tab. The answer is kept for 5 seconds per person (and a question already being
   * answered is shared), and forgotten the moment anything about that person's notifications changes. This keeps this small, frequent
   * question from queueing for a database connection behind heavy pages.
   */
  private readonly listCache = new Map<string, { at: number; value: Promise<Awaited<ReturnType<NotificationsService['listFresh']>>> }>();

  async list(userId: string, unreadOnly: boolean) {
    const key = `${userId}:${unreadOnly ? 'u' : 'a'}`;
    const hit = this.listCache.get(key);
    if (hit && Date.now() - hit.at < 5_000) return hit.value;
    const value = this.listFresh(userId, unreadOnly);
    this.listCache.set(key, { at: Date.now(), value });
    // a failed answer must never be remembered
    value.catch(() => { if (this.listCache.get(key)?.value === value) this.listCache.delete(key); });
    if (this.listCache.size > 500) for (const [k, v] of this.listCache) if (Date.now() - v.at >= 5_000) this.listCache.delete(k);
    return value;
  }

  private forgetList(userId: string) {
    this.listCache.delete(`${userId}:u`);
    this.listCache.delete(`${userId}:a`);
  }

  /** The uncached list; use list(). */
  async listFresh(userId: string, unreadOnly: boolean) {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.notification.findMany({
      where: { userId, channel: 'in_app', clearedAt: null, createdAt: { gte: thirtyDaysAgo }, ...(unreadOnly ? { isRead: false } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const items = rows.map((r) => this.present(r));
    // a reminder about a task that has since been archived or deleted has nothing left to open: say so instead of leading nowhere
    const ids = [...new Set(items.map((i) => (i.payload as Payload | null)?.taskId).filter((x): x is string => typeof x === 'string'))];
    const gone = ids.length ? new Set((await this.prisma.task.findMany({ where: { id: { in: ids }, deletedAt: { not: null } }, select: { id: true } })).map((t) => t.id)) : new Set<string>();
    return items.map((i) => {
      const tid = (i.payload as Payload | null)?.taskId;
      return typeof tid === 'string' && gone.has(tid) ? { ...i, link: null, removed: true } : i;
    });
  }

  async markRead(userId: string, id: string) {
    await this.prisma.notification.updateMany({ where: { id, userId }, data: { isRead: true } });
    this.forgetList(userId);
    return { success: true };
  }

  /** Hide one notification from the person's list (it is kept, only hidden). */
  async clear(userId: string, id: string) {
    await this.prisma.notification.updateMany({ where: { id, userId, channel: 'in_app' }, data: { clearedAt: new Date(), isRead: true } });
    this.forgetList(userId);
    return { success: true };
  }

  /** Hide every notification in the person's list, or only the ones already read. */
  async clearAll(userId: string, onlyRead: boolean) {
    const r = await this.prisma.notification.updateMany({ where: { userId, channel: 'in_app', clearedAt: null, ...(onlyRead ? { isRead: true } : {}) }, data: { clearedAt: new Date(), isRead: true } });
    this.forgetList(userId);
    return { success: true, cleared: r.count };
  }

  async markAllRead(userId: string) {
    await this.prisma.notification.updateMany({ where: { userId, isRead: false }, data: { isRead: true } });
    this.forgetList(userId);
    return { success: true };
  }
}
