import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { JobLockService } from '../common/job-lock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ScorecardsService } from '../scorecards/scorecards.service';
import { getOrgTimezone, WORK_START_MINUTE } from '../common/time.util';
import { getOrgHolidays } from '@taskapp/shared-types';
import { effectiveDueDate } from '../common/business-days.util';
import { WeeklyService } from './weekly.service';
import { startIsClosed } from '../tasks/past-entry.util';
import { peopleOf } from '../common/team.util';

/** A person with a score below this (out of 100) is told to add their work. */
const LOW_SCORE = 25;
/** The first days of a month are not judged: there is little to score yet. */
const GRACE_DAYS = 7;
/** A task waiting in To Do this long (days) is raised with the person's manager. */
const STALE_TODO_DAYS = 2;
/** Work due within this many days (or already late) is in a person's daily reminder. */
const DUE_SOON_DAYS = 2;
/** A held task is raised with the person's manager (and the person is told to decide) after this many days. */
const LONG_HOLD_DAYS = 2;
/** A task waiting for review this long (days) is raised with the reviewer. */
const STALE_REVIEW_DAYS = 2;

/**
 * Reminders that are always sent (they cannot be switched off): they exist to keep scores honest.
 *  - people with a very low score are asked to add their tasks and calls;
 *  - people with items that are missing details affecting their score are told which ones;
 *  - work that sits too long in To Do or in review is raised with the person above them.
 * Runs from the job tick on working-day mornings; each reminder is remembered so nobody is nagged every minute.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);
  private readonly LOCK_KEY = 1_795_403_555;

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: JobLockService,
    private readonly notifications: NotificationsService,
    private readonly scorecards: ScorecardsService,
    private readonly weekly: WeeklyService,
  ) {}

  runWithLock() {
    return this.locks.runExclusive(this.LOCK_KEY, () => this.run(), 'reminders');
  }

  /** Sends a reminder at most once per `withinDays` for the same thing and person. */
  private async once(kind: string, subjectKey: string, userId: string, withinDays: number): Promise<boolean> {
    const since = new Date(Date.now() - withinDays * 86_400_000 + 3_600_000);
    const hit = await this.prisma.reminderLog.findFirst({ where: { kind, subjectKey, userId, sentAt: { gte: since } }, select: { id: true } });
    if (hit) return false;
    await this.prisma.reminderLog.create({ data: { kind, subjectKey, userId } });
    return true;
  }

  async run() {
    const tz = await getOrgTimezone(this.prisma);
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(new Date())
      .reduce<Record<string, string>>((a, p) => ((a[p.type] = p.value), a), {});
    // Working-day mornings only (REMINDERS_ANY_TIME=true lifts this for local testing).
    let inWindow = true;
    if (process.env.REMINDERS_ANY_TIME !== 'true') {
      const minute = Number(parts.hour) * 60 + Number(parts.minute);
      // from the start of the working day (9:30 AM) for two hours
      inWindow = !(parts.weekday === 'Sat' || parts.weekday === 'Sun') && minute >= WORK_START_MINUTE && minute < WORK_START_MINUTE + 120;
    }

    const result = { announcements: 0, weekly_summary: 0, work_digest: 0, week_warmup: 0, review_digest: 0, low_activity: 0, missing_details: 0, stale_todo: 0, stale_review: 0, stale_invites: 0, stale_requests: 0, start_today: 0 };
    const guard = async (name: keyof typeof result, fn: () => Promise<number>) => {
      try {
        result[name] = await fn();
      } catch (err) {
        this.logger.error(`Reminder "${name}" failed: ${err instanceof Error ? err.message : err}`);
      }
    };
    // One-time messages to everybody (each is sent once per person, in the app and as a desktop alert, never by email).
    await guard('announcements', () => this.announceOnce(
      'parallel-tasks-2026-11',
      'You can now have more than one task In Progress',
      'From now on you can keep any number of tasks In Progress at the same time, and every one of them earns its marks day by day, in parallel. We are sorry for the inconvenience caused by the earlier bug in the scoring and dates. If a score or a date still looks wrong to you, please tell your manager and we will fix it.',
    ));
    await guard('announcements', () => this.announceOnce(
      'scoring-2026-11-06',
      'Your score out of 100 now follows your department',
      'A full score is no longer a fixed number: it follows what your department really did in the month, so it starts low and grows as marks are earned. The number of tasks you finish and being on time count too. Tasks given to you by a manager with a high priority are worth more, and the Monitor page, reward levels and thanks from teammates are new. Open the What is new window from your name menu for the details. This applies to every past month as well.',
      '/?whatsnew=1',
    ));
    await guard('announcements', () => this.announceOnce(
      'marks-2026-11-07',
      'Clearer marks, one day of grace, leave and more',
      'Your scorecard now lists every extra and every deduction. Finishing early pays in full, shared tasks are split by the days each person worked, and the first working day after an end date is a day of grace. You can tell your team you will be on leave from My Tasks. Open the What is new window from your name menu for everything.',
      '/?whatsnew=1',
    ));
    // (the Friday evening weekly summary mail was switched off on 2026-11-21: it is no longer sent)
    const todayKey = `${parts.year}-${parts.month}-${parts.day}`;
    // From 9:30 AM on a working day: tasks and subtasks whose start date has come are named once to their owner (in the app, never by email).
    if (Number(parts.hour) * 60 + Number(parts.minute) >= WORK_START_MINUTE && parts.weekday !== 'Sat' && parts.weekday !== 'Sun') await guard('start_today', () => this.startToday());
    if (!inWindow) return { skipped: 'outside the morning window', ...result };
    // Monday morning: a warm-up for the week ahead.
    if (parts.weekday === 'Mon') await guard('week_warmup', () => this.weekly.mondayWarmUp(todayKey));
    await guard('work_digest', () => this.workDigest());
    await guard('review_digest', () => this.reviewDigest());
    await guard('low_activity', () => this.lowActivity(Number(parts.year), Number(parts.month), Number(parts.day)));
    await guard('missing_details', () => this.missingDetails());
    await guard('stale_todo', () => this.staleTodo());
    await guard('stale_review', () => this.staleReview());
    await guard('stale_invites', () => this.staleInvites());
    await guard('stale_requests', () => this.staleRequests());
    return result;
  }

  /**
   * A request that has waited more than two days for the manager (marks, time, dates, archive or delete, past entries) is raised with the head of
   * the department, once. The head can decide it, and the manager is told that the head took care of it.
   */
  private async staleRequests(): Promise<number> {
    const cutoff = new Date(Date.now() - 2 * 86_400_000);
    const waiting = 2;
    type Item = { id: string; title: string; dept: string; requesterId: string | null; kind: string; taskId?: string };
    const items: Item[] = [];
    const taskSel = { select: { id: true, title: true, departmentId: true, assignee: { select: { managerId: true } } } } as const;
    for (const r of await this.prisma.taskActionRequest.findMany({ where: { status: 'pending', createdAt: { lt: cutoff }, task: { deletedAt: null } }, include: { task: taskSel } }))
      items.push({ id: r.id, title: r.task.title, dept: r.task.departmentId, requesterId: r.requesterId, kind: 'a decision on a task', taskId: r.task.id });
    for (const r of await this.prisma.taskTimeRequest.findMany({ where: { status: 'pending', createdAt: { lt: cutoff }, task: { deletedAt: null } }, include: { task: taskSel } }))
      items.push({ id: r.id, title: r.task.title, dept: r.task.departmentId, requesterId: r.requesterId, kind: 'more time on a task', taskId: r.task.id });
    for (const r of await this.prisma.subtaskChangeRequest.findMany({ where: { status: 'pending', createdAt: { lt: cutoff }, task: { deletedAt: null } }, include: { task: taskSel } }))
      items.push({ id: r.id, title: r.task.title, dept: r.task.departmentId, requesterId: r.requesterId, kind: 'a change to dates or owner', taskId: r.task.id });
    for (const t of await this.prisma.task.findMany({ where: { deletedAt: null, marksStatus: 'pending', marksRequestedAt: { lt: cutoff } }, select: { id: true, title: true, departmentId: true, assigneeId: true } }))
      items.push({ id: 't' + t.id, title: t.title, dept: t.departmentId, requesterId: t.assigneeId, kind: 'a decision on marks', taskId: t.id });
    let sent = 0;
    const heads = new Map((await this.prisma.department.findMany({ select: { id: true, headUserId: true } })).map((d) => [d.id, d.headUserId]));
    for (const it of items) {
      const head = heads.get(it.dept);
      if (!head || head === it.requesterId) continue;
      if (!(await this.once('request_escalated', it.id, head, 3650))) continue;
      const who = it.requesterId ? (await this.prisma.user.findUnique({ where: { id: it.requesterId }, select: { fullName: true, manager: { select: { fullName: true } } } })) : null;
      await this.notifications.notify(head, 'request_escalated', { taskId: it.taskId, taskTitle: it.title, kindLabel: it.kind, requesterName: who?.fullName, managerName: who?.manager?.fullName, waitingDays: waiting }, ['in_app']);
      sent++;
    }
    return sent;
  }

  /** An invitation to collaborate that nobody answered for two days: the owner and the owner's manager are told, once. */
  private async staleInvites(): Promise<number> {
    const cutoff = new Date(Date.now() - 2 * 86_400_000);
    const rows = await this.prisma.taskCollaborator.findMany({
      where: { status: 'invited', isOwner: false, createdAt: { lt: cutoff }, task: { deletedAt: null, status: { category: { notIn: ['done', 'cancelled'] } } }, user: { isActive: true } },
      select: { id: true, taskId: true, user: { select: { fullName: true } }, task: { select: { title: true, assigneeId: true, assignee: { select: { managerId: true } } } } },
    });
    let sent = 0;
    for (const r of rows) {
      const owner = r.task.assigneeId;
      const manager = r.task.assignee?.managerId;
      for (const to of new Set([owner, manager].filter((x): x is string => !!x))) {
        if (!(await this.once('invite_unanswered', r.id, to, 3650))) continue;
        await this.notifications.notify(to, 'invite_unanswered', { taskId: r.taskId, taskTitle: r.task.title, inviteeName: r.user.fullName }, ['in_app']);
        sent++;
      }
    }
    return sent;
  }

  /** Sends one announcement to every active person, once (the log remembers who already has it). */
  private async announceOnce(key: string, title: string, message: string, link = '/'): Promise<number> {
    const users = await this.prisma.user.findMany({ where: { isActive: true }, select: { id: true } });
    let sent = 0;
    for (const u of users) {
      if (!(await this.once('announcement', key, u.id, 3650))) continue;
      await this.notifications.notify(u.id, 'announcement', { title, message, link }, ['in_app']);
      sent++;
    }
    return sent;
  }

  private static dateText(d: Date | null | undefined): string {
    return d ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : 'no due date';
  }

  /** Whole days from `from` until today (UTC calendar days; task dates are stored as midnight UTC of the picked day). */
  private static daysSince(from: Date): number {
    return Math.max(0, Math.floor((Date.now() - from.getTime()) / 86_400_000));
  }

  /**
   * Every working morning, each person gets one mail with what needs them, and only that:
   *  - work that is due within 2 days, or already late (a long main task is not mentioned until its own end date is close; a
   *    subtask is when its own end date is);
   *  - tasks on hold, to resume or close;
   *  - tasks whose start date has passed but have not been started.
   * Nothing is sent to someone with nothing to act on.
   */
  private async workDigest(): Promise<number> {
    const todayMidnight = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
    const soonMs = todayMidnight.getTime() + DUE_SOON_DAYS * 86_400_000;
    const tasksRaw = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        isGroup: false,
        assigneeId: { not: null },
        assignee: { isActive: true },
        status: { category: { in: ['todo', 'in_progress'] }, isReviewStatus: false },
        subtaskChangeRequests: { none: { status: 'pending' } },
      },
      select: {
        id: true,
        title: true,
        assigneeId: true,
        dueDate: true,
        startDate: true,
        overdueWaived: true,
        enteredForPastDates: true,
        heldDays: true,
        onHoldSince: true,
        onHoldReason: { select: { label: true } },
        status: { select: { category: true, requiresHoldReason: true } },
        parentTask: { select: { title: true, isGroup: true } },
        workMode: true,
        collaborators: { where: { status: 'accepted' }, select: { userId: true } },
        // a main task with open subtasks is not "ready to start" on its own: its subtasks carry the work
        subtasks: { where: { deletedAt: null, status: { category: { in: ['todo', 'in_progress'] } } }, select: { id: true }, take: 1 },
      },
      take: 5000,
    });
    // every date below is the end date the task is judged against (its end date moved later by the days it waited On Hold)
    const tasks = tasksRaw.map((t) => ({ ...t, dueDate: t.dueDate ? effectiveDueDate(t.dueDate, t.heldDays, getOrgHolidays()) : null }));
    type Row = (typeof tasks)[number];
    const label = (t: Row) => (t.parentTask && !t.parentTask.isGroup ? `${t.parentTask.title} › ${t.title}` : t.title);
    const byPerson = new Map<string, { due: Row[]; resume: Row[]; start: Row[] }>();
    for (const t of tasks) for (const person of peopleOf(t)) {
      const g = byPerson.get(person) ?? { due: [], resume: [], start: [] };
      const hasOpenSubtasks = t.subtasks.length > 0;
      // work recorded afterwards for dates already over is not late, so it is not nagged about
      const dueSoon = !!t.dueDate && !t.overdueWaived && t.dueDate.getTime() <= soonMs;
      if (t.status.requiresHoldReason) g.resume.push(t);
      else if (dueSoon) g.due.push(t);
      else if (t.status.category === 'todo' && !hasOpenSubtasks && t.startDate && t.startDate.getTime() <= todayMidnight.getTime() && !startIsClosed(t, todayMidnight.getTime())) g.start.push(t);
      byPerson.set(person, g);
    }

    let sent = 0;
    for (const [personId, g] of byPerson) {
      const total = g.due.length + g.resume.length + g.start.length;
      if (total === 0) continue;
      if (!(await this.once('work_digest', 'daily', personId, 1))) continue;
      const overdue = (t: Row) => !!t.dueDate && t.dueDate.getTime() < todayMidnight.getTime();
      const dueLine = (t: Row) => {
        if (!t.dueDate) return 'no end date set';
        const late = RemindersService.daysSince(t.dueDate);
        if (overdue(t)) return `overdue by ${late} day${late === 1 ? '' : 's'} (ended ${RemindersService.dateText(t.dueDate)}), finish it now`;
        const left = Math.round((t.dueDate.getTime() - todayMidnight.getTime()) / 86_400_000);
        return left === 0 ? 'ends today, mark it complete' : `ends ${RemindersService.dateText(t.dueDate)} (${left === 1 ? 'tomorrow' : `in ${left} days`})`;
      };
      const byDue = (a: Row, b: Row) => (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity);
      const cap = (rows: string[]) => (rows.length > 8 ? [...rows.slice(0, 8), `…and ${rows.length - 8} more`] : rows);
      const sections = [
        { heading: 'Ending soon or late', lines: cap([...g.due].sort(byDue).map((t) => `• ${label(t)}: ${dueLine(t)}${t.status.category === 'todo' ? ', not started' : ''}`)) },
        {
          heading: 'On hold: start again or cancel',
          lines: cap(
            g.resume.map((t) => {
              const days = t.onHoldSince ? RemindersService.daysSince(t.onHoldSince) : 0;
              const why = t.onHoldReason ? ` (${t.onHoldReason.label})` : '';
              // after a couple of days a hold needs a decision: carry on, hand it over for review, or let it go
              return days >= LONG_HOLD_DAYS
                ? `• ${label(t)}: has been on hold for ${days} days${why}. Start it again, send it for review, or cancel it if it is not needed.`
                : `• ${label(t)}: on hold${days > 0 ? ` for ${days} day${days === 1 ? '' : 's'}` : ''}${why}`;
            }),
          ),
        },
        { heading: 'Not started yet', lines: cap([...g.start].sort(byDue).map((t) => `• ${label(t)}: start date passed, ${dueLine(t)}`)) },
      ].filter((x) => x.lines.length > 0);
      const lateCount = g.due.filter(overdue).length;
      const parts = [
        g.due.length > 0 ? `${g.due.length} ending soon or late` : '',
        g.resume.length > 0 ? `${g.resume.length} on hold` : '',
        g.start.length > 0 ? `${g.start.length} not started` : '',
      ].filter(Boolean);
      await this.notifications.notify(personId, 'work_digest', {
        count: total,
        overdue: lateCount,
        summary: `Today you have: ${parts.join(', ')}.${g.due.length > 0 ? ' Finish these tasks and mark them complete as soon as possible.' : ''}${lateCount > 0 ? ` ${lateCount} ${lateCount === 1 ? 'is' : 'are'} past the end date.` : ''} If a task cannot move, write why in its work notes.${g.resume.length > 0 ? ' A task on hold earns nothing: start it again, send it for review, or cancel it.' : ''}`,
        sections,
        link: '/',
      });
      sent++;
    }
    return sent;
  }

  /**
   * Every working morning, each reviewer (a manager, or the head of the department when there is no manager) gets one mail with what is
   * waiting for their decision: tasks sent for review, time requests, and archive or delete requests.
   */
  private async reviewDigest(): Promise<number> {
    type Item = { text: string; at: Date };
    const byReviewer = new Map<string, { reviews: Item[]; times: Item[]; actions: Item[]; others: Item[]; late: Item[]; held: Item[] }>();
    const add = (to: string | string[] | null, kind: 'reviews' | 'times' | 'actions' | 'others' | 'late' | 'held', text: string, at: Date) => {
      for (const id of Array.isArray(to) ? to : to ? [to] : []) {
        const g = byReviewer.get(id) ?? { reviews: [], times: [], actions: [], others: [], late: [], held: [] };
        g[kind].push({ text, at });
        byReviewer.set(id, g);
      }
    };
    // Who has to answer a request: the requester's own manager (or the department head). Once it has waited 2 days or more it also goes to the
    // head of the department and to every admin, so a request nobody answers cannot stay hidden from the people above.
    const adminIds = (await this.prisma.userRole.findMany({ where: { role: { name: 'Admin' }, user: { isActive: true } }, select: { userId: true } })).map((r) => r.userId);
    const headByDept = new Map((await this.prisma.department.findMany({ select: { id: true, headUserId: true } })).map((d) => [d.id, d.headUserId]));
    const approvers = async (requesterId: string | null, departmentId: string | null, at: Date): Promise<string[]> => {
      const out = new Set<string>();
      const first = requesterId ? await this.higherUp(requesterId) : null;
      if (first) out.add(first);
      if (RemindersService.daysSince(at) >= 2) {
        const head = departmentId ? headByDept.get(departmentId) : null;
        if (head) out.add(head);
        adminIds.forEach((a) => out.add(a));
      }
      if (out.size === 0) adminIds.forEach((a) => out.add(a));
      if (requesterId) out.delete(requesterId);
      return [...out];
    };
    // a subtask is shown with the task it belongs to
    const nameOf = (t: { title: string; parentTask?: { title: string; isGroup: boolean } | null }) => (t.parentTask && !t.parentTask.isGroup ? `${t.parentTask.title} › ${t.title}` : t.title);
    const waiting = (at: Date) => {
      const d = RemindersService.daysSince(at);
      return d === 0 ? 'Asked today.' : `Waiting ${d} day${d === 1 ? '' : 's'}.`;
    };

    const inReview = await this.prisma.task.findMany({
      where: { deletedAt: null, isGroup: false, assigneeId: { not: null }, assignee: { isActive: true }, status: { isReviewStatus: true, category: { notIn: ['done', 'cancelled'] } } },
      select: { id: true, title: true, assigneeId: true, createdById: true, updatedAt: true, parentTask: { select: { title: true, isGroup: true } }, assignee: { select: { fullName: true } } },
      take: 1000,
    });
    if (inReview.length > 0) {
      const moves = await this.prisma.activityLogEntry.findMany({
        where: { taskId: { in: inReview.map((t) => t.id) }, action: 'status_changed' },
        orderBy: { createdAt: 'desc' },
        select: { taskId: true, createdAt: true },
      });
      const lastMove = new Map<string, Date>();
      for (const m of moves) if (m.taskId && !lastMove.has(m.taskId)) lastMove.set(m.taskId, m.createdAt);
      for (const t of inReview) {
        const since = lastMove.get(t.id) ?? t.updatedAt;
        const to = (await this.higherUp(t.assigneeId!)) ?? (t.createdById && t.createdById !== t.assigneeId ? t.createdById : null);
        add(to, 'reviews', `• ${nameOf(t)}: ${t.assignee?.fullName ?? 'The owner'} asks you to check this work. ${waiting(since)}`, since);
      }
    }

    const timeRequests = await this.prisma.taskTimeRequest.findMany({
      where: { status: 'pending', task: { deletedAt: null } },
      select: { createdAt: true, minutes: true, requesterId: true, requester: { select: { fullName: true } }, task: { select: { title: true, departmentId: true, parentTask: { select: { title: true, isGroup: true } } } } },
      take: 1000,
    });
    for (const r of timeRequests) {
      const h = Math.floor(r.minutes / 60);
      const m = r.minutes % 60;
      add(await approvers(r.requesterId, r.task.departmentId, r.createdAt), 'times', `• ${nameOf(r.task)}: ${r.requester.fullName} asks for ${[h > 0 ? `${h}h` : '', m > 0 ? `${m}m` : ''].filter(Boolean).join(' ')} more time. ${waiting(r.createdAt)}`, r.createdAt);
    }

    const actionRequests = await this.prisma.taskActionRequest.findMany({
      where: { status: 'pending', task: { deletedAt: null } },
      select: { createdAt: true, actionType: true, requesterId: true, requester: { select: { fullName: true } }, task: { select: { title: true, departmentId: true, parentTask: { select: { title: true, isGroup: true } } } } },
      take: 1000,
    });
    for (const r of actionRequests) {
      add(await approvers(r.requesterId, r.task.departmentId, r.createdAt), 'actions', `• ${nameOf(r.task)}: ${r.requester.fullName} asks to ${r.actionType === 'finish_date' ? 'change its finish date' : r.actionType === 'convert_to_call' ? 'turn it into a call' : `${r.actionType} it`}. ${waiting(r.createdAt)}`, r.createdAt);
    }

    // Requests the digest used to leave out: dates or owner of a subtask, marks, overtime and changes to calls.
    for (const r of await this.prisma.subtaskChangeRequest.findMany({ where: { status: 'pending', task: { deletedAt: null } }, select: { createdAt: true, requesterId: true, task: { select: { title: true, departmentId: true, parentTask: { select: { title: true, isGroup: true } } } } }, take: 1000 })) {
      const who = (await this.prisma.user.findUnique({ where: { id: r.requesterId }, select: { fullName: true } }))?.fullName ?? 'Someone';
      add(await approvers(r.requesterId, r.task.departmentId, r.createdAt), 'others', `• ${nameOf(r.task)}: ${who} asks to change the dates or owner. ${waiting(r.createdAt)}`, r.createdAt);
    }
    for (const t of await this.prisma.task.findMany({ where: { deletedAt: null, marksStatus: 'pending', marksRequestedAt: { not: null } }, select: { title: true, departmentId: true, assigneeId: true, marksRequestedAt: true, assignee: { select: { fullName: true } }, parentTask: { select: { title: true, isGroup: true } } }, take: 1000 })) {
      add(await approvers(t.assigneeId, t.departmentId, t.marksRequestedAt!), 'others', `• ${nameOf(t)}: ${t.assignee?.fullName ?? 'The owner'} is waiting for marks. Give them or say no. ${waiting(t.marksRequestedAt!)}`, t.marksRequestedAt!);
    }
    for (const r of await this.prisma.overtimeRequest.findMany({ where: { status: 'pending', task: { deletedAt: null } }, select: { createdAt: true, userId: true, task: { select: { title: true, departmentId: true } } }, take: 1000 })) {
      const who = (await this.prisma.user.findUnique({ where: { id: r.userId }, select: { fullName: true } }))?.fullName ?? 'Someone';
      add(await approvers(r.userId, r.task.departmentId, r.createdAt), 'others', `• ${r.task.title}: ${who} asks for overtime to be counted. ${waiting(r.createdAt)}`, r.createdAt);
    }
    for (const r of await this.prisma.callChangeRequest.findMany({ where: { status: 'pending', call: { deletedAt: null } }, select: { createdAt: true, requesterId: true, requester: { select: { fullName: true } }, call: { select: { customerName: true, departmentId: true } } }, take: 1000 })) {
      add(await approvers(r.requesterId, r.call.departmentId, r.createdAt), 'others', `• Call with ${r.call.customerName}: ${r.requester.fullName} asks to change this call. ${waiting(r.createdAt)}`, r.createdAt);
    }
    for (const r of await this.prisma.callOvertimeRequest.findMany({ where: { status: 'pending', call: { deletedAt: null } }, select: { createdAt: true, userId: true, call: { select: { customerName: true, departmentId: true } } }, take: 1000 })) {
      const who = (await this.prisma.user.findUnique({ where: { id: r.userId }, select: { fullName: true } }))?.fullName ?? 'Someone';
      add(await approvers(r.userId, r.call.departmentId, r.createdAt), 'others', `• Call with ${r.call.customerName}: ${who} asks for overtime to be counted. ${waiting(r.createdAt)}`, r.createdAt);
    }

    // The team's work that is late, or on hold for days: a manager sees what is slipping, not only what waits for them.
    const todayMidnight = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
    const teamOpen = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        isGroup: false,
        assigneeId: { not: null },
        assignee: { isActive: true },
        status: { category: { in: ['todo', 'in_progress'] }, isReviewStatus: false },
        OR: [{ dueDate: { lt: todayMidnight }, overdueWaived: false }, { status: { requiresHoldReason: true }, onHoldSince: { lte: new Date(Date.now() - LONG_HOLD_DAYS * 86_400_000) } }],
        // a main task whose subtasks are still open is judged by those subtasks
        subtasks: { none: { deletedAt: null, status: { category: { in: ['todo', 'in_progress'] } } } },
      },
      select: {
        title: true,
        assigneeId: true,
        dueDate: true,
        heldDays: true,
        onHoldSince: true,
        onHoldReason: { select: { label: true } },
        status: { select: { requiresHoldReason: true } },
        parentTask: { select: { title: true, isGroup: true } },
        assignee: { select: { fullName: true } },
      },
      take: 1000,
    });
    for (const raw of teamOpen) {
      const t = { ...raw, dueDate: raw.dueDate ? effectiveDueDate(raw.dueDate, raw.heldDays, getOrgHolidays()) : null };
      const to = await this.higherUp(t.assigneeId!);
      if (t.status.requiresHoldReason && t.onHoldSince) {
        add(to, 'held', `• ${nameOf(t)}: ${t.assignee?.fullName} has had this on hold for ${RemindersService.daysSince(t.onHoldSince)} days${t.onHoldReason ? ` (${t.onHoldReason.label})` : ''}. Ask them to cancel it or send it for review.`, t.onHoldSince);
      } else if (t.dueDate && t.dueDate.getTime() < todayMidnight.getTime()) {
        const late = RemindersService.daysSince(t.dueDate);
        add(to, 'late', `• ${nameOf(t)}: ${t.assignee?.fullName} is late by ${late} day${late === 1 ? '' : 's'}.`, t.dueDate);
      }
    }

    let sent = 0;
    for (const [reviewerId, g] of byReviewer) {
      const count = g.reviews.length + g.times.length + g.actions.length + g.others.length + g.late.length + g.held.length;
      if (count === 0) continue;
      if (!(await this.once('review_digest', 'daily', reviewerId, 1))) continue;
      const oldestFirst = (a: Item, b: Item) => a.at.getTime() - b.at.getTime();
      const cap = (items: Item[]) => {
        const lines = [...items].sort(oldestFirst).map((i) => i.text);
        return lines.length > 8 ? [...lines.slice(0, 8), `…and ${lines.length - 8} more`] : lines;
      };
      const sections = [
        { heading: 'Waiting for your check', lines: cap(g.reviews) },
        { heading: 'Asking for more time', lines: cap(g.times) },
        { heading: 'Asking to delete or change a task', lines: cap(g.actions) },
        { heading: 'Asking about dates, marks, overtime or calls', lines: cap(g.others) },
        { heading: 'Late in your team', lines: cap(g.late) },
        { heading: 'On hold in your team', lines: cap(g.held) },
      ].filter((x) => x.lines.length > 0);
      await this.notifications.notify(reviewerId, 'review_digest', {
        count,
        summary: `${count} thing${count === 1 ? ' is' : 's are'} waiting for you. People cannot move on until you answer, so please answer today. The oldest come first.`,
        sections,
        link: g.times.length + g.actions.length + g.others.length > 0 ? '/settings#requests' : '/',
      });
      sent++;
    }
    return sent;
  }

  /** People whose score this month is very low are asked to add their tasks and calls. */
  private async lowActivity(year: number, month: number, day: number): Promise<number> {
    if (day <= Number(process.env.REMINDERS_GRACE_DAYS ?? GRACE_DAYS)) return 0;
    // the 1st to today as moments in India time (universal-time boundaries would reach into tomorrow)
    const start = new Date(Date.UTC(year, month - 1, 1) - 330 * 60_000);
    const end = new Date(Date.UTC(year, month - 1, day, 23, 59, 59) - 330 * 60_000);
    const monthLabel = start.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
    // Admins and Management are not expected to log work, so they are never nudged.
    const exempt = new Set(
      (await this.prisma.userRole.findMany({ where: { role: { name: { in: ['Admin', 'Management'] } } }, select: { userId: true } })).map((r) => r.userId),
    );
    const departments = await this.prisma.department.findMany({ where: { isActive: true }, select: { id: true } });
    let sent = 0;
    for (const dept of departments) {
      const cards = await this.scorecards.computeDepartmentScorecards(dept.id, start, end);
      if (cards.size === 0) continue;
      const people = await this.prisma.user.findMany({ where: { id: { in: [...cards.keys()] }, isActive: true, primaryDepartmentId: dept.id }, select: { id: true } });
      for (const p of people) {
        if (exempt.has(p.id)) continue;
        const card = cards.get(p.id)!;
        if (card.overall_score >= LOW_SCORE) continue;
        if (!(await this.once('low_activity', monthLabel, p.id, 7))) continue;
        await this.notifications.notify(p.id, 'low_activity_reminder', { score: card.overall_score, marks: card.marks?.total ?? 0, monthLabel, link: '/scorecard' });
        sent++;
      }
    }
    return sent;
  }

  /** Items that are missing details and so hold a person's score back, as one message per person. */
  private async missingDetails(): Promise<number> {
    const byPerson = new Map<string, string[]>();
    const add = (personId: string | null | undefined, text: string) => {
      if (!personId) return;
      byPerson.set(personId, [...(byPerson.get(personId) ?? []), text]);
    };
    const gaps = await this.scorecards.gaps();
    for (const g of gaps.items) {
      if (g.kind === 'no_owner') continue;
      const whatToDo = g.kind.startsWith('late_') ? ' If it was finished earlier, open it, press "Counted as late: finished earlier?" and send it to your manager.' : '';
      add(g.person_id, g.kind === 'call_pending' ? `Call "${g.title}": add what happened and how long it went` : `Task "${g.title}": ${g.reason}${whatToDo}`);
    }
    // Work still open but without the plan the score needs (an estimate and a due date).
    const open = await this.prisma.task.findMany({
      where: { deletedAt: null, isGroup: false, assigneeId: { not: null }, assignee: { isActive: true }, status: { category: { in: ['todo', 'in_progress'] } }, OR: [{ estimateValue: null }, { dueDate: null }] },
      select: { title: true, assigneeId: true, estimateValue: true, dueDate: true },
      take: 1000,
    });
    for (const t of open) add(t.assigneeId, `Task "${t.title}": add ${t.estimateValue == null ? 'an estimate' : 'a due date'} so it can be scored`);

    let sent = 0;
    for (const [personId, items] of byPerson) {
      const user = await this.prisma.user.findUnique({ where: { id: personId }, select: { isActive: true } });
      if (!user?.isActive) continue;
      if (!(await this.once('missing_details', 'digest', personId, 2))) continue;
      const shown = items.slice(0, 6);
      await this.notifications.notify(personId, 'missing_details_reminder', {
        count: items.length,
        items: shown.join('\n') + (items.length > shown.length ? `\n…and ${items.length - shown.length} more` : ''),
        link: '/tasks',
      });
      sent++;
    }
    return sent;
  }

  /** The person above someone: their manager, else their department head. */
  private async higherUp(assigneeId: string): Promise<string | null> {
    const u = await this.prisma.user.findUnique({ where: { id: assigneeId }, select: { managerId: true, primaryDepartment: { select: { headUserId: true } } } });
    const id = u?.managerId ?? u?.primaryDepartment?.headUserId ?? null;
    return id && id !== assigneeId ? id : null;
  }

  /** Tasks and subtasks still in To Do whose start date has come: the owner is asked, once, to move them to In Progress. */
  private async startToday(): Promise<number> {
    const now = Date.now();
    const tasks = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        isGroup: false,
        assigneeId: { not: null },
        assignee: { isActive: true },
        onHoldSince: null,
        status: { category: 'todo' },
        startDate: { gte: new Date(now - 4 * 86_400_000), lte: new Date(now + 86_400_000) },
      },
      select: { id: true, title: true, assigneeId: true, startDate: true, createdAt: true, dueDate: true, enteredForPastDates: true },
      take: 1000,
    });
    let sent = 0;
    for (const t of tasks) {
      // a task made on or after its own start date was already told at creation; this catches the ones made ahead of time
      if (t.createdAt.getTime() >= t.startDate!.getTime() && t.startDate!.getTime() < now - 86_400_000) continue;
      if (await this.notifications.remindToStart(t)) sent++;
    }
    return sent;
  }

  /**
   * A task left in To Do for 2 days or more after it should have started: its owner (and only the owner) is reminded to start it or
   * say why not, then again every 2 days until it is moved. A main task whose subtasks are still open is judged by those subtasks.
   */
  private async staleTodo(): Promise<number> {
    const now = Date.now();
    const tasks = await this.prisma.task.findMany({
      where: {
        deletedAt: null, isGroup: false, assigneeId: { not: null }, assignee: { isActive: true }, onHoldSince: null, status: { category: 'todo' },
        subtasks: { none: { deletedAt: null, status: { category: { in: ['todo', 'in_progress'] } } } },
      },
      select: { id: true, title: true, assigneeId: true, startDate: true, createdAt: true, dueDate: true, enteredForPastDates: true },
      take: 1000,
    });
    const todayMs = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    let sent = 0;
    for (const t of tasks) {
      const since = (t.startDate && t.startDate.getTime() > t.createdAt.getTime() ? t.startDate : t.createdAt).getTime();
      const days = Math.floor((now - since) / 86_400_000);
      if (days < STALE_TODO_DAYS) continue;
      if (!(await this.once('stale_todo', t.id, t.assigneeId!, STALE_TODO_DAYS))) continue;
      await this.notifications.notify(t.assigneeId!, 'stale_todo_escalation', { taskId: t.id, taskTitle: t.title, days, ...(startIsClosed(t, todayMs) ? { pastOver: true } : {}) });
      sent++;
    }
    return sent;
  }

  /** Tasks waiting for a review decision for days are raised with the reviewer (the assignee's manager). */
  private async staleReview(): Promise<number> {
    const now = Date.now();
    const tasks = await this.prisma.task.findMany({
      where: { deletedAt: null, isGroup: false, assigneeId: { not: null }, status: { isReviewStatus: true, category: { notIn: ['done', 'cancelled'] } } },
      select: { id: true, title: true, assigneeId: true, statusId: true, updatedAt: true, createdById: true, assignee: { select: { fullName: true } } },
      take: 500,
    });
    if (tasks.length === 0) return 0;
    const moves = await this.prisma.activityLogEntry.findMany({
      where: { taskId: { in: tasks.map((t) => t.id) }, action: 'status_changed' },
      orderBy: { createdAt: 'desc' },
      select: { taskId: true, createdAt: true },
    });
    const lastMove = new Map<string, Date>();
    for (const m of moves) if (m.taskId && !lastMove.has(m.taskId)) lastMove.set(m.taskId, m.createdAt);
    let sent = 0;
    for (const t of tasks) {
      const since = (lastMove.get(t.id) ?? t.updatedAt).getTime();
      const days = Math.floor((now - since) / 86_400_000);
      if (days < STALE_REVIEW_DAYS) continue;
      const to: string | null = (await this.higherUp(t.assigneeId!)) ?? (t.createdById && t.createdById !== t.assigneeId ? t.createdById : null);
      if (!to) continue;
      if (!(await this.once('stale_review', t.id, to, 3))) continue;
      await this.notifications.notify(to, 'stale_review_escalation', { taskId: t.id, taskTitle: t.title, assigneeName: t.assignee?.fullName, days });
      sent++;
    }
    return sent;
  }
}
