import { indianDate } from '../notifications/messages';
import { Logger } from '@nestjs/common';
import { claimDays, claimMinutes } from '../scorecards/overtime-credit';
import { getState, setState } from '../system-health/health-state';
import { slugify, RESERVED_TASK_SLUGS } from '../common/slug.util';
import { GROUP_MODE, RELAY_MODE, doersOf, doingWhere, minutesAgainstPlan, groupMemberIds, isDoer, isGroupProject, onGroupProject } from '../common/team.util';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnApplicationBootstrap, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload } from '../auth/auth.service';
import { assertMayOpen } from '../common/task-open.util';
import { assertDepartmentScope, departmentScopeWhere } from '../common/scope.util';
import { grantCovers, grantCoversPerson, grantScope } from '../common/access-grants.util';
import { zonedInstant, PAST_ENTRY_WINDOW_DAYS, type GrantScope } from '@taskapp/shared-types';
import { decodeCursor, encodeCursor } from '../common/cursor-pagination.util';
import { addBusinessDays, countBusinessDaysBetween, effectiveDueDate, holdHalvesInIntervals, holdMinutesInIntervals, isBusinessDay, isOverdueOnBusinessDay, isHalfDay } from '../common/business-days.util';
import { classifyPastEntry, isBeyondBackdateWindow } from './past-entry.util';
import { workedMinutes, type WorkedEvent, workedMinutesByDay } from './worked-time';
import { countHeldDays } from './held-days';
import { ScorecardsService } from '../scorecards/scorecards.service';
import { getOrgTimezone, isPastWorkStart, isWithinWorkingHours, isWorkingNow, orgTodayUtcMidnight, workDayEndFor, zonedDayStart, zonedParts, weekEndMs } from '../common/time.util';
import { MAX_PLANNED_HOURS_PER_DAY, plannedDayList, countPlannedDays, countWorkingDays, subtaskBonusFraction, dailyCapMinutes, estimateTotalMinutes, getOrgHolidays, halfMarks, momentLabel, workMinutesOnDay, workingDaysFor, hoursText, WORKDAY_MINUTES, ENTRY_MAX_MINUTES, DAY_MAX_MINUTES } from '@taskapp/shared-types';
import { AccessService } from '../common/access.service';
import { can, seesEveryone } from '../common/permissions.util';
import { convertTaskToCall } from '../calls/convert-task.util';

/** How far back anyone may start a task themselves; older than this needs an approved request (Admins are exempt). */
export const BACKDATE_WINDOW_DAYS = PAST_ENTRY_WINDOW_DAYS;

/** A date as the screens show it (4 Nov 2026). */
const dmy = (d: Date) => indianDate(d.toISOString());

/** A task of at least this many planned days that is finished having used less than this share of its plan goes to a manager for its marks. */
const UNDER_PLAN_MIN_DAYS = 3;
const UNDER_PLAN_SHARE = 0.4;
/** Once the estimate is used up, extra work pauses itself every 2 hours. */
const EXTRA_WORK_RUN_MINUTES = 120;
import { SlaService, businessMinutesBetween } from '../sla/sla.service';
import { HolidayCalendarsService } from '../holiday-calendars/holiday-calendars.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import { FileTokenService } from './attachments.controller';
import { isShortOffPiece } from '../common/off-hours.util';
import type { CreateTaskDto, ReviewAttachmentItemDto, TaskListQueryDto, UpdateTaskDto } from './dto/task.dto';

interface Cursor {
  id: string;
  sortValue: string;
}

/** A reminder can be sent once the request has waited a day, and then once every 24 hours. */
export const REMIND_GAP_MS = 24 * 60 * 60 * 1000;
export function hoursAgoText(d: Date): string {
  const h = Math.floor((Date.now() - d.getTime()) / 3_600_000);
  return h < 1 ? 'a moment ago' : `${h} hour${h === 1 ? '' : 's'} ago`;
}
export function inText(d: Date): string {
  const mins = Math.max(1, Math.ceil((d.getTime() - Date.now()) / 60_000));
  if (mins < 60) return `in ${mins} minute${mins === 1 ? '' : 's'}`;
  const h = Math.ceil(mins / 60);
  return `in about ${h} hour${h === 1 ? '' : 's'}`;
}

/** Holds that earn no marks but never move the end date by themselves: leave, and a main task waiting for its end date to be moved. */
const NEEDS_END_DATE_REASON = 'Needs a new end date';
/** Collaborators: the person before used up the days, so the task waits for a manager to give more. */
const NEEDS_DAYS_REASON = 'Needs more days';
const FIXED_END_HOLDS = /^(on leave|needs a new end date)/i;

/** The person doing a task may add their one extension on the end date and this many working days up to and including it. */
const SELF_EXTEND_WORKING_DAYS = 3;

@Injectable()
export class TasksService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly holidayCalendars: HolidayCalendarsService,
    private readonly storage: StorageService,
    private readonly fileTokens: FileTokenService,
    private readonly sla: SlaService,
    @Optional() private readonly scorecards?: ScorecardsService,
  ) {}

  async onApplicationBootstrap() {
    try {
      await this.ensureDefaultWorkflowStatuses();
    } catch (err) {
      console.warn('[TasksService] onApplicationBootstrap error:', err);
    }
  }

  /**
   * Daily working limit in minutes: the declared hours/day for hour-based tasks, otherwise the
   * standard working day (see @taskapp/shared-types effort.ts for the estimate semantics).
   */
  getDailyCapMinutes(task: { estimateValue?: number | null; estimateUnit?: string | null }): number {
    return dailyCapMinutes({ value: task.estimateValue, unit: task.estimateUnit });
  }

  /**
   * How long one clocked-in run may last before it pauses by itself (the person can always clock in again):
   *  - until the estimate they gave is used up: the hours/day they planned, or whatever is left of the
   *    task's total budget if that is smaller;
   *  - once the estimate is used up, any extra work pauses every 2 hours.
   * Nothing here stops anyone working more — it only makes sure a forgotten timer cannot run on unnoticed.
   */
  sessionCapMinutes(task: {
    estimateValue?: number | null;
    estimateUnit?: string | null;
    startDate?: Date | null;
    dueDate?: Date | null;
    totalLoggedMinutes: number;
  }): number {
    const perRun = this.getDailyCapMinutes(task);
    const budget = estimateTotalMinutes({ value: task.estimateValue ?? null, unit: task.estimateUnit ?? null, startDate: task.startDate ?? null, dueDate: task.dueDate ?? null });
    if (budget == null) return perRun;
    if (task.totalLoggedMinutes >= budget) return EXTRA_WORK_RUN_MINUTES;
    return Math.max(1, Math.min(perRun, budget - task.totalLoggedMinutes));
  }

  /**
   * Pauses a running timer once the current session reaches the effort the assignee estimated
   * (hours per run). Nothing starts or stops by the calendar: the assignee clocks in themselves,
   * and after an automatic pause they can clock in again and keep working — the estimate is a
   * checkpoint, not a limit on how much they may work.
   */
  async checkAndAutoPauseDailyCap(taskId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: { status: true },
    });
    if (!task || !task.timerStartedAt) return task;

    const now = new Date();
    const dailyCap = this.sessionCapMinutes(task);
    const isExtraWork = dailyCap === EXTRA_WORK_RUN_MINUTES && task.totalLoggedMinutes >= (estimateTotalMinutes({ value: task.estimateValue ?? null, unit: task.estimateUnit ?? null, startDate: task.startDate ?? null, dueDate: task.dueDate ?? null }) ?? Infinity);
    const currentSessionMinutes = Math.max(0, Math.floor((now.getTime() - task.timerStartedAt.getTime()) / 60000));
    if (currentSessionMinutes < dailyCap) return task;

    const minutesToBank = Math.max(1, dailyCap);
    await this.prisma.timeLog.create({
      data: {
        taskId,
        userId: task.assigneeId ?? task.createdById,
        minutes: minutesToBank,
        note: isExtraWork ? 'Auto-logged: 2 hours of extra work (auto-paused)' : 'Auto-logged: estimated time reached (auto-paused)',
        loggedAt: now,
      },
    });

    const newTotal = await this.sumTimeLogMinutes(taskId);
    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: { timerStartedAt: null, totalLoggedMinutes: newTotal },
      include: {
        customFieldValues: true,
        subtasks: { where: { deletedAt: null }, include: { status: true } },
        status: true,
        priority: true,
        onHoldReason: { select: { id: true, label: true } },
        assignee: { select: { id: true, fullName: true, email: true, managerId: true } },
        createdBy: { select: { id: true, fullName: true, email: true } },
        department: { select: { id: true, name: true } },
      },
    });
    await this.logActivity(taskId, task.assigneeId ?? task.createdById, 'auto_paused', {
      note: isExtraWork
        ? 'Extra work: timer paused automatically after 2 hours; clock in again to keep working'
        : `Estimated ${Math.round((dailyCap / 60) * 10) / 10}h reached — timer paused automatically; clock in again to keep working`,
    });
    await this.notifyIfEffortBudgetCrossed(task, newTotal - minutesToBank, newTotal);
    const who = task.assigneeId ?? task.createdById;
    if (who) {
      await this.notifications.notify(who, 'day_end_paused', { taskId, taskTitle: task.title, reason: isExtraWork ? 'two hours of extra work were reached' : 'the planned time for this run was reached' }, ['in_app']);
    }
    return updated;
  }

  /**
   * True for Admin, Head and Manager (any role holding task.delete). Employees do NOT have
   * task.delete, making this the clean dividing line. Management is deliberately excluded: it
   * is an org-wide *read-only* role, so it can see everything but must not move, assign,
   * review or archive other people's work.
   * Used to scope read/write operations so employees only act on their own tasks.
   */
  /**
   * Admins (anyone holding role.manage while acting as Admin) are not bound by the working rules that
   * keep other people on track — dates in the past, mandatory schedule fields, the allowed-transition
   * graph, open subtasks, required custom fields, future-dated time. Everything else (who may see what,
   * deleted data) still goes through the normal checks.
   */
  private isAdminUser(user: AccessTokenPayload): boolean {
    return can(user, 'role.manage');
  }

  private isManagerOrAbove(user: AccessTokenPayload, departmentId?: string | null): boolean {
    return can(user, 'task.delete', departmentId);
  }

  /**
   * The departments where this person acts as a manager (or higher): null when it is every department. Someone who manages one department
   * and is an employee in another has manager rights only in the first.
   */
  private managedDepartmentIds(user: AccessTokenPayload): string[] | null {
    if (user.orgPermissions?.includes('task.delete') || (user.hasOrgWideRole && user.permissions.includes('task.delete'))) return null;
    return Object.entries(user.departmentPermissions ?? {}).filter(([, keys]) => keys.includes('task.delete')).map(([id]) => id);
  }

  /**
   * Who can judge a task's work (approve it, send it back, mark it complete, decide time requests):
   * managers and above (Admin / Head of Department / Manager), or the person who assigned the task
   * — as long as they aren't the one doing it. Management is read-only and never qualifies.
   */
  /**
   * Who may approve a task or answer its requests. Own work is the one limit: a Manager (and an employee) cannot sign off their own
   * work. A Head of Department, Management and Admin can, because nobody sits above them who would have to.
   */
  async canReviewTask(user: AccessTokenPayload, task: { createdById: string; assigneeId?: string | null; departmentId?: string | null; id?: string; workMode?: string | null }): Promise<boolean> {
    if (user.viewOnly) return false;
    // (everyone on a group project is doing the work, so it is their own work)
    const onProject = !!task.id && (await groupMemberIds(this.prisma, { id: task.id, workMode: task.workMode })).includes(user.sub);
    const ownWork = task.assigneeId === user.sub || onProject || (!task.assigneeId && task.createdById === user.sub);
    if (ownWork) {
      if (!can(user, 'task.review', task.departmentId)) return false;
      if (this.isAdminUser(user) || user.hasOrgWideRole) return true;
      return this.isHeadOfDepartment(user, task.departmentId);
    }
    if (can(user, 'task.review', task.departmentId)) return true;
    return task.createdById === user.sub && task.assigneeId !== user.sub && !onProject;
  }

  private async isHeadOfDepartment(user: AccessTokenPayload, departmentId?: string | null): Promise<boolean> {
    if (!departmentId) return false;
    const dept = await this.prisma.department.findUnique({ where: { id: departmentId }, select: { headUserId: true } });
    return dept?.headUserId === user.sub;
  }

  /**
   * Checks if user has the authority to directly archive or permanently delete a task
   * without needing an approval request. Follows role-based rules:
   * 1. Admin (org-wide role) — full authority.
   * 2. Department Head — in-charge person of the task's department.
   * 3. Direct Manager of the assignee.
   * 4. Manager with task.delete in department when department has no head or user is head.
   */
  async canDirectlyManageTask(
    user: AccessTokenPayload,
    task: { departmentId: string; assigneeId?: string | null },
  ): Promise<boolean> {
    if (user.hasOrgWideRole && this.isManagerOrAbove(user, task.departmentId)) return true;

    const dept = await this.prisma.department.findUnique({
      where: { id: task.departmentId },
      select: { headUserId: true },
    });
    if (dept?.headUserId === user.sub) return true;

    if (task.assigneeId) {
      const assignee = await this.prisma.user.findUnique({
        where: { id: task.assigneeId },
        select: { managerId: true },
      });
      if (assignee?.managerId === user.sub) return true;
    }

    if (this.isManagerOrAbove(user, task.departmentId) && (!dept?.headUserId || dept.headUserId === user.sub)) {
      return true;
    }

    return false;
  }

  /** Shapes a task row for list responses (adds snake_case aliases the clients rely on). */
  private toListItem<T extends {
    startDate: Date | null;
    dueDate: Date | null;
    completedAt: Date | null;
    estimateValue: number | null;
    estimateUnit: string | null;
    totalLoggedMinutes: number;
  }>(t: T, loggedMinutes: number) {
    return {
      ...t,
      completed_at: t.completedAt,
      start_date: t.startDate,
      due_date: t.dueDate,
      estimate_value: t.estimateValue,
      day_portion: isHalfDay(t as never) ? (t as unknown as { dayPortion: string }).dayPortion : null,
      estimate_unit: t.estimateUnit,
      estimate_minutes: estimateTotalMinutes({
        value: t.estimateValue,
        unit: t.estimateUnit,
        startDate: t.startDate,
        dueDate: t.dueDate,
      }),
      total_logged_minutes: loggedMinutes,
      held_days: (t as unknown as { heldDays?: number }).heldDays ?? 0,
      grace_days: (t as unknown as { graceDays?: number }).graceDays ?? 1,
      // the end date the task is judged against: its end date moved later by the working days it spent On Hold
      effective_due_date: t.dueDate ? effectiveDueDate(t.dueDate, (t as unknown as { heldDays?: number }).heldDays ?? 0, getOrgHolidays()) : null,
      // waiting for review or on hold: not the person's doing, so it is never shown as overdue
      overdue_exempt: Boolean((t as unknown as { status?: { isReviewStatus?: boolean; requiresHoldReason?: boolean } }).status?.isReviewStatus || (t as unknown as { status?: { requiresHoldReason?: boolean } }).status?.requiresHoldReason),
    };
  }

  /**
   * The one answer to "is this task overdue, and by how many working days". The task lists, the board, the timeline, My team, the timesheet and the
   * task page all show THIS, so no screen can disagree with another, with the Overdue filter, the stage counts or the scorecard. It follows the rule
   * of business-days.util (the first working day after the end date is a day of grace, then the task is overdue), judged against the end date moved
   * later by the days the task waited On Hold, with the OWNER'S own holiday calendar. Open work only; never while on hold, in review or excused.
   */
  async overdueFlags(
    tasks: Array<{
      id: string;
      dueDate: Date | null;
      heldDays?: number | null;
      graceDays?: number | null;
      onHoldSince?: Date | null;
      overdueWaived?: boolean | null;
      assigneeId?: string | null;
      status?: { category?: string | null; isReviewStatus?: boolean | null; requiresHoldReason?: boolean | null } | null;
      assignee?: { workCountry?: string | null; workState?: string | null } | null;
    }>,
  ): Promise<Map<string, { is_overdue: boolean; working_days_late: number }>> {
    const out = new Map<string, { is_overdue: boolean; working_days_late: number }>();
    const open = tasks.filter((t) => t.dueDate && (!t.status?.category || t.status.category === 'todo' || t.status.category === 'in_progress'));
    // where the owner works decides which holidays count (the list payload does not always carry it)
    const regions = new Map<string, { workCountry: string | null; workState: string | null }>();
    const missing = [...new Set(open.filter((t) => t.assigneeId && t.assignee?.workCountry === undefined).map((t) => t.assigneeId as string))];
    if (missing.length) {
      for (const u of await this.prisma.user.findMany({ where: { id: { in: missing } }, select: { id: true, workCountry: true, workState: true } })) regions.set(u.id, { workCountry: u.workCountry, workState: u.workState });
    }
    // a pending request for new dates excuses the task: nothing is held against someone while their request waits for an answer
    const waiting = new Set<string>(open.length ? (await this.prisma.subtaskChangeRequest.findMany({ where: { taskId: { in: open.map((t) => t.id) }, status: 'pending' }, select: { taskId: true } })).map((r) => r.taskId) : []);
    const calendars = new Map<string, ReadonlySet<string>>();
    const now = new Date();
    for (const t of tasks) out.set(t.id, { is_overdue: false, working_days_late: 0 });
    for (const t of open) {
      const region = t.assignee?.workCountry !== undefined ? { workCountry: t.assignee.workCountry ?? null, workState: t.assignee.workState ?? null } : t.assigneeId ? regions.get(t.assigneeId) : undefined;
      const key = `${region?.workCountry ?? ''}::${region?.workState ?? ''}`;
      if (!calendars.has(key)) calendars.set(key, region ? await this.holidayCalendars.getHolidayDateKeys(region.workCountry as never, region.workState as never) : getOrgHolidays());
      const holidays = calendars.get(key)!;
      if (t.onHoldSince || t.overdueWaived || t.status?.isReviewStatus || t.status?.requiresHoldReason || waiting.has(t.id)) continue;
      const end = effectiveDueDate(t.dueDate as Date, t.heldDays ?? 0, holidays);
      if (isOverdueOnBusinessDay(end, now, holidays, t.graceDays ?? undefined)) out.set(t.id, { is_overdue: true, working_days_late: countBusinessDaysBetween(end, now, holidays) });
    }
    return out;
  }

  /** Per-task extras for a page of the task list: how many subtasks (and how many are done), and who collaborates. */
  private async loadListExtras(taskIds: string[]) {
    const subs = new Map<string, { total: number; done: number }>();
    const collabs = new Map<string, { user_id: string; full_name: string; status: string; part: string }[]>();
    if (taskIds.length) {
      const kids = await this.prisma.task.findMany({
        where: { parentTaskId: { in: taskIds }, deletedAt: null, parentTask: { is: { isGroup: false } } },
        select: { parentTaskId: true, status: { select: { category: true } } },
      });
      for (const k of kids) {
        const e = subs.get(k.parentTaskId!) ?? { total: 0, done: 0 };
        e.total++;
        if (k.status.category === 'done') e.done++;
        subs.set(k.parentTaskId!, e);
      }
      const rows = await this.prisma.taskCollaborator.findMany({
        where: { taskId: { in: taskIds }, status: { notIn: ['declined', 'left'] } },
        select: { taskId: true, userId: true, status: true, part: true, user: { select: { fullName: true } } },
        orderBy: { position: 'asc' },
      });
      for (const r of rows) {
        const list = collabs.get(r.taskId) ?? [];
        list.push({ user_id: r.userId, full_name: r.user.fullName, status: r.status, part: r.part });
        collabs.set(r.taskId, list);
      }
    }
    // approved overtime per task (a weekend or holiday claimed on a day-based task counts as a whole day), so a list can show the hours really worked
    const overtime = new Map<string, number>();
    if (taskIds.length) {
      const claims = await this.prisma.overtimeRequest.findMany({ where: { taskId: { in: taskIds }, status: 'approved' }, select: { taskId: true, day: true, endDay: true, minutes: true } });
      if (claims.length) {
        const units = new Map((await this.prisma.task.findMany({ where: { id: { in: [...new Set(claims.map((c) => c.taskId))] } }, select: { id: true, estimateUnit: true } })).map((t) => [t.id, t.estimateUnit]));
        const holidays = getOrgHolidays();
        const off = (k: string) => new Date(`${k}T00:00:00Z`).getUTCDay() % 6 === 0 || holidays.has(k);
        for (const c of claims) overtime.set(c.taskId, (overtime.get(c.taskId) ?? 0) + claimMinutes(c, units.get(c.taskId) === 'days', off));
      }
    }
    return (id: string, isGroup: boolean) => ({
      subtask_count: isGroup ? 0 : subs.get(id)?.total ?? 0,
      subtask_done_count: isGroup ? 0 : subs.get(id)?.done ?? 0,
      collaborators: collabs.get(id) ?? [],
      overtime_minutes: Math.round(overtime.get(id) ?? 0),
    });
  }

  async list(user: AccessTokenPayload, query: TaskListQueryDto) {
    // a month is shown whole; otherwise the list comes in pages
    const limit = query.month ? Math.min(query.limit ?? 2000, 2000) : Math.min(query.limit ?? 25, 200);
    const sortField = (query.sort ?? '-created_at').replace(/^-/, '');
    const descending = (query.sort ?? '-created_at').startsWith('-');
    const fieldMap: Record<string, keyof Prisma.TaskOrderByWithRelationInput> = {
      due_date: 'dueDate',
      start_date: 'startDate',
      created_at: 'createdAt',
      updated_at: 'updatedAt',
      title: 'title',
    };
    const orderField = fieldMap[sortField] ?? 'createdAt';

    const where = await this.listWhere(user, query);

    // Drill-down from a dashboard's "Overdue"/"Over budget" stat (an earlier owner decision
    // §M5) — same live definition dashboards use (open tasks only, business-day-overdue as of
    // now / logged minutes over the effort budget). Computed in-memory per task's own assignee
    // holiday calendar, so this path skips cursor pagination in favor of one bounded fetch.
    if (query.overdue || query.over_budget) {
      return this.listByComputedFilter(where, query, limit);
    }

    const direction = descending ? 'desc' : 'asc';
    const cursorId = decodeCursor<Cursor>(query.cursor)?.id;
    const tasks = await this.prisma.task.findMany({
      where,
      orderBy: [
        orderField === 'dueDate' || orderField === 'startDate'
          ? { [orderField]: { sort: direction, nulls: 'last' } }
          : { [orderField]: direction },
        { id: direction },
      ] as Prisma.TaskOrderByWithRelationInput[],
      // Keyset pagination via Prisma's cursor support: resumes strictly after the last row of the
      // previous page in the *same* ordering (a bare `id <` comparison is wrong for any
      // sort other than id, since uuids are unrelated to createdAt/dueDate/title order).
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: limit + 1,
      include: {
        status: true,
        priority: true,
        onHoldReason: { select: { id: true, label: true } },
        assignee: { select: { id: true, fullName: true, email: true, avatarUrl: true } },
        createdBy: { select: { id: true, fullName: true, email: true, avatarUrl: true } },
        department: { select: { id: true, name: true } },
        parentTask: { select: { id: true, taskNumber: true, title: true, isGroup: true } },
        _count: { select: { subtasks: true } },
      },
    });

    const hasMore = tasks.length > limit;
    const page = tasks.slice(0, limit);
    const last = page[page.length - 1];
    const groupIds = page.filter((t) => t.isGroup).map((t) => t.id);
    const groups = new Map<string, { total: number; done: number }>();
    if (groupIds.length) {
      const kids = await this.prisma.task.findMany({ where: { parentTaskId: { in: groupIds }, deletedAt: null }, select: { parentTaskId: true, status: { select: { category: true } } } });
      for (const k of kids) {
        const g = groups.get(k.parentTaskId!) ?? { total: 0, done: 0 };
        g.total++;
        if (k.status.category === 'done') g.done++;
        groups.set(k.parentTaskId!, g);
      }
    }

    const extras = await this.loadListExtras(page.map((t) => t.id));
    const flags = await this.overdueFlags(page as never);
    const used = await this.listUsedMinutes(page as never);
    const planned = await this.plannedHours(page);
    // on a group project the clock shown is the viewer's own
    const projectIds = page.filter((t) => isGroupProject(t)).map((t) => t.id);
    const myClocks = new Map(projectIds.length ? (await this.prisma.taskCollaborator.findMany({ where: { taskId: { in: projectIds }, userId: user.sub, status: 'accepted' }, select: { taskId: true, timerStartedAt: true } })).map((r) => [r.taskId, r.timerStartedAt]) : []);
    const myMinutes = new Map<string, number>();
    if (myClocks.size) for (const l of await this.prisma.timeLog.findMany({ where: { taskId: { in: [...myClocks.keys()] }, userId: user.sub }, select: { taskId: true, minutes: true } })) myMinutes.set(l.taskId, (myMinutes.get(l.taskId) ?? 0) + l.minutes);
    return {
      items: page.map((t) => ({ ...this.toListItem(t, t.totalLoggedMinutes + (planned.get(t.id) ?? 0)), totalLoggedMinutes: t.totalLoggedMinutes + (planned.get(t.id) ?? 0), planned_counted_minutes: planned.get(t.id) ?? 0, group: groups.get(t.id) ?? null, ...extras(t.id, t.isGroup), ...flags.get(t.id), ...(used.has(t.id) ? { worked_minutes: used.get(t.id) } : {}), ...(isGroupProject(t) ? { timerStartedAt: myClocks.get(t.id) ?? null } : {}), ...(isGroupProject(t) && t.estimateUnit === 'hours' && myClocks.has(t.id) ? { totalLoggedMinutes: myMinutes.get(t.id) ?? 0, total_logged_minutes: myMinutes.get(t.id) ?? 0 } : {}) })),
      next_cursor: hasMore && last ? encodeCursor({ id: last.id }) : null,
    };
  }


  /** The status conditions of each stage of the workflow (every status has its own place: In Progress does not hide In Review, Blocked or On Hold). */
  private stageStatusWhere(stage: string): Prisma.WorkflowStatusWhereInput {
    const review: Prisma.WorkflowStatusWhereInput[] = [{ isReviewStatus: true }, { key: 'in_review' }, { label: { contains: 'review', mode: 'insensitive' } }];
    const blocked: Prisma.WorkflowStatusWhereInput[] = [{ key: 'blocked' }, { label: { contains: 'blocked', mode: 'insensitive' } }];
    switch (stage) {
      case 'todo': return { category: 'todo' };
      case 'done': return { category: 'done' };
      case 'cancelled': return { category: 'cancelled' };
      case 'on_hold': return { category: 'in_progress', requiresHoldReason: true };
      case 'in_review': return { category: 'in_progress', requiresHoldReason: false, OR: review };
      case 'blocked': return { category: 'in_progress', requiresHoldReason: false, NOT: review, OR: blocked };
      default: return { category: 'in_progress', requiresHoldReason: false, NOT: [...review, ...blocked] };
    }
  }

  /** The filters of the task list as one condition, so the list and its counts always look at the same tasks. */
  private async listWhere(user: AccessTokenPayload, query: TaskListQueryDto): Promise<Prisma.TaskWhereInput> {
    const where: Prisma.TaskWhereInput = {
      deletedAt: null,
      ...departmentScopeWhere(user),
      ...(query.department_id ? { departmentId: query.department_id } : {}),
      ...(query.status_id?.length ? { statusId: { in: query.status_id } } : {}),
      // (someone's tasks include the group projects they are on)
      ...(query.assignee_id?.length ? { AND: [{ OR: [{ assigneeId: { in: query.assignee_id } }, onGroupProject({ in: query.assignee_id })] }] } : {}),
      ...(query.priority_id?.length ? { priorityId: { in: query.priority_id } } : {}),
      ...(query.parent_task_id !== undefined ? { parentTaskId: query.parent_task_id } : {}),
      ...(query.q ? { title: { contains: query.q, mode: 'insensitive' } } : {}),
    };

    // A subtask lives inside its parent task: it never shows in the task lists, board or timeline. (A group's
    // member tasks are different — they are the real tasks of that group, so they stay.)
    // (a search that asks for subtasks is the exception: a matching subtask is listed, marked as a subtask of its main task)
    // (also listed when subtasks are asked for: somebody's own tasks on the Kanban board, a list opened from another page)
    if (query.parent_task_id === undefined && !query.include_subtasks) {
      where.AND = [...((where.AND as Prisma.TaskWhereInput[] | undefined) ?? []), { OR: [{ parentTaskId: null }, { parentTask: { is: { isGroup: true } } }] }];
    }

    // Date filter. Calendar days are the organisation's (IST): a day runs from its midnight to the next one.
    if (query.date_from || query.date_to) {
      const column = ({ due: 'dueDate', start: 'startDate', created: 'createdAt', completed: 'completedAt' } as const)[query.date_field ?? 'due'];
      const gte = query.date_from ? new Date(`${query.date_from}T00:00:00+05:30`) : undefined;
      const lt = query.date_to ? new Date(new Date(`${query.date_to}T00:00:00+05:30`).getTime() + 86_400_000) : undefined;
      if ((gte && Number.isNaN(gte.getTime())) || (lt && Number.isNaN(lt.getTime()))) {
        throw new BadRequestException('Enter valid dates for the date filter.');
      }
      const range: Prisma.DateTimeFilter = { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
      // "due" is the updated end date (moved later by the days a task waited On Hold), which the database cannot filter on directly
      const cond: Prisma.TaskWhereInput = column === 'dueDate' ? { id: { in: await this.idsEndingBetween(where, gte, lt) } } : { [column]: range };
      where.AND = [...((where.AND as Prisma.TaskWhereInput[] | undefined) ?? []), cond];
    }

    if (query.due_this_week) {
      // "Today" is the org's calendar day: a task due today is due this week. Due dates are
      // stored as UTC midnight, so compare against that day's UTC midnight.
      const todayUtc = await orgTodayUtcMidnight(this.prisma);
      where.status = { category: { in: ['todo', 'in_progress'] } };
      where.AND = [...((where.AND as Prisma.TaskWhereInput[] | undefined) ?? []), { id: { in: await this.idsEndingBetween({ ...where, status: { category: { in: ['todo', 'in_progress'] } } }, new Date(todayUtc), new Date(weekEndMs(todayUtc) + 1)) } }];
    }

    if (query.stage) {
      where.AND = [...((where.AND as Prisma.TaskWhereInput[] | undefined) ?? []), { status: this.stageStatusWhere(query.stage) }];
    }
    if (query.month) {
      const ids = await this.idsInMonth({ ...where }, query.month);
      where.AND = [...((where.AND as Prisma.TaskWhereInput[] | undefined) ?? []), { id: { in: ids } }];
    }
    return where;
  }

  /**
   * The tasks that were live in a month: from their start (or the day they were added) to their updated end date, running on to the day they were
   * completed, or to today while they are still open. A task that touches the month at all is in it.
   */
  private async idsInMonth(base: Prisma.TaskWhereInput, month: string): Promise<string[]> {
    const first = `${month}-01`;
    const after = new Date(`${first}T00:00:00Z`);
    after.setUTCMonth(after.getUTCMonth() + 1);
    const last = new Date(after.getTime() - 86_400_000).toISOString().slice(0, 10);
    const tz = await getOrgTimezone(this.prisma);
    const keyOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    const today = keyOf(new Date());
    const rows = await this.prisma.task.findMany({
      where: { AND: [base, { OR: [{ startDate: null }, { startDate: { lt: after } }] }] },
      select: { id: true, startDate: true, createdAt: true, dueDate: true, heldDays: true, completedAt: true, status: { select: { category: true } } },
    });
    return rows
      .filter((t) => {
        const start = t.startDate ? t.startDate.toISOString().slice(0, 10) : keyOf(t.createdAt);
        let end = t.dueDate ? this.endWithHolds(t.dueDate, t.heldDays).toISOString().slice(0, 10) : start;
        const done = t.status?.category === 'done';
        const reached = done && t.completedAt ? keyOf(t.completedAt) : !done && t.status?.category !== 'cancelled' ? today : end;
        if (reached > end) end = reached;
        return start <= last && end >= first;
      })
      .map((t) => t.id);
  }

  /**
   * How many tasks are in each stage under the other filters of the list, over ALL of them (not only the page already loaded): what the filter panel
   * shows next to each stage. Overdue is counted the same way as the list does (business days, each person's holidays), at most 500.
   */
  async stageCounts(user: AccessTokenPayload, query: TaskListQueryDto) {
    const base = await this.listWhere(user, { ...query, stage: undefined, status_id: undefined, overdue: undefined, over_budget: undefined, cursor: undefined });
    const stages = ['todo', 'in_progress', 'in_review', 'blocked', 'on_hold', 'done', 'cancelled'] as const;
    const counts = await Promise.all(stages.map((st) => this.prisma.task.count({ where: { ...base, AND: [...((base.AND as Prisma.TaskWhereInput[] | undefined) ?? []), { status: this.stageStatusWhere(st) }] } })));
    const all = counts.reduce((a, b) => a + b, 0);
    const overdue: any = await this.listByComputedFilter(base, { ...query, overdue: true } as TaskListQueryDto, 500);
    return {
      all,
      todo: counts[0],
      in_progress: counts[1],
      in_review: counts[2],
      blocked: counts[3],
      on_hold: counts[4],
      done: counts[5],
      cancelled: counts[6],
      overdue: (overdue.items ?? []).length,
    };
  }

  /** The tasks (under the other filters already chosen) whose updated end date, counting the working days they waited On Hold, falls in the range. */
  private async idsEndingBetween(base: Prisma.TaskWhereInput, gte?: Date, lt?: Date): Promise<string[]> {
    const rows = await this.prisma.task.findMany({
      // the updated end date is never earlier than the stored one, so the stored date must be before the end of the range; and not long before its start
      where: { AND: [base, { dueDate: { not: null, ...(lt ? { lt } : {}), ...(gte ? { gte: new Date(gte.getTime() - 200 * 86_400_000) } : {}) } }] },
      select: { id: true, dueDate: true, heldDays: true },
      take: 20000,
    });
    return rows
      .filter((r) => {
        const e = this.endWithHolds(r.dueDate!, r.heldDays).getTime();
        return (!gte || e >= gte.getTime()) && (!lt || e < lt.getTime());
      })
      .map((r) => r.id);
  }

  private async listByComputedFilter(where: Prisma.TaskWhereInput, query: TaskListQueryDto, limit: number) {
    const candidates = await this.prisma.task.findMany({
      where: { ...where, status: { category: { in: ['todo', 'in_progress'] } } },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take: 500,
      include: {
        status: true,
        priority: true,
        onHoldReason: { select: { id: true, label: true } },
        assignee: { select: { id: true, fullName: true, email: true, avatarUrl: true, workCountry: true, workState: true } },
        createdBy: { select: { id: true, fullName: true, email: true, avatarUrl: true } },
        department: { select: { id: true, name: true } },
        timeLogs: { select: { minutes: true, userId: true } },
      },
    });

    const flags = await this.overdueFlags(candidates as never);
    const used = await this.listUsedMinutes(candidates as never);
    const matches: typeof candidates = [];

    for (const task of candidates) {
      const isOverdue = flags.get(task.id)?.is_overdue ?? false;

      let isOverBudget = false;
      const budget = estimateTotalMinutes({
        value: task.estimateValue,
        unit: task.estimateUnit,
        startDate: task.startDate,
        dueDate: task.dueDate,
      });
      if (budget !== null) {
        isOverBudget = minutesAgainstPlan(task) > budget;
      }

      // Combines like every other filter on this endpoint (AND, narrowing further).
      if ((!query.overdue || isOverdue) && (!query.over_budget || isOverBudget)) {
        matches.push(task);
      }
    }

    const page = matches.slice(0, limit);
    const extras = await this.loadListExtras(page.map((t) => t.id));
    const planned = await this.plannedHours(page);
    return {
      items: page.map((t) => ({
        ...this.toListItem(t, t.timeLogs.reduce((sum, l) => sum + l.minutes, 0) + (planned.get(t.id) ?? 0)),
        totalLoggedMinutes: t.timeLogs.reduce((sum, l) => sum + l.minutes, 0) + (planned.get(t.id) ?? 0),
        planned_counted_minutes: planned.get(t.id) ?? 0,
        ...extras(t.id, t.isGroup),
        ...flags.get(t.id),
        ...(used.has(t.id) ? { worked_minutes: used.get(t.id) } : {}),
      })),
      next_cursor: null,
    };
  }

  /**
   * A task page address is its name ("pulse-integration", and "pulse-integration/building-the-app" for a subtask), with no number or id.
   * Old links keep working: a uuid, or the older "<title>-<number>". When several tasks share a name, the newest one that the person
   * is allowed to open is used (pages opened from inside Pulse carry the exact id, so this only matters for a pasted link).
   */
  private async resolveTaskRef(user: AccessTokenPayload, ref: string, parentRef?: string): Promise<string> {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref)) return ref;
    const name = RESERVED_TASK_SLUGS.has(ref.replace(/-task$/, '')) && ref.endsWith('-task') ? ref.slice(0, -5) : ref;
    const parentName = parentRef && RESERVED_TASK_SLUGS.has(parentRef.replace(/-task$/, '')) && parentRef.endsWith('-task') ? parentRef.slice(0, -5) : parentRef;
    const pick = async (rows: { id: string; title: string; parentTaskId: string | null; parentTask: { title: string } | null; createdAt: Date; departmentId: string; assigneeId: string | null }[]) => {
      const same = rows
        .filter((r) => slugify(r.title) === name && (parentName ? !!r.parentTask && slugify(r.parentTask.title) === parentName : true))
        // with no parent given a main task is preferred over a subtask of the same name
        .sort((a, b) => Number(!!a.parentTaskId) - Number(!!b.parentTaskId) || b.createdAt.getTime() - a.createdAt.getTime());
      for (const r of same) {
        try {
          await this.assertCanOpen(user, r);
          return r.id;
        } catch {
          /* not allowed to open this one: try the next with the same name */
        }
      }
      return null;
    };
    const select = { id: true, title: true, parentTaskId: true, parentTask: { select: { title: true } }, createdAt: true, departmentId: true, assigneeId: true } as const;
    const token = [...name.split('-')].sort((a, b) => b.length - a.length)[0] ?? name;
    let found = token ? await pick(await this.prisma.task.findMany({ where: { deletedAt: null, title: { contains: token, mode: 'insensitive' } }, select, orderBy: { createdAt: 'desc' }, take: 800 })) : null;
    // a title with accents or symbols may not contain the plain word: look at every title once
    if (!found) found = await pick(await this.prisma.task.findMany({ where: { deletedAt: null }, select, orderBy: { createdAt: 'desc' }, take: 20000 }));
    if (found) return found;
    const number = /(?:^|-)(\d{1,9})$/.exec(ref)?.[1];
    if (!number) throw new NotFoundException('Task not found');
    const legacy = await this.prisma.task.findUnique({ where: { taskNumber: Number(number) }, select: { id: true } });
    if (!legacy) throw new NotFoundException('Task not found');
    return legacy.id;
  }

  /** Throws unless this person may open the task: the same rule the task page applies. */
  private async assertCanOpen(user: AccessTokenPayload, found: { id: string; departmentId: string; assigneeId: string | null }) {
    let allowedUserId = found.assigneeId;
    if (!user.hasOrgWideRole && allowedUserId !== user.sub && !user.departmentIds.includes(found.departmentId)) {
      const collab = await this.prisma.taskCollaborator.findFirst({ where: { taskId: found.id, userId: user.sub, status: { in: ['invited', 'accepted'] } }, select: { id: true } });
      if (collab) allowedUserId = user.sub;
    }
    if (!grantCovers(user, 'tasks', { userId: found.assigneeId, departmentId: found.departmentId })) assertDepartmentScope(user, found.departmentId, allowedUserId);
    await assertMayOpen(this.prisma, user, found);
  }

  async get(user: AccessTokenPayload, ref: string, parentRef?: string) {
    const id = await this.resolveTaskRef(user, ref, parentRef);
    const found = await this.prisma.task.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, departmentId: true, assigneeId: true },
    });
    if (!found) throw new NotFoundException('Task not found');
    await this.assertCanOpen(user, found);

    // Enforce the daily cap lazily as well (the background sweeper does it too) — only after
    // the scope check, so an out-of-scope caller can't trigger writes on someone else's task.
    await this.checkAndAutoPauseDailyCap(id);

    const task = await this.prisma.task.findFirst({
      where: { id, deletedAt: null },
      include: {
        customFieldValues: true,
        subtasks: { where: { deletedAt: null }, include: { status: true } },
        status: true,
        priority: true,
        // Include managerId so the UI can show review-action controls and so the service
        // can notify the assignee's manager when the task enters a review status.
        assignee: { select: { id: true, fullName: true, email: true, managerId: true } },
        createdBy: { select: { id: true, fullName: true, email: true } },
        department: { select: { id: true, name: true } },
        parentTask: { select: { id: true, taskNumber: true, title: true, isGroup: true } },
      },
    });
    if (!task) throw new NotFoundException('Task not found');

    // Compute true total from all logged sessions so manual logs and auto-logs are 100% unified
    const totalLoggedMinutes = await this.sumTimeLogMinutes(task.id);
    if (task.totalLoggedMinutes !== totalLoggedMinutes) {
      this.prisma.task.update({ where: { id }, data: { totalLoggedMinutes } }).catch(() => {});
    }

    // Time already worked today (org calendar day) — the live timer needs it to show how much of
    // the daily limit is left after earlier clock-outs.
    const tz = await getOrgTimezone(this.prisma);
    const todayAgg = await this.prisma.timeLog.aggregate({
      where: { taskId: task.id, loggedAt: { gte: zonedDayStart(new Date(), tz) } },
      _sum: { minutes: true },
    });

    // Attach computed budget so clients don't need to do unit math themselves.
    const estimateMinutes = estimateTotalMinutes({
      value: task.estimateValue,
      unit: task.estimateUnit,
      startDate: task.startDate,
      dueDate: task.dueDate,
    });
    const changePending = (await this.prisma.subtaskChangeRequest.count({ where: { taskId: task.id, status: 'pending' } })) > 0;
    const od = (await this.overdueFlags([task as never])).get(task.id) ?? { is_overdue: false, working_days_late: 0 };
    const plannedCounted = (await this.plannedHours([task])).get(task.id) ?? 0;
    // a group project: who is on it, and the viewer's own clock and hours (each person has their own)
    const team = isGroupProject(task)
      ? await this.prisma.taskCollaborator.findMany({ where: { taskId: task.id, status: 'accepted' }, select: { userId: true, timerStartedAt: true, user: { select: { id: true, fullName: true, avatarUrl: true } } }, orderBy: { position: 'asc' } })
      : [];
    const mine = team.find((r) => r.userId === user.sub) ?? null;
    const perPerson = new Map<string, number>();
    if (team.length) for (const l of await this.prisma.timeLog.findMany({ where: { taskId: task.id }, select: { userId: true, minutes: true } })) perPerson.set(l.userId, (perPerson.get(l.userId) ?? 0) + l.minutes);
    const myLogged = mine ? (await this.prisma.timeLog.aggregate({ where: { taskId: task.id, userId: user.sub }, _sum: { minutes: true } }))._sum.minutes ?? 0 : null;
    const myToday = mine ? (await this.prisma.timeLog.aggregate({ where: { taskId: task.id, userId: user.sub, loggedAt: { gte: zonedDayStart(new Date(), tz) } }, _sum: { minutes: true } }))._sum.minutes ?? 0 : null;
    const myClock = isGroupProject(task) ? mine?.timerStartedAt ?? null : task.timerStartedAt;
    return {
      ...task,
      // the server's own verdict on overdue (it already excuses a pending request for new dates): every screen shows this
      is_overdue: od.is_overdue,
      working_days_late: od.working_days_late,
      timerStartedAt: myClock,
      timer_started_at: myClock ? myClock.toISOString() : null,
      // an hours-per-day task also shows the hours counted by the plan (past days of work entered late, the finishing day)
      totalLoggedMinutes: totalLoggedMinutes + plannedCounted,
      total_logged_minutes: totalLoggedMinutes + plannedCounted,
      planned_counted_minutes: plannedCounted,
      today_logged_minutes: myToday ?? todayAgg._sum.minutes ?? 0,
      team_members: team.map((r) => ({ user_id: r.userId, full_name: r.user.fullName, avatar_url: r.user.avatarUrl, clock_running: !!r.timerStartedAt, logged_minutes: perPerson.get(r.userId) ?? 0 })),
      am_member: !!mine,
      my_logged_minutes: myLogged,
      can_review: await this.canReviewTask(user, task),
      can_complete_directly: true,
      has_pending_approval: (await this.prisma.approvalStep.count({ where: { taskId: task.id, status: 'pending' } })) > 0,
      sla: await this.sla.forTask(task),
      group: task.isGroup ? await this.groupSummary(task.id) : null,
      estimate_minutes: estimateMinutes,
      session_cap_minutes: task.estimateUnit === 'hours' ? this.sessionCapMinutes({ ...task, totalLoggedMinutes: myLogged ?? totalLoggedMinutes }) : null,
      estimate_value: task.estimateValue,
      day_portion: isHalfDay(task as never) ? (task as unknown as { dayPortion: string }).dayPortion : null,
      estimate_unit: task.estimateUnit,
      start_date: task.startDate,
      due_date: task.dueDate,
      held_days: task.heldDays,
      held_minutes: (task as unknown as { heldMinutes?: number | null }).heldMinutes ?? null,
      // a day-based task has no clock: the hours it has used are the hours it was In Progress, up to now
      worked_minutes: task.estimateUnit === 'days' ? await this.workedMinutesWithSubtasks(task as never).catch(() => null) : null,
      grace_days: task.graceDays,
      waited_over_a_day_in_review: !!task.lastReviewSubmittedAt && Date.now() - task.lastReviewSubmittedAt.getTime() > 24 * 3_600_000,
      effective_due_date: task.dueDate ? effectiveDueDate(task.dueDate, task.heldDays, getOrgHolidays()) : null,
      overdue_exempt: Boolean(task.status?.isReviewStatus || task.status?.requiresHoldReason) || changePending,
      date_notes: (await this.prisma.taskDateNote.findMany({ where: { taskId: task.id }, orderBy: { createdAt: 'asc' }, take: 100 })).map((n) => ({
        id: n.id,
        kind: n.kind,
        from_date: n.fromDate ? n.fromDate.toISOString().slice(0, 10) : null,
        to_date: n.toDate ? n.toDate.toISOString().slice(0, 10) : null,
        days: n.days,
        reason: n.reason,
        created_at: n.createdAt.toISOString(),
      })),
    };
  }

  /** Members of a group task with where each one stands. */
  private async groupSummary(parentId: string) {
    const kids = await this.prisma.task.findMany({
      where: { parentTaskId: parentId, deletedAt: null },
      select: { id: true, assignee: { select: { id: true, fullName: true } }, status: { select: { label: true, color: true, category: true } }, totalLoggedMinutes: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      total: kids.length,
      done: kids.filter((k) => k.status.category === 'done').length,
      members: kids.map((k) => ({ task_id: k.id, assignee: k.assignee, status: k.status, logged_minutes: k.totalLoggedMinutes })),
    };
  }

  /**
   * Validates that an assignee exists and can receive work. Deactivated accounts can't sign in,
   * so assigning to them would silently strand the task.
   */
  async assertAssignable(assigneeId: string | null | undefined) {
    if (!assigneeId) return;
    const suspension = await this.prisma.user.findUnique({ where: { id: assigneeId }, select: { accessSuspendedAt: true, accessSuspendedUntil: true } });
    if (suspension && AccessService.isSuspended(suspension)) {
      throw new BadRequestException('That person\'s access is suspended, so they cannot be given work right now.');
    }
    const assignee = await this.prisma.user.findUnique({
      where: { id: assigneeId },
      select: { id: true, isActive: true, roles: { select: { role: { select: { name: true } } } } },
    });
    if (!assignee) throw new BadRequestException('The selected assignee does not exist.');
    if (!assignee.isActive) throw new BadRequestException('The selected assignee has been deactivated.');
    if (assignee.roles?.some((r) => r.role.name === 'Viewer')) throw new BadRequestException('That person is a Viewer, who only looks, so they cannot be given work.');
  }

  /**
   * A group project: ONE task that several people work on together (one status, one set of dates, one history). Anyone on it can move it, and
   * each earns a share of its marks for the days they are on it. People are added directly, with no invitation (owner, 1 Dec 2026).
   */
  private async createGroupProject(user: AccessTokenPayload, dto: CreateTaskDto, memberIds: string[]): Promise<any> {
    assertDepartmentScope(user, dto.department_id);
    const manager = this.isManagerOrAbove(user, dto.department_id);
    // a project is created by someone on it, or by a manager; inside a task, any choice of its people is fine
    if (!manager && !dto.parent_task_id && !memberIds.includes(user.sub)) throw new ForbiddenException('You can create a group project only when you are on it yourself.');
    for (const id of memberIds) await this.assertAssignable(id);
    const inTeam = await this.prisma.user.findMany({ where: { id: { in: memberIds }, ...AccessService.memberOf(dto.department_id) }, select: { id: true } });
    if (inTeam.length !== memberIds.length) throw new BadRequestException('Everyone on a group project must belong to the team of the task.');
    if (!dto.start_date || !dto.due_date) throw new BadRequestException('A group project needs a start date and an end date.');
    const owner = memberIds.includes(user.sub) ? user.sub : memberIds[0];
    return this.create(user, { ...dto, assignee_ids: undefined, collaborator_ids: undefined, assignee_id: owner }, { team: [owner, ...memberIds.filter((id) => id !== owner)] });
  }

  /** Keeps the umbrella task in step with its members: any started -> In Progress, all finished -> Completed. */
  private async rollupGroup(parentId: string, actorId: string) {
    const parent = await this.prisma.task.findFirst({ where: { id: parentId, deletedAt: null, isGroup: true }, include: { status: true } });
    if (!parent) return;
    const children = await this.prisma.task.findMany({ where: { parentTaskId: parentId, deletedAt: null }, select: { status: { select: { category: true } } } });
    const live = children.filter((c) => c.status.category !== 'cancelled');
    if (live.length === 0) return;
    const allDone = live.every((c) => c.status.category === 'done');
    const anyStarted = live.some((c) => c.status.category !== 'todo');
    const wanted = allDone ? 'done' : anyStarted ? 'in_progress' : 'todo';
    if (parent.status.category === wanted) return;
    const statuses = await this.prisma.workflowStatus.findMany({ where: { workflowId: parent.workflowId, category: wanted }, orderBy: { displayOrder: 'asc' } });
    const target = statuses.find((st) => !st.isReviewStatus && !st.requiresHoldReason) ?? statuses[0];
    if (!target) return;
    await this.prisma.task.update({ where: { id: parentId }, data: { statusId: target.id, completedAt: wanted === 'done' ? new Date() : null } });
    await this.logActivity(parentId, actorId, 'status_changed', { from: parent.statusId, to: target.id, auto: true });
    if (wanted === 'done' && parent.createdById !== actorId) {
      await this.notifications.notify(parent.createdById, 'status_changed', { taskId: parentId, taskTitle: parent.title, toStatus: target.label });
    }
  }

  /**
   * Start and end dates are calendar days, stored as that day's midnight (UTC). A date that arrives with a time of day (local midnight, say) is read as
   * the day it is in the organisation's time zone: otherwise one screen shows one day and the counting reads the day before.
   */
  private async plainDay<T extends string | null | undefined>(value: T): Promise<T> {
    if (!value || value.length <= 10 || /T00:00:00(\.000)?Z$/.test(value)) return value;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    const tz = await getOrgTimezone(this.prisma);
    const key = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    return `${key}T00:00:00.000Z` as T;
  }

  /** The past working days of an hours-a-day task that is just being created (from its start to yesterday or its end): each needs typed hours. */
  private async pastDaysNeedingHours(dto: CreateTaskDto, opts: { asGroupChild?: boolean; asGroupParent?: boolean; team?: string[] }, startIso: string | null, dueIso: string | null): Promise<string[]> {
    const hoursBased = dto.estimate_unit === 'hours' && Number(dto.estimate_value) > 0;
    if (!hoursBased || !startIso || opts.asGroupChild || opts.asGroupParent || opts.team || dto.collaborator_ids?.length) return [];
    const today = await orgTodayUtcMidnight(this.prisma);
    const yesterday = new Date(today - 86_400_000);
    const last = dueIso && new Date(dueIso) < yesterday ? new Date(dueIso) : yesterday;
    return plannedDayList(startIso.slice(0, 10), last.toISOString().slice(0, 10), getOrgHolidays());
  }

  async create(user: AccessTokenPayload, dto: CreateTaskDto, opts: { createdById?: string; asGroupChild?: boolean; asGroupParent?: boolean; /** Everyone on a new group project. */ team?: string[] } = {}): Promise<any> {
    dto = { ...dto, start_date: await this.plainDay(dto.start_date), due_date: await this.plainDay(dto.due_date) };
    const memberIds = [...new Set(dto.assignee_ids ?? [])];
    if (memberIds.length >= 2) return this.createGroupProject(user, dto, memberIds);
    if (memberIds.length === 1 && !dto.assignee_id) dto = { ...dto, assignee_id: memberIds[0] };
    assertDepartmentScope(user, dto.department_id);

    // Only managers and above can create tasks on behalf of other people. Regular employees
    // (who hold task.assign for self-service claiming) may only create tasks for themselves
    // or leave them unassigned — matching what the New Task form offers them.
    const isPrivileged = this.isManagerOrAbove(user, dto.department_id);
    // A subtask can be given to the people already working on its parent; otherwise the usual rule applies.
    let canAssignToOthers = isPrivileged || !!opts.team?.includes(user.sub);
    if (!canAssignToOthers && dto.parent_task_id && dto.assignee_id && dto.assignee_id !== user.sub) {
      const p = await this.prisma.task.findFirst({ where: { id: dto.parent_task_id, deletedAt: null }, select: { assigneeId: true, createdById: true, collaborators: { where: { status: { in: ['invited', 'accepted'] } }, select: { userId: true } } } });
      canAssignToOthers = !!p && (p.assigneeId === dto.assignee_id || p.createdById === dto.assignee_id || p.collaborators.some((c) => c.userId === dto.assignee_id));
    }
    if (!canAssignToOthers && dto.assignee_id && dto.assignee_id !== user.sub) {
      throw new ForbiddenException(
        'Employees can only create tasks assigned to themselves. Manager or Admin permission is required to assign tasks to other team members.',
      );
    }
    // Every task has an owner (only the umbrella of a group task has none: each person in the group owns their own copy). Whoever creates a
    // task without choosing a person owns it. Nothing is ever left for "the team".
    if (!dto.assignee_id && !opts.asGroupParent) dto = { ...dto, assignee_id: user.sub };
    await this.assertAssignable(dto.assignee_id);

    let parent: { startDate: Date | null; dueDate: Date | null; heldDays?: number } | null = null;
    if (dto.parent_task_id) {
      const p = await this.prisma.task.findFirst({
        where: { id: dto.parent_task_id, deletedAt: null },
        select: { id: true, startDate: true, dueDate: true, heldDays: true, isGroup: true, parentTaskId: true, departmentId: true, assigneeId: true, status: { select: { category: true } } },
      });
      if (!p) throw new BadRequestException('parent_task_id does not reference an existing task');
      if (!opts.asGroupChild) {
        // a subtask of your own opens its main task, so it may only go under one you can already open
        await assertMayOpen(this.prisma, user, p);
        if (p.isGroup) throw new BadRequestException('A group task already has a task for each person; add subtasks inside one of those.');
        if (p.parentTaskId) throw new BadRequestException('A subtask cannot have subtasks of its own — add it to the main task instead.');
        if (p.status.category === 'done' || p.status.category === 'cancelled') throw new BadRequestException('This task is already finished, so it cannot take new subtasks.');
      }
      parent = p;
      // A subtask belongs to whoever owns the main task unless somebody working on it is chosen.
      if (!opts.asGroupChild) {
        if (!dto.start_date || !dto.due_date) throw new BadRequestException('A subtask needs both a start date and an end date.');
        if (!dto.assignee_id) dto.assignee_id = p.assigneeId ?? user.sub;
      }
    }

    // Subtasks default to their parent's schedule so they are immediately workable.
    const startDateIso = dto.start_date ?? parent?.startDate?.toISOString() ?? null;
    const dueDateIso = dto.due_date ?? parent?.dueDate?.toISOString() ?? null;

    // A subtask is just a start and end date inside its main task. It may sit on earlier or later dates than the
    // main task's schedule, but never before the day the main task actually started.
    const isSubtask = !!parent && !opts.asGroupChild;
    if (isSubtask && parent?.startDate && startDateIso && new Date(startDateIso).getTime() < parent.startDate.getTime()) {
      throw new BadRequestException(`A subtask cannot start before the main task's start date (${dmy(parent.startDate)}). To start earlier, change the main task's start date first.`);
    }

    // A subtask can never end after its main task: if it needs longer, the main task's date is moved first.
    // (the end date counts the working days the main task waited On Hold)
    const parentEnd = parent?.dueDate ? effectiveDueDate(parent.dueDate, parent.heldDays ?? 0, getOrgHolidays()) : null;
    if (isSubtask && parentEnd && dueDateIso && new Date(dueDateIso).getTime() > parentEnd.getTime()) {
      throw new BadRequestException(`A subtask cannot end after its main task (${dmy(parentEnd)}). Choose an earlier end date, or ask for the main task's date to be moved first.`);
    }

    // A new task may not start in the past (compared on the org's calendar day, so someone
    // creating a task "for today" late in the evening isn't rejected by UTC rollover).
    if (dto.start_date && !opts.asGroupChild && !this.isAdminUser(user)) {
      const today = await orgTodayUtcMidnight(this.prisma);
      if (isBeyondBackdateWindow(new Date(dto.start_date), today, BACKDATE_WINDOW_DAYS)) {
        throw new BadRequestException(
          isSubtask
            ? `A subtask can start today or at most ${BACKDATE_WINDOW_DAYS} working days back. Anything older cannot be added: it was not logged in time.`
            : `A task can start today or at most ${BACKDATE_WINDOW_DAYS} working days back. Anything older cannot be added: it was not logged in time.`,
        );
      }
    }

    if (startDateIso && dueDateIso && new Date(dueDateIso) < new Date(startDateIso)) {
      throw new BadRequestException('Due date must be on or after the start date.');
    }

    // Employees creating their own top-level tasks must supply the full schedule up front.
    if (!isPrivileged && !dto.parent_task_id) {
      if (!dto.start_date) throw new BadRequestException('Start date is mandatory when creating a task.');
      if (!dto.due_date) throw new BadRequestException('Due date is mandatory when creating a task.');
      if (!dto.estimate_value || dto.estimate_value <= 0) {
        throw new BadRequestException('Effort estimate is mandatory when creating a task.');
      }
    }

    const workflow = dto.workflow_id
      ? await this.prisma.workflowDefinition.findUnique({ where: { id: dto.workflow_id } })
      : await this.resolveDefaultWorkflow(dto.department_id);
    if (!workflow) throw new BadRequestException('workflow_id does not reference an existing workflow');

    const initialStatus = await this.prisma.workflowStatus.findFirst({
      where: { workflowId: workflow.id },
      orderBy: { displayOrder: 'asc' },
    });
    if (!initialStatus) {
      throw new BadRequestException('Workflow has no statuses defined');
    }

    const priority = dto.priority_id
      ? await this.prisma.priorityDefinition.findUnique({ where: { id: dto.priority_id } })
      : await this.resolveDefaultPriority(dto.department_id);
    if (!priority) throw new BadRequestException('priority_id does not reference an existing priority');

    // Dates that have already started are a past entry: recorded with no request and no approval (see past-entry.util.ts).
    const pastKind = opts.asGroupChild
      ? 'none'
      : classifyPastEntry({
          startDate: startDateIso ? new Date(startDateIso) : null,
          dueDate: dueDateIso ? new Date(dueDateIso) : null,
          todayMidnight: await orgTodayUtcMidnight(this.prisma),
        });

    await this.validateCustomFieldValues(dto.department_id, dto.custom_field_values);

    // Subtasks carry no hours or days of their own: they are counted in days between their start and end dates.
    // (a subtask can also be counted in hours a day: at least 3 hours a day earns its full 5% a day)
    const subtaskHours = isSubtask && dto.estimate_unit === 'hours' && Number(dto.estimate_value) >= 0.25 && Number(dto.estimate_value) <= MAX_PLANNED_HOURS_PER_DAY ? Number(dto.estimate_value) : null;
    // (the same for a subtask: too many hours is refused, not quietly turned into a task counted in days)
    if (dto.estimate_unit === 'hours' && Number(dto.estimate_value) > MAX_PLANNED_HOURS_PER_DAY) {
      throw new BadRequestException(`Hours a day can be at most ${MAX_PLANNED_HOURS_PER_DAY}. Anything worked past that on the same day is overtime.`);
    }
    // A half-day task is half a day of work on one single day, counted in days (no clock), worth half a day.
    const halfDay = !isSubtask && !dto.parent_task_id && dto.day_portion ? dto.day_portion : null;
    if (halfDay) {
      if (!startDateIso || !dueDateIso || startDateIso.slice(0, 10) !== dueDateIso.slice(0, 10)) throw new BadRequestException('A half-day task takes place on one day: the start and end date must be the same.');
      dto.estimate_unit = 'days';
      dto.estimate_value = 0.5;
    }
    const subtaskDays = isSubtask ? (startDateIso && dueDateIso ? countPlannedDays(startDateIso.slice(0, 10), dueDateIso.slice(0, 10)) : 1) : null;

    // An hours-a-day task that starts on a past day needs the hours worked on each of those days (today is clocked in and out). Without them those days could never count.
    const pastDays = await this.pastDaysNeedingHours(dto, opts, startDateIso, dueDateIso);
    const pastHours = new Map((dto.past_hours ?? []).map((p) => [p.date, p.hours]));
    for (const day of pastDays) {
      const h = pastHours.get(day);
      if (h === undefined || !(h >= 0.25 && h <= MAX_PLANNED_HOURS_PER_DAY)) throw new BadRequestException(`Enter the hours worked on ${day} (0.25 to ${MAX_PLANNED_HOURS_PER_DAY}): this task started on a past day.`);
      await this.assertLoggable(Math.round(h * 60), day, false, dto.assignee_id ?? user.sub);
    }

    const task = await this.prisma.task.create({
      data: {
        title: dto.title.trim(),
        description: dto.description,
        departmentId: dto.department_id,
        workflowId: workflow.id,
        statusId: initialStatus.id,
        // given by a manager or higher to somebody else: its priority then changes the marks (never for work people take for themselves)
        assignedByHigher: !opts.createdById && !!dto.assignee_id && dto.assignee_id !== user.sub && this.isManagerOrAbove(user, dto.department_id),
        enteredForPastDates: pastKind !== 'none',
        overdueWaived: pastKind === 'recorded',
        // Work entered for dates that already passed (today or up to two days back) earns its marks like any other: nothing waits for a manager.
        priorityId: priority.id,
        assigneeId: dto.assignee_id ?? null,
        createdById: opts.createdById ?? user.sub,
        parentTaskId: dto.parent_task_id ?? null,
        dueDate: dueDateIso ? new Date(dueDateIso) : null,
        startDate: startDateIso ? new Date(startDateIso) : null,
        dayPortion: halfDay,
        estimateValue: subtaskHours ?? subtaskDays ?? dto.estimate_value ?? null,
        // Only an explicit hours/day estimate makes a task timer-tracked; days (or no estimate yet) never get a clock.
        estimateUnit: subtaskHours ? 'hours' : subtaskDays ? 'days' : dto.estimate_value ? (dto.estimate_unit ?? 'hours') : (dto.estimate_unit ?? null),
        estimateSubmittedAt: subtaskDays || dto.estimate_value ? new Date() : null,
        estimateSubmittedById: subtaskDays || dto.estimate_value ? user.sub : null,
        slaPolicyId: dto.sla_policy_id ?? (await this.sla.matchPolicy(priority.id, dto.department_id))?.id ?? null,
      },
    });

    if (dto.custom_field_values) {
      await this.upsertCustomFieldValues(task.id, dto.department_id, dto.custom_field_values);
    }

    // A group project: everyone on it from its first day, one task and one status for all of them.
    if (opts.team) {
      const since = task.startDate ?? new Date(await orgTodayUtcMidnight(this.prisma));
      await this.prisma.taskCollaborator.createMany({
        data: opts.team.map((userId, i) => ({ taskId: task.id, userId, invitedById: user.sub, position: i + 1, status: 'accepted' as const, part: 'active' as const, isOwner: userId === task.assigneeId, joinedOn: since, startedAt: new Date(), respondedAt: new Date() })),
      });
      await this.prisma.task.update({ where: { id: task.id }, data: { workMode: GROUP_MODE, collaborated: true, assignedByHigher: isPrivileged && opts.team.some((id) => id !== user.sub) } });
    }

    await this.logActivity(task.id, user.sub, 'created', opts.team ? { group_project: opts.team.length } : {});
    // the hours of the past days, typed at creation: filed under the owner on those days
    let typedMinutes = 0;
    for (const day of pastDays) {
      const minutes = Math.round(pastHours.get(day)! * 60);
      const log = await this.prisma.timeLog.create({ data: { taskId: task.id, userId: task.assigneeId ?? user.sub, minutes, note: 'Entered when the task was created', loggedAt: new Date(`${day}T00:00:00Z`) } });
      await this.logActivity(task.id, user.sub, 'time_logged', { minutes, timeLogId: log.id, at_creation: true });
      typedMinutes += minutes;
    }
    if (typedMinutes) await this.prisma.task.update({ where: { id: task.id }, data: { totalLoggedMinutes: typedMinutes } });
    if (pastKind !== 'none') {
      await this.logActivity(task.id, user.sub, 'entered_for_past_dates', {
        kind: pastKind,
        note: pastKind === 'recorded' ? 'Recorded for dates that were already over: counted on its own dates and never overdue' : 'Started on a past date: counted from its start date',
      });
      await this.tellManagerOfPastEntry(user, task, pastKind, isSubtask);
    }

    // Both dates already over and the person says it is done: it is saved as Completed at once, finished today, counted on its own dates.
    if (dto.already_completed && pastKind === 'recorded' && !opts.asGroupChild && !opts.asGroupParent) {
      const done = await this.prisma.workflowStatus.findFirst({ where: { workflowId: workflow.id, category: 'done' }, orderBy: { displayOrder: 'asc' } });
      if (done) {
        await this.prisma.task.update({ where: { id: task.id }, data: { statusId: done.id, completedAt: new Date() } });
        await this.logActivity(task.id, user.sub, 'status_changed', { from: initialStatus.id, to: done.id, already_completed: true });
      }
    }

    // Only notify the assignee if they are someone other than the creator.
    // Self-assigned tasks (creator = assignee) do not generate a notification —
    // the creator already knows they created the task for themselves.
    if (opts.team) {
      const byName = await this.nameOfPerson(user.sub);
      for (const id of opts.team) if (id !== user.sub) await this.notifications.notifyOne(id, 'group_added', { taskId: task.id, taskTitle: task.title, byName, dueDate: task.dueDate?.toISOString().slice(0, 10) });
    } else if (task.assigneeId && task.assigneeId !== user.sub) {
      await this.notifications.notify(task.assigneeId, 'task_assigned', { taskId: task.id, taskTitle: task.title, byName: await this.nameOfPerson(user.sub), dueDate: task.dueDate?.toISOString().slice(0, 10) });
    }
    await this.notifyManagerOfAssignment(task, user.sub);
    if (!task.assigneeId && !task.isGroup) await this.askTeamToTakeOwnership(task, user);
    // Whoever owns it is asked to move it to In Progress on its start date: straight away when that is today (or already past).
    if (initialStatus.category === 'todo' && !task.isGroup) await this.notifications.remindToStart(task);

    return this.get(user, task.id);
  }

  /** A task given to the team has no owner: everybody who works in the department is asked who will take it. */
  private async askTeamToTakeOwnership(task: { id: string; title: string; departmentId: string }, by: AccessTokenPayload) {
    const [people, me] = await Promise.all([
      this.prisma.user.findMany({
        where: { isActive: true, id: { not: by.sub }, ...AccessService.memberOf(task.departmentId), roles: { none: { role: { name: { in: ['Manager', 'Head', 'Management', 'Viewer'] } } } } },
        select: { id: true },
      }),
      this.prisma.user.findUnique({ where: { id: by.sub }, select: { fullName: true } }),
    ]);
    for (const p of people) {
      await this.notifications.notify(p.id, 'task_needs_owner', { taskId: task.id, taskTitle: task.title, assignedByName: me?.fullName ?? by.email }).catch(() => undefined);
    }
  }

  async update(user: AccessTokenPayload, id: string, dto: UpdateTaskDto) {
    if (dto.start_date) dto = { ...dto, start_date: await this.plainDay(dto.start_date) };
    if (dto.due_date) dto = { ...dto, due_date: await this.plainDay(dto.due_date) };
    const existing = await this.get(user, id);

    if (!this.isManagerOrAbove(user, existing.departmentId) && !(await isDoer(this.prisma, existing, user.sub))) {
      throw new ForbiddenException('You cannot modify tasks assigned to other employees');
    }
    if (isGroupProject(existing) && dto.assignee_id !== undefined && dto.assignee_id !== existing.assigneeId) {
      throw new BadRequestException('This is a group project: add or remove people on it instead of giving it to someone else.');
    }

    const toDate = (v: string | null | undefined) => (v ? new Date(v) : null);
    const sameInstant = (a: Date | null, b: Date | null) =>
      (a === null && b === null) || (a !== null && b !== null && a.getTime() === b.getTime());

    // Only fields that actually change are validated. Re-sending an unchanged start date (as the
    // schedule editor does when only the due date is edited) must never be rejected just because
    // the task was created in the past.
    const startChanged = dto.start_date !== undefined && !sameInstant(toDate(dto.start_date), existing.startDate);
    // The end date a person sees and types is the updated one (the stored date moved later by the working days the task waited On Hold).
    const curEnd = existing.dueDate ? this.endWithHolds(existing.dueDate, existing.heldDays) : null;
    const dueChanged = dto.due_date !== undefined && !sameInstant(toDate(dto.due_date), curEnd);

    const effectiveStartDate = dto.start_date !== undefined ? toDate(dto.start_date) : existing.startDate;
    const effectiveDueDate = dto.due_date !== undefined ? toDate(dto.due_date) : curEnd;

    if (effectiveStartDate && effectiveDueDate && effectiveDueDate < effectiveStartDate) {
      throw new BadRequestException('Due date must be on or after the start date.');
    }

    // Once a past entry has been created its dates are fixed: only a manager or an admin can change them.
    // (the one thing the owner can still change is the start date, to a day inside the 2 working day window; the end date goes to a manager)
    const startMovedWithinWindow = startChanged && !dueChanged && !!effectiveStartDate
      && !isBeyondBackdateWindow(effectiveStartDate, await orgTodayUtcMidnight(this.prisma), PAST_ENTRY_WINDOW_DAYS);
    if ((startChanged || dueChanged) && existing.enteredForPastDates && !startMovedWithinWindow && !this.isManagerOrAbove(user, existing.departmentId)) {
      throw new ForbiddenException('This was recorded for dates that have already passed. You can change only its start date, up to 2 working days back. A manager or an admin can change the end date.');
    }

    // The end date can be moved to a later day, but never back to a day that has already passed (the work was done, so the marks stay).
    // The person doing the task may extend it by themselves once only, on its end date or the two working days before, by one to three working days, with
    // a reason. Higher roles are told in the app (no mail). Every other change has to be asked for with "Request a change".
    let selfExtension: { days: number; reason: string } | null = null;
    if (dueChanged && effectiveDueDate && curEnd && !this.isAdminUser(user)) {
      const todayMs = await orgTodayUtcMidnight(this.prisma);
      if (effectiveDueDate.getTime() < curEnd.getTime() && effectiveDueDate.getTime() < todayMs) {
        throw new BadRequestException('The end date cannot be moved back to a day that has already passed. The work on those days was done, so the marks stay as they are.');
      }
      if (effectiveDueDate.getTime() > curEnd.getTime() && !this.isManagerOrAbove(user, existing.departmentId)) {
        const used = await this.prisma.taskDateNote.count({ where: { taskId: id, kind: 'self_extension' } });
        if (used > 0) throw new ForbiddenException('You have already used your one extension on this task. Use "Request a change" to ask your manager for more time.');
        const currentEnd = curEnd;
        const passed = currentEnd.getTime() < todayMs;
        // the end date and the two working days before it (for an end on Wednesday: Monday, Tuesday and Wednesday)
        if (passed || countWorkingDays(new Date(todayMs), currentEnd) > SELF_EXTEND_WORKING_DAYS) {
          throw new ForbiddenException(passed
            ? 'The end date has already passed, so more time has to be asked for with "Request a change".'
            : 'You can extend the end date yourself only on the end date or the two working days before it. Before that, change it by asking with "Request a change".');
        }
        const nextDay = new Date(currentEnd.getTime() + 86_400_000);
        const extra = countWorkingDays(nextDay, effectiveDueDate);
        if (extra < 1 || extra > 3) throw new BadRequestException('You can extend by one to three working days. For more, use "Request a change" to ask your manager.');
        const reason = (dto.date_reason ?? '').trim();
        if (reason.length < 5) throw new BadRequestException('Say why more time is needed (for example you could not finish it in time, or the end date was hard to judge when the task was created).');
        selfExtension = { days: extra, reason };
      }
    }

    // Moving the start date earlier adds working days (and so marks) to a task. The person doing it can do that alone only inside the 2 working day window
    // (the same limit as adding work for a past day); further back, or any other date change, has to be asked for with "Request a change".
    if (startChanged && existing.startDate && effectiveStartDate && effectiveStartDate.getTime() < existing.startDate.getTime() && !this.isManagerOrAbove(user, existing.departmentId) && !this.isAdminUser(user)) {
      if (isBeyondBackdateWindow(effectiveStartDate, await orgTodayUtcMidnight(this.prisma), PAST_ENTRY_WINDOW_DAYS)) {
        throw new ForbiddenException(`You can move the start date back yourself only up to ${PAST_ENTRY_WINDOW_DAYS} working days from today. For anything earlier, use "Request a change" to ask your manager.`);
      }
    }

    // A main task cannot start after one of its own subtasks: move the subtask first.
    if (startChanged && !existing.parentTaskId && effectiveStartDate) {
      const earlier = await this.prisma.task.count({ where: { parentTaskId: id, deletedAt: null, startDate: { lt: effectiveStartDate } } });
      if (earlier > 0) {
        throw new BadRequestException(`${earlier} subtask${earlier === 1 ? ' starts' : 's start'} before ${dmy(effectiveStartDate)}. Move ${earlier === 1 ? 'it' : 'them'} first, or choose an earlier start date for the main task.`);
      }
    }

    // A main task cannot end before one of its own subtasks: move the subtask first.
    if (dueChanged && !existing.parentTaskId && effectiveDueDate) {
      // (a subtask's own end date counts the working days it waited On Hold)
      const kids = await this.prisma.task.findMany({ where: { parentTaskId: id, deletedAt: null, dueDate: { not: null } }, select: { dueDate: true, heldDays: true } });
      const later = kids.filter((k) => this.endWithHolds(k.dueDate!, k.heldDays).getTime() > effectiveDueDate.getTime()).length;
      if (later > 0) {
        throw new BadRequestException(`${later} subtask${later === 1 ? ' ends' : 's end'} after ${dmy(effectiveDueDate)}. Move ${later === 1 ? 'it' : 'them'} first, or choose a later end date for the main task.`);
      }
    }

    let isSubtaskOfMain = false;
    if (existing.parentTaskId && (startChanged || dueChanged) && !this.isManagerOrAbove(user, existing.departmentId)) {
      throw new ForbiddenException("A subtask's dates can be changed by a manager or Admin. Use \"Request a change\" to ask them.");
    }
    if (existing.parentTaskId && (startChanged || dueChanged)) {
      const p = await this.prisma.task.findUnique({ where: { id: existing.parentTaskId }, select: { startDate: true, dueDate: true, heldDays: true, isGroup: true } });
      if (p && !p.isGroup) {
        isSubtaskOfMain = true;
        if (dueChanged && effectiveDueDate && p.dueDate && effectiveDueDate.getTime() > this.endWithHolds(p.dueDate, p.heldDays).getTime()) {
          throw new BadRequestException(`A subtask cannot end after its main task (${dmy(this.endWithHolds(p.dueDate, p.heldDays))}). Choose an earlier end date, or move the main task's date first.`);
        }
        if (startChanged && effectiveStartDate && p.startDate && effectiveStartDate.getTime() < p.startDate.getTime()) {
          throw new BadRequestException(`A subtask cannot start before the main task's start date (${dmy(p.startDate)}). To start earlier, change the main task's start date first.`);
        }
      }
    }

    // Work in progress needs a complete schedule — clearing it would leave a running task
    // that the timer rules can't handle.
    if ((startChanged || dueChanged) && existing.status.category === 'in_progress' && !this.isAdminUser(user)) {
      if (!effectiveStartDate || !effectiveDueDate) {
        throw new BadRequestException('Start date and due date cannot be removed while a task is in progress.');
      }
    }

    // Effort estimates have their own edit window / ownership rules (30-minute self-edit, admin
    // override) — route through the same checks as POST /tasks/:id/estimate rather than letting
    // PATCH bypass them.
    if (dto.estimate_value !== undefined) {
      if (dto.estimate_value === null) {
        throw new BadRequestException('An effort estimate cannot be cleared once set.');
      }
      await this.submitEstimate(user, id, dto.estimate_value, dto.estimate_unit ?? existing.estimateUnit ?? 'hours');
    }

    // Admin only: move a task inside another task (it becomes a plain start/end-date subtask) or take it back out.
    let reparented = false;
    if (dto.parent_task_id !== undefined && dto.parent_task_id !== existing.parentTaskId) {
      if (!this.isAdminUser(user)) throw new ForbiddenException('Only an Admin can move a task in or out of another task.');
      if (dto.parent_task_id === null) {
        await this.prisma.task.update({ where: { id }, data: { parentTaskId: null } });
      } else {
        if (dto.parent_task_id === id) throw new BadRequestException('A task cannot be a subtask of itself.');
        const parent = await this.prisma.task.findFirst({ where: { id: dto.parent_task_id, deletedAt: null }, select: { id: true, parentTaskId: true, isGroup: true, title: true, assigneeId: true, departmentId: true } });
        if (!parent) throw new BadRequestException('That main task does not exist.');
        await assertMayOpen(this.prisma, user, parent);
        if (parent.parentTaskId) throw new BadRequestException('A subtask cannot hold other subtasks. Pick a main task.');
        if (parent.isGroup || existing.isGroup) throw new BadRequestException('Group tasks keep their own per-person tasks, so they cannot be moved this way.');
        const own = await this.prisma.task.count({ where: { parentTaskId: id, deletedAt: null } });
        if (own > 0) throw new BadRequestException('This task already has subtasks of its own, so it cannot become a subtask.');
        const s = effectiveStartDate ?? effectiveDueDate;
        const e = effectiveDueDate ?? effectiveStartDate;
        const days = s && e ? countPlannedDays(s, e) : 1;
        if (existing.timerStartedAt) await this.bankRunningTimer(id, user.sub, 'Task moved inside another task');
        await this.prisma.task.update({ where: { id }, data: { parentTaskId: parent.id, estimateUnit: 'days', estimateValue: days, ...(existing.assigneeId ? {} : { assigneeId: parent.assigneeId ?? user.sub }) } });
      }
      reparented = true;
    }

    if (dto.custom_field_values) {
      await this.validateCustomFieldValues(existing.departmentId, dto.custom_field_values);
    }
    const changedFields = Object.keys(dto).filter((k) => !['estimate_value', 'estimate_unit', 'custom_field_values'].includes(k));
    const task = await this.prisma.task.update({
      where: { id },
      data: {
        title: dto.title?.trim(),
        description: dto.description,
        priorityId: dto.priority_id,
        // a new end date is the end date as typed: the days the task already waited are part of it, so the held days start from nothing again
        dueDate: dueChanged ? toDate(dto.due_date) : undefined,
        ...(dueChanged ? { heldDays: 0 } : {}),
        startDate: dto.start_date === undefined ? undefined : toDate(dto.start_date),
        // A new priority re-matches the SLA unless one was chosen explicitly.
        slaPolicyId:
          dto.sla_policy_id !== undefined
            ? dto.sla_policy_id
            : dto.priority_id
              ? ((await this.sla.matchPolicy(dto.priority_id, existing.departmentId))?.id ?? null)
              : undefined,
      },
    });

    if (dto.custom_field_values) {
      await this.upsertCustomFieldValues(id, existing.departmentId, dto.custom_field_values);
    }

    // A days task's estimate is its working days from start to due, so it follows the dates when they change.
    if (!isSubtaskOfMain && (startChanged || dueChanged) && task.estimateUnit === 'days' && effectiveStartDate && effectiveDueDate) {
      const workingDays = countPlannedDays(effectiveStartDate, effectiveDueDate);
      if (task.estimateValue !== workingDays) await this.prisma.task.update({ where: { id }, data: { estimateValue: workingDays } });
    }

    // A group project that now starts earlier: the people who were on it from its first day are on it from the new first day.
    if (isGroupProject(existing) && startChanged && effectiveStartDate && existing.startDate && effectiveStartDate < existing.startDate) {
      await this.prisma.taskCollaborator.updateMany({ where: { taskId: id, joinedOn: { lte: existing.startDate } }, data: { joinedOn: effectiveStartDate } });
    }

    // A group task's dates are the dates of every person's own task inside it.
    if (existing.isGroup && (startChanged || dueChanged)) {
      const kidDays = effectiveStartDate && effectiveDueDate ? countPlannedDays(effectiveStartDate, effectiveDueDate) : undefined;
      await this.prisma.task.updateMany({
        where: { parentTaskId: id, deletedAt: null },
        data: { ...(startChanged ? { startDate: effectiveStartDate } : {}), ...(dueChanged ? { dueDate: effectiveDueDate } : {}), ...(kidDays !== undefined ? { estimateValue: kidDays } : {}) },
      });
    }

    // Once the end date has been moved to today or later it is no longer a past entry: it can become overdue like any other task.
    if (dueChanged && effectiveDueDate && (existing.overdueWaived || existing.enteredForPastDates) && effectiveDueDate.getTime() >= (await orgTodayUtcMidnight(this.prisma))) {
      await this.prisma.task.update({ where: { id }, data: { overdueWaived: false, enteredForPastDates: false } });
    }

    // A subtask's day count simply follows its dates.
    if (isSubtaskOfMain && effectiveStartDate && effectiveDueDate) {
      const days = countPlannedDays(effectiveStartDate, effectiveDueDate);
      await this.prisma.task.update({ where: { id }, data: { estimateValue: days, estimateUnit: 'days' } });
    }

    if (dueChanged && effectiveDueDate && existing.heldDays > 0) {
      // the held days up to now are now part of the typed end date: later recounts only add holds that come after it
      await this.prisma.taskDateNote.create({ data: { taskId: id, kind: 'hold_absorbed', fromDate: curEnd, toDate: effectiveDueDate, days: existing.heldDays, reason: 'The end date was set by hand: the days already waited are part of it', actorId: user.sub } });
    }
    if (dueChanged && effectiveDueDate) {
      const who = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
      await this.prisma.taskDateNote.create({ data: { taskId: id, kind: selfExtension ? 'self_extension' : 'edited', fromDate: curEnd, toDate: effectiveDueDate, days: selfExtension?.days ?? 0, reason: `${dto.date_reason?.trim() || 'The end date was changed'} (by ${who?.fullName ?? 'a manager'})`, actorId: user.sub } });
      if (selfExtension) {
        // higher roles are told in the app only
        const recipients = new Set<string>(await this.reviewerIdsFor(existing, user.sub));
        recipients.delete(user.sub);
        // (everyone else on a group project hears of the new date as well)
        for (const other of await groupMemberIds(this.prisma, existing)) if (other !== user.sub) recipients.add(other);
        for (const rid of recipients) {
          await this.notifications.notifyOne(rid, 'date_extended', { taskId: id, taskTitle: existing.title, byName: who?.fullName ?? user.email, days: selfExtension.days, from: dmy(curEnd!), to: dmy(effectiveDueDate), reason: selfExtension.reason }, ['in_app']);
        }
      }
      await this.recomputeHeldDays(id);
    }

    if (reparented) await this.logActivity(id, user.sub, 'field_updated', { fields: ['parent_task_id'], parent_task_id: { from: existing.parentTaskId, to: dto.parent_task_id } });
    await this.logActivity(id, user.sub, 'field_updated', {
      fields: changedFields,
      ...(startChanged ? { start_date: { from: existing.startDate, to: effectiveStartDate } } : {}),
      ...(dueChanged ? { due_date: { from: curEnd, to: effectiveDueDate } } : {}),
    });
    return this.get(user, task.id);
  }

  async remove(user: AccessTokenPayload, id: string) {
    return this.archive(user, id);
  }

  /** `keepMarks`: the person who archives chooses whether the marks for the work already done still count on the scorecard. */
  async archive(user: AccessTokenPayload, id: string, opts: { keepMarks?: boolean } = {}) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: { department: true, assignee: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    assertDepartmentScope(user, task.departmentId, task.assigneeId);
    await assertMayOpen(this.prisma, user, task);

    const canManage = await this.canDirectlyManageTask(user, task);
    if (!canManage) {
      throw new ForbiddenException(
        'Employees cannot directly archive tasks. Please submit an archive request to your manager.',
      );
    }

    await this.stopTimerBySystem(id, 'Auto-logged: task archived');
    await this.prisma.task.update({
      where: { id },
      data: { deletedAt: new Date(), deletedKeepsMarks: !!opts.keepMarks },
    });
    await this.logActivity(id, user.sub, 'archived', { keep_marks: !!opts.keepMarks });
    return { success: true, message: 'Task archived successfully' };
  }

  async unarchive(user: AccessTokenPayload, id: string) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: { department: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    assertDepartmentScope(user, task.departmentId, task.assigneeId);
    await assertMayOpen(this.prisma, user, task);

    const isOwner = task.assigneeId === user.sub || task.createdById === user.sub;
    const canManage = await this.canDirectlyManageTask(user, task);
    if (!canManage && !isOwner) {
      throw new ForbiddenException('You do not have permission to unarchive this task.');
    }
    // a task that was turned into a customer call lives on as that call: restoring it would count the same work twice
    const becameCall = await this.prisma.activityLogEntry.findFirst({ where: { taskId: id, action: 'converted_to_call' }, select: { id: true } });
    if (becameCall) throw new BadRequestException('This task was turned into a customer call, so it cannot be restored: the call already counts the work.');

    await this.prisma.task.update({
      where: { id },
      data: { deletedAt: null, deletedKeepsMarks: false },
    });
    await this.logActivity(id, user.sub, 'unarchived', {});
    return { success: true, message: 'Task unarchived successfully' };
  }

  /** `keepMarks`: the task is removed from view but its marks for the work done still count (it is kept, hidden, in Archived tasks). Without it everything goes. */
  async permanentDelete(user: AccessTokenPayload, id: string, keepMarks = false) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: { department: true, assignee: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    assertDepartmentScope(user, task.departmentId, task.assigneeId);
    await assertMayOpen(this.prisma, user, task);

    const canManage = await this.canDirectlyManageTask(user, task);
    if (!canManage) {
      throw new ForbiddenException(
        'Only managers, department heads, or admins can permanently delete tasks. Employees must submit a delete request.',
      );
    }

    if (keepMarks) {
      await this.stopTimerBySystem(id, 'Auto-logged: task deleted');
      await this.prisma.task.update({ where: { id }, data: { deletedAt: new Date(), deletedKeepsMarks: true } });
      await this.logActivity(id, user.sub, 'archived', { deleted: true, keep_marks: true });
      return { success: true, message: 'Task deleted. The marks for the work done stay.' };
    }
    await this.hardDeleteTask(id);
    return { success: true, message: 'Task permanently deleted from database' };
  }

  /**
   * Permanently removes a task. Subtasks are detached (kept as standalone tasks) rather than
   * blocking the delete or being destroyed with their parent, and the task's uploaded files are
   * cleaned out of storage on a best-effort basis.
   */
  private async hardDeleteTask(id: string) {
    const files = await this.prisma.taskAttachment.findMany({ where: { taskId: id }, select: { storagePath: true } });
    const reviewFiles = await this.prisma.taskReviewAttachment.findMany({
      where: { review: { taskId: id } },
      select: { storagePath: true },
    });
    await this.prisma.$transaction([
      this.prisma.task.updateMany({ where: { parentTaskId: id }, data: { parentTaskId: null } }),
      this.prisma.task.delete({ where: { id } }),
    ]);
    for (const f of [...files, ...reviewFiles]) {
      await this.storage.softDelete(f.storagePath).catch(() => undefined);
    }
  }

  async listArchived(user: AccessTokenPayload, departmentId?: string, query?: string) {
    const where: Prisma.TaskWhereInput = {
      deletedAt: { not: null },
    };

    if (departmentId) {
      assertDepartmentScope(user, departmentId);
      where.departmentId = departmentId;
    } else if (!user.hasOrgWideRole) {
      where.departmentId = { in: user.departmentIds };
    }

    // Employees only see archived tasks they own; managers and above also see the departments they manage.
    const managedForArchive = this.managedDepartmentIds(user);
    if (managedForArchive !== null) {
      where.OR = [{ assigneeId: user.sub }, { createdById: user.sub }, ...(managedForArchive.length ? [{ departmentId: { in: managedForArchive } }] : [])];
    }

    if (query) {
      where.title = { contains: query, mode: 'insensitive' };
    }

    const rows = await this.prisma.task.findMany({
      where,
      orderBy: { deletedAt: 'desc' },
      include: {
        department: { select: { id: true, name: true } },
        status: { select: { id: true, label: true, color: true } },
        priority: { select: { id: true, label: true, color: true } },
        assignee: { select: { id: true, fullName: true, email: true } },
        createdBy: { select: { id: true, fullName: true } },
      },
    });
    // who removed each task and how: archived by a person, turned into a call, deleted with its marks kept
    const acts = rows.length
      ? await this.prisma.activityLogEntry.findMany({
          where: { taskId: { in: rows.map((r) => r.id) }, action: { in: ['archived', 'converted_to_call'] } },
          orderBy: { createdAt: 'desc' },
          select: { taskId: true, action: true, actorId: true, metadata: true },
        })
      : [];
    const actorIds = [...new Set(acts.map((a) => a.actorId).filter((x): x is string => !!x))];
    const names = new Map((actorIds.length ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true } }) : []).map((u) => [u.id, u.fullName]));
    return rows.map((r) => {
      const a = acts.find((x) => x.taskId === r.id);
      const meta = (a?.metadata ?? {}) as { bulk?: boolean; deleted?: boolean };
      const reason = a?.action === 'converted_to_call' ? 'Turned into a customer call' : meta.deleted ? 'Deleted' : meta.bulk ? 'Archived with other tasks at once' : a ? 'Archived' : 'Archived (no record of who did it)';
      return { ...r, archivedBy: a?.actorId ? names.get(a.actorId) ?? null : null, archiveReason: reason, becameCall: a?.action === 'converted_to_call' };
    });
  }

  /** Admin correction of a task's outcome. The change is written to the activity log so it stays traceable. */
  async adjustOutcome(user: AccessTokenPayload, id: string, dto: { completed_on?: string; total_minutes?: number; note?: string; user_id?: string }) {
    if (!this.isAdminUser(user)) throw new ForbiddenException('Only an admin can adjust the days and time used.');
    const task = await this.prisma.task.findFirst({ where: { id, deletedAt: null }, include: { status: true } });
    if (!task) throw new NotFoundException('Task not found');
    const changes: Record<string, unknown> = {};

    if (dto.completed_on) {
      if (task.status.category !== 'done') throw new BadRequestException('Only a completed task has a finish date to correct.');
      const when = new Date(dto.completed_on + 'T12:00:00.000Z');
      if (task.startDate && when.getTime() < new Date(task.startDate.toISOString().slice(0, 10) + 'T00:00:00.000Z').getTime()) {
        throw new BadRequestException('A task cannot finish before it started.');
      }
      if (when.getTime() > Date.now() + 86_400_000) throw new BadRequestException('The finish date cannot be in the future.');
      await this.prisma.task.update({ where: { id }, data: { completedAt: when } });
      changes.completed_on = dto.completed_on;
    }

    if (dto.total_minutes !== undefined) {
      // on a group project each person has their own time: the total set here is one person's
      let whose = task.assigneeId ?? user.sub;
      const project = isGroupProject(task);
      if (project) {
        if (!dto.user_id) throw new BadRequestException('Choose whose time you are correcting.');
        const on = await this.prisma.taskCollaborator.findFirst({ where: { taskId: id, userId: dto.user_id, status: { in: ['accepted', 'left'] } }, select: { id: true } });
        if (!on) throw new BadRequestException('That person has not been on this project.');
        whose = dto.user_id;
      }
      const current = project ? (await this.prisma.timeLog.aggregate({ where: { taskId: id, userId: whose }, _sum: { minutes: true } }))._sum.minutes ?? 0 : await this.sumTimeLogMinutes(id);
      const delta = dto.total_minutes - current;
      if (delta !== 0) {
        await this.prisma.timeLog.create({
          data: { taskId: id, userId: whose, minutes: delta, note: `[Admin adjustment] total set to ${dto.total_minutes} min${dto.note ? ` — ${dto.note}` : ''}`, loggedAt: new Date() },
        });
        await this.prisma.task.update({ where: { id }, data: { totalLoggedMinutes: project ? await this.sumTimeLogMinutes(id) : dto.total_minutes } });
      }
      changes.total_minutes = dto.total_minutes;
      if (project) changes.for = whose;
    }
    if (Object.keys(changes).length === 0) throw new BadRequestException('Nothing to change.');
    await this.logActivity(id, user.sub, 'outcome_adjusted', { ...changes, note: dto.note });
    return this.get(user, id);
  }

  /** "It was really finished earlier": only for a task completed after its end date, and only an earlier day it could have been finished on. */
  private async finishDateReason(user: AccessTokenPayload, task: { assigneeId: string | null; completedAt: Date | null; startDate: Date | null; dueDate: Date | null; heldDays: number | null; createdAt: Date }, finishedOn: string | undefined, note: string | undefined): Promise<string> {
    if (!(await isDoer(this.prisma, task as unknown as { id: string; assigneeId: string | null; workMode?: string | null }, user.sub)) && !this.isManagerOrAbove(user)) throw new ForbiddenException('Only the person who did the task can ask for its finish date to be changed.');
    if (!task.completedAt || !task.dueDate) throw new BadRequestException('This task is not finished after an end date.');
    const tz = await getOrgTimezone(this.prisma);
    const keyOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    const done = keyOf(task.completedAt);
    const end = this.endWithHolds(task.dueDate, task.heldDays).toISOString().slice(0, 10);
    if (done <= end) throw new BadRequestException('This task already counts as finished on time.');
    if (!finishedOn) throw new BadRequestException('Say which day the work was really finished.');
    const first = (task.startDate ?? task.createdAt).toISOString().slice(0, 10);
    if (finishedOn >= done || finishedOn < first) throw new BadRequestException('Choose a day from the start date up to the day before it was marked Completed.');
    return `finished_on=${finishedOn}${note?.trim() ? ` : ${note.trim()}` : ''}`;
  }

  async requestAction(
    user: AccessTokenPayload,
    taskId: string,
    actionType: 'archive' | 'delete' | 'convert_to_call' | 'finish_date',
    reason?: string,
    keepMarks = false,
    finishedOn?: string,
  ) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: { assignee: true, department: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    assertDepartmentScope(user, task.departmentId, task.assigneeId);
    await assertMayOpen(this.prisma, user, task);
    if (actionType === 'finish_date') reason = await this.finishDateReason(user, task, finishedOn, reason);

    const existingRequest = await this.prisma.taskActionRequest.findFirst({
      where: { taskId, status: 'pending' },
    });
    if (existingRequest) {
      throw new BadRequestException(
        `There is already a pending ${existingRequest.actionType} request for this task.`,
      );
    }

    const request = await this.prisma.taskActionRequest.create({
      data: {
        taskId,
        actionType,
        requesterId: user.sub,
        reason,
        keepMarks: keepMarks && (actionType === 'archive' || actionType === 'delete'),
        status: 'pending',
      },
      include: {
        requester: { select: { id: true, fullName: true, email: true } },
        task: { select: { id: true, title: true, departmentId: true } },
      },
    });

    await this.logActivity(taskId, user.sub, 'action_requested', {
      actionType,
      requestId: request.id,
      reason,
    });

    // Notify the manager / department head — and, for a convert-to-call request, every Admin too, since
    // turning a task into a call is the kind of decision they want to see.
    const targets = new Set<string>();
    const lead = task.assignee?.managerId ?? task.department?.headUserId;
    if (lead) targets.add(lead);
    if (actionType === 'convert_to_call') {
      const admins = await this.prisma.userRole.findMany({ where: { role: { name: 'Admin' }, user: { isActive: true } }, select: { userId: true } });
      admins.forEach((a) => targets.add(a.userId));
    }
    targets.delete(user.sub);
    if (targets.size > 0) {
      const requester = await this.prisma.user.findUnique({
        where: { id: user.sub },
        select: { fullName: true },
      });
      for (const targetUserId of targets) {
        await this.notifications.notify(targetUserId, 'task_action_requested', {
          taskId,
          taskTitle: task.title,
          actionType,
          requesterName: requester?.fullName ?? user.email,
          reason: reason?.trim() || undefined,
          keepMarks: keepMarks && (actionType === 'archive' || actionType === 'delete'),
        });
      }
    }

    return request;
  }

  async decideActionRequest(
    user: AccessTokenPayload,
    requestId: string,
    decision: 'approved' | 'rejected',
    reviewerNote?: string,
    keepMarksChoice?: boolean,
  ) {
    const req = await this.prisma.taskActionRequest.findUnique({
      where: { id: requestId },
      include: {
        task: { include: { department: true, assignee: true } },
        requester: true,
      },
    });
    if (!req) throw new NotFoundException('Action request not found');
    // A declined request is not final for an admin: they can still approve it. An approved one is final.
    if (req.status !== 'pending' && !(req.status === 'rejected' && decision === 'approved' && this.isAdminUser(user))) {
      throw new BadRequestException('This action request has already been decided.');
    }

    assertDepartmentScope(user, req.task.departmentId, req.task.assigneeId);
    await assertMayOpen(this.prisma, user, req.task);

    const canManage = await this.canDirectlyManageTask(user, req.task);
    if (!canManage) {
      throw new ForbiddenException(
        'Only managers, department heads, or admins can decide this request.',
      );
    }

    // the person who decides can change what the requester asked for; when they do not say, the requester's wish stands
    const keepMarks = keepMarksChoice ?? req.keepMarks;

    // claim it first: two people approving together must not run the action (a call made, a task deleted) twice
    const claimed = await this.prisma.taskActionRequest.updateMany({
      where: { id: requestId, status: req.status },
      data: { status: decision, reviewerId: user.sub, reviewerNote, decidedAt: new Date() },
    });
    if (claimed.count === 0) throw new BadRequestException('This action request has already been decided.');

    if (decision === 'approved') {
      if (req.actionType === 'archive') {
        await this.stopTimerBySystem(req.taskId, 'Auto-logged: task archived');
        await this.prisma.task.update({
          where: { id: req.taskId },
          data: { deletedAt: new Date(), deletedKeepsMarks: keepMarks },
        });
        await this.logActivity(req.taskId, user.sub, 'archived', { approvedRequestId: req.id, keep_marks: keepMarks });
      } else if (req.actionType === 'delete') {
        if (keepMarks) {
          await this.stopTimerBySystem(req.taskId, 'Auto-logged: task deleted');
          await this.prisma.task.update({ where: { id: req.taskId }, data: { deletedAt: new Date(), deletedKeepsMarks: true } });
          await this.logActivity(req.taskId, user.sub, 'archived', { approvedRequestId: req.id, deleted: true, keep_marks: true });
        } else {
          await this.hardDeleteTask(req.taskId);
        }
      } else if (req.actionType === 'convert_to_call') {
        await convertTaskToCall(this.prisma, this.notifications, user.sub, req.taskId);
      } else if (req.actionType === 'finish_date') {
        const day = /finished_on=(\d{4}-\d{2}-\d{2})/.exec(req.reason ?? '')?.[1];
        if (day) {
          await this.prisma.task.update({ where: { id: req.taskId }, data: { completedAt: new Date(day + 'T12:00:00.000Z') } });
          await this.logActivity(req.taskId, user.sub, 'finish_date_claimed', { finished_on: day, approvedRequestId: req.id });
        }
      }
    }

    await this.notifications.tellManagerOfHeadDecision({ requesterId: req.requesterId, deciderId: user.sub, what: `${req.task.title} (${String(req.actionType).replace(/_/g, ' ')} request)`, decision, taskId: req.taskId });
    if (req.requesterId && req.requesterId !== user.sub) {
      await this.notifications.notify(req.requesterId, 'task_action_decided', {
        taskId: req.taskId,
        taskTitle: req.task.title,
        decision,
        actionType: req.actionType,
        byName: await this.nameOfPerson(user.sub),
        comment: reviewerNote?.trim() || undefined,
      });
    }

    return { success: true, decision };
  }

  async listPendingActionRequests(user: AccessTokenPayload) {
    const where: Prisma.TaskActionRequestWhereInput = {
      status: 'pending',
    };

    if (!user.hasOrgWideRole) {
      where.task = {
        departmentId: { in: user.departmentIds },
      };
    }
    // Employees only see the requests they raised themselves; managers also see those of the departments they manage.
    const managedForRequests = this.managedDepartmentIds(user);
    if (managedForRequests !== null) {
      where.OR = [{ requesterId: user.sub }, ...(managedForRequests.length ? [{ task: { departmentId: { in: managedForRequests } } }] : [])];
    }

    return this.prisma.taskActionRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        requester: { select: { id: true, fullName: true, email: true } },
        task: {
          select: {
            id: true,
            title: true,
            parentTask: { select: { title: true, isGroup: true } },
            departmentId: true,
            department: { select: { id: true, name: true } },
            status: { select: { id: true, label: true, color: true } },
            assignee: { select: { id: true, fullName: true, email: true } },
          },
        },
      },
    });
  }

  async getActionRequestForTask(user: AccessTokenPayload, taskId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, departmentId: true, assigneeId: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    assertDepartmentScope(user, task.departmentId, task.assigneeId);
    await assertMayOpen(this.prisma, user, task);

    return this.prisma.taskActionRequest.findFirst({
      where: { taskId, status: 'pending' },
      orderBy: { createdAt: 'desc' },
      include: {
        requester: { select: { id: true, fullName: true, email: true } },
      },
    });
  }

  async assign(user: AccessTokenPayload, id: string, assigneeId: string | null, endDate?: { new_due_date?: string; date_reason?: string }) {
    const existing = await this.get(user, id);
    const previousAssigneeId = existing.assigneeId;
    if (isGroupProject(existing)) throw new BadRequestException('This is a group project: add or remove people on it instead of giving it to someone else.');
    // A task always has an owner: it can be handed to somebody else, never taken off someone and left with nobody.
    if (!assigneeId && !existing.isGroup) throw new BadRequestException('A task always needs an owner. Choose who does it.');

    // An employee may only take an unassigned task for themselves (even one they created). Giving a task to someone
    // else, or taking it off someone, is for managers and above.
    if (!this.isManagerOrAbove(user, existing.departmentId)) {
      if (assigneeId !== user.sub) {
        throw new ForbiddenException('Only a manager or an admin can give this task to someone else.');
      }
      if (existing.assigneeId && existing.assigneeId !== user.sub) {
        throw new ForbiddenException('This task already belongs to someone else. Ask a manager to reassign it.');
      }
    }

    if (assigneeId === previousAssigneeId) return existing; // nothing to change
    await this.assertAssignable(assigneeId);

    // A task that is already past its end date gets new dates before it goes to someone else: they are never marked late for the
    // time before they had it.
    let reassignDate: { date: Date; reason: string } | null = null;
    if (assigneeId && previousAssigneeId && !existing.isGroup && existing.status.category !== 'done' && existing.status.category !== 'cancelled' && (await this.isPastItsEnd(existing))) {
      reassignDate = await this.requireNewEndDate(existing, endDate, 'reassign');
    }

    // A running timer belongs to the previous assignee — bank it before the task changes hands
    // so their worked time isn't lost or credited to the new owner.
    if (existing.timerStartedAt && previousAssigneeId) {
      await this.bankRunningTimer(id, previousAssigneeId, 'Auto-logged: task reassigned');
    }

    if (!assigneeId && (existing as { parentTaskId?: string | null }).parentTaskId) throw new BadRequestException('A subtask always needs an owner. Choose who does it (the owner of the main task is the usual choice).');
    const task = await this.prisma.task.update({ where: { id }, data: { assigneeId, assignedByHigher: !!assigneeId && assigneeId !== user.sub && this.isManagerOrAbove(user, existing.departmentId) } });
    await this.logActivity(id, user.sub, 'reassigned', { from: previousAssigneeId, to: assigneeId });
    if (reassignDate) await this.applyNewEndDate(user, existing, reassignDate.date, reassignDate.reason, 'reassigned');

    const byName = await this.nameOfPerson(user.sub);
    if (previousAssigneeId && previousAssigneeId !== user.sub) {
      await this.notifications.notify(previousAssigneeId, 'task_reassigned', { taskId: id, taskTitle: task.title, byName });
    }
    if (assigneeId && assigneeId !== user.sub) {
      await this.notifications.notify(assigneeId, 'task_assigned', { taskId: id, taskTitle: task.title, byName, dueDate: task.dueDate?.toISOString().slice(0, 10) });
    }
    await this.notifyManagerOfAssignment(task, user.sub);
    return this.get(user, id);
  }

  /**
   * Whoever the employee reports to is told (in-app and by email) when a task is given to them, including when they
   * give it to themselves. Subtasks are part of their main task and do not repeat it.
   */
  private async notifyManagerOfAssignment(task: { id: string; title: string; assigneeId: string | null; parentTaskId?: string | null }, actorId: string) {
    if (!task.assigneeId || task.parentTaskId) return;
    const assignee = await this.prisma.user.findUnique({ where: { id: task.assigneeId }, select: { fullName: true, managerId: true } });
    const managerId = assignee?.managerId;
    if (!managerId || managerId === actorId || managerId === task.assigneeId) return;
    const actor = await this.prisma.user.findUnique({ where: { id: actorId }, select: { fullName: true } });
    await this.notifications.notify(managerId, 'team_task_assigned', {
      taskId: task.id,
      taskTitle: task.title,
      assigneeName: assignee.fullName,
      assignedByName: actor?.fullName ?? 'Someone',
      self: actorId === task.assigneeId,
    });
  }

  /**
   * Validates and applies a WorkflowTransition (docs/03-RBAC-AUTH.md §2.3, 04-API-SPEC.md §5).
   * Two v1.1 behaviors layer on top of the v1 logic:
   *  - requires_approval transitions create a pending ApprovalStep instead of changing status
   *    immediately (docs/05-FEATURES.md §2.5), returned as { pending_approval: true, ... }.
   */
  async transition(user: AccessTokenPayload, id: string, toStatusId: string, onHoldReasonId?: string, onHoldNote?: string, finish?: { finishedOn?: string; finishedTime?: string; finishedNow?: boolean; ask?: boolean; finishNote?: string }, endDate?: { new_due_date?: string; date_reason?: string; is_rework?: boolean }) {
    const existing = await this.get(user, id);

    // Employees can only move tasks that are assigned to them.
    if (!this.isManagerOrAbove(user, existing.departmentId) && !(await isDoer(this.prisma, existing, user.sub))) {
      throw new ForbiddenException(
        'You can only change the status of tasks that are assigned to you.',
      );
    }
    // Nobody works on a task nobody owns: it stays in To-do until someone takes it.
    if (!existing.assigneeId && !existing.isGroup && existing.status.category === 'todo') {
      const target = await this.prisma.workflowStatus.findFirst({ where: { id: toStatusId, workflowId: existing.workflowId }, select: { category: true } });
      if (target && target.category !== 'todo') {
        throw new BadRequestException('Nobody owns this task yet, so it stays in To-do. Take it (or give it to someone) first.');
      }
    }

    if (existing.statusId === toStatusId) return existing; // already there — nothing to do


    const toStatus = await this.prisma.workflowStatus.findFirst({
      where: { id: toStatusId, workflowId: existing.workflowId },
    });
    if (!toStatus) {
      throw new BadRequestException("The target status does not belong to this task's workflow.");
    }

    // To Do is only for work that has not started. Once a task has been started it never goes back by a plain status change:
    // pause it (On Hold, with a reason) or send it for review, and the manager can send it back to To Do from the review.
    if (toStatus.category === 'todo' && existing.status.category !== 'todo' && !this.isManagerOrAbove(user, existing.departmentId)) {
      throw new BadRequestException({
        message: 'Once work has started, a task cannot go back to To Do. Put it on hold with a reason, or send it for review: your manager can send it back to To Do from there.',
        code: 'CANNOT_RETURN_TO_TODO',
      });
    }

    // Once a task is Completed it stays Completed: only a manager or higher can move it again.
    if (existing.status.category === 'done' && toStatus.category !== 'done' && !this.isManagerOrAbove(user, existing.departmentId) && !this.isAdminUser(user)) {
      throw new BadRequestException({
        message: 'This task is completed, so it cannot be moved again. Only a manager or a higher role can reopen it.',
        code: 'TASK_COMPLETED',
      });
    }

    // A task entered for dates that are already over can be ticked off as Completed straight away. Starting it (In Progress) or
    // pausing it (On Hold) would make it overdue, so the person first asks their manager to change the dates.
    if (existing.enteredForPastDates && existing.dueDate && !this.isManagerOrAbove(user, existing.departmentId) && !this.isAdminUser(user)
      && (this.isInProgressStatus(toStatus) || toStatus.requiresHoldReason)
      && existing.dueDate.getTime() < (await orgTodayUtcMidnight(this.prisma))) {
      throw new BadRequestException({
        message: `This ${existing.parentTaskId ? 'subtask' : 'task'} was entered for dates that are already over, so it can be marked Completed but cannot be started or put on hold: it would be overdue. Ask your manager to change the dates first (use "Request a change").`,
        code: 'PAST_DATES_LOCKED',
      });
    }

    // Transitions are admin-configured per workflow. A workflow that has no transitions at all
    // yet (freshly created, nothing wired up) is treated as free-form rather than locking every
    // task in place; as soon as any transition exists the configured graph is enforced.
    const transition = await this.prisma.workflowTransition.findFirst({
      where: { workflowId: existing.workflowId, fromStatusId: existing.statusId, toStatusId },
    });
    if (!transition) {
      const configured = await this.prisma.workflowTransition.count({ where: { workflowId: existing.workflowId } });
      // Finishing work must always be possible: the person doing the task can close it from any status
      // (a task that sits in To Do or On Hold shouldn't have to be walked through In Progress first).
      // A finished task can always be moved back to any status (it may have been completed by mistake).
      if (configured > 0 && toStatus.category !== 'done' && existing.status.category !== 'done' && !this.isAdminUser(user)) {
        throw new BadRequestException("No such transition is allowed from the task's current status");
      }
    }
    if (transition?.requiredPermission && !user.permissions.includes(transition.requiredPermission)) {
      throw new ForbiddenException(`Transition requires permission: ${transition.requiredPermission}`);
    }

    // A shared task passes from person to person with "Finish my part": it is not sent for review while others still have a part to do.
    if (this.isReviewStatus(toStatus) && existing.collaborated && !isGroupProject(existing) && !this.isAdminUser(user)) {
      const others = await this.prisma.taskCollaborator.count({ where: { taskId: id, status: { in: ['accepted', 'invited'] }, part: { in: ['waiting', 'active'] }, userId: { not: existing.assigneeId ?? undefined } } });
      if (others > 0) {
        throw new BadRequestException({
          message: 'This task is shared with other people who still have a part to do. Use "Finish my part" on the Collaborators card to pass it to the next person. The last person sends it for review.',
          code: 'SHARED_TASK_NOT_FINISHED',
        });
      }
    }

    // On-Hold reason — required entering any status an Admin
    // has flagged, cleared automatically leaving one (applyStatusChange below).
    if (toStatus.requiresHoldReason) {
      if (!onHoldReasonId) {
        throw new BadRequestException('This status requires selecting a reason.');
      }
      const reason = await this.prisma.onHoldReason.findUnique({ where: { id: onHoldReasonId } });
      if (!reason || !reason.isActive) {
        throw new BadRequestException('on_hold_reason_id does not reference an active, existing reason');
      }
    }

    // Hard block on open subtasks — unlike getOpenBlockers()'s soft warning for task
    // dependencies below, this is a hard rule the user was explicit about: a parent cannot
    // close while any subtask is still open. Single level only (no discussion of nested
    // subtasks-of-subtasks).
    if (toStatus.category === 'done' && existing.collaborated && !isGroupProject(existing) && !this.isAdminUser(user)) {
      // (collaborators with their own days: somebody asked but not yet answered counts too, so the work is never closed over their part)
      const status = existing.workMode === RELAY_MODE ? { in: ['accepted' as const, 'invited' as const] } : ('accepted' as const);
      const waiting = await this.prisma.taskCollaborator.count({ where: { taskId: id, status, part: 'waiting', userId: { not: user.sub } } });
      if (waiting > 0) {
        throw new BadRequestException(existing.workMode === RELAY_MODE
          ? 'Someone still has a part to do on this task, or has not answered yet. Finish your part to pass it on, or remove their part first.'
          : 'Other collaborators still have a part to do on this task. Finish your part to pass it on.');
      }
    }

    if (toStatus.category === 'done' && !this.isAdminUser(user)) {
      const openSubtasks = existing.subtasks.filter((s) => s.status.category !== 'done' && s.status.category !== 'cancelled');
      if (openSubtasks.length > 0) {
        throw new BadRequestException(
          `Cannot complete this task while ${openSubtasks.length} subtask(s) are still open.`,
        );
      }
      await this.assertRequiredCustomFieldsFilled(id, existing.departmentId);
    }

    if (transition?.requiresApproval) {
      const alreadyPending = await this.prisma.approvalStep.findFirst({
        where: { taskId: id, transitionId: transition.id, status: 'pending' },
      });
      if (alreadyPending) {
        throw new BadRequestException('This move is already waiting for approval.');
      }
      const step = await this.prisma.approvalStep.create({
        data: { taskId: id, transitionId: transition.id, stepOrder: 1 },
      });
      await this.logActivity(id, user.sub, 'approval_requested', { transitionId: transition.id, approvalStepId: step.id });
      await this.notifyApprovers(existing.departmentId, id, existing.title, await this.nameOfPerson(user.sub));
      return { pending_approval: true, approval_step: step };
    }

    // Check mandatory fields before entering In Progress
    if (this.isInProgressStatus(toStatus) && !this.isAdminUser(user)) {
      if (!existing.startDate || !existing.dueDate || !existing.estimateValue || existing.estimateValue <= 0) {
        throw new BadRequestException(
          'Cannot start work on this task. Start Date, Due Date, and Effort Estimate are mandatory before entering In Progress.',
        );
      }
    }

    // Reopening a finished task, or sending an overdue task back to To Do, needs a new end date and the reason.
    const reopening = existing.status.category === 'done' && toStatus.category !== 'done';
    const sendingBack = !reopening && this.isReviewStatus(existing.status) && toStatus.category === 'todo';
    let newEnd: { date: Date; reason: string } | null = null;
    if (reopening) newEnd = await this.requireNewEndDate(existing, endDate, 'reopen');
    else if (sendingBack && ((await this.isPastItsEnd(existing)) || this.waitedOverADayInReview(existing))) newEnd = await this.requireNewEndDate(existing, endDate, 'sent_back');

    // Finishing late: the person says when the work was really finished, so one forgotten click does not count as a late job.
    const { claimedDay, finishedAt } = toStatus.category === 'done' ? await this.resolveFinish(user, existing, finish) : { claimedDay: null, finishedAt: null };
    const task = await this.applyStatusChange(id, toStatusId, user.sub, onHoldReasonId, onHoldNote, { stopAt: finishedAt ?? undefined });
    if (newEnd) {
      await this.applyNewEndDate(user, existing, newEnd.date, newEnd.reason, reopening ? 'reopened' : 'sent_back');
      // only a reopening because the work was not right counts as rework against the owner
      if (reopening) await this.logActivity(id, user.sub, 'reopened', { rework: !!endDate?.is_rework, reason: newEnd.reason, new_due_date: newEnd.date });
    }
    // A person saying the work really finished on an earlier day (up to 2 working days back) is applied at once: nothing waits for a manager, who is only told.
    if (claimedDay) {
      await this.prisma.task.update({ where: { id }, data: { completedAt: finishedAt ?? new Date(claimedDay + 'T12:00:00.000Z') } });
      await this.logActivity(id, user.sub, 'finish_date_claimed', { finished_on: claimedDay, finished_time: finish?.finishedTime, note: finish?.finishNote });
    }
    // an earlier day (not just an earlier time today) is told to the reviewers
    if (claimedDay && claimedDay < new Date(await orgTodayUtcMidnight(this.prisma)).toISOString().slice(0, 10)) {
      const who = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
      const reviewers = new Set<string>();
      if (existing.createdById !== user.sub) reviewers.add(existing.createdById);
      const owner = existing.assigneeId ? await this.prisma.user.findUnique({ where: { id: existing.assigneeId }, select: { managerId: true } }) : null;
      if (owner?.managerId && owner.managerId !== user.sub) reviewers.add(owner.managerId);
      for (const r of reviewers) await this.notifications.notify(r, 'finish_date_claimed', { taskId: id, taskTitle: existing.title, byName: who?.fullName, finishedOn: claimedDay, comment: finish?.finishNote });
    }
    return task;
  }


  /**
   * When the person says the work was finished. Outside working hours the question must be answered first. Only checks: writes nothing,
   * so it can run before anything is changed.
   */
  async resolveFinish(
    user: AccessTokenPayload,
    existing: { startDate: Date | null; createdAt: Date; status: { category: string; isReviewStatus?: boolean | null; key?: string | null; label?: string | null } },
    finish?: { finishedOn?: string; finishedTime?: string; finishedNow?: boolean; ask?: boolean },
  ): Promise<{ claimedDay: string | null; finishedAt: Date | null }> {
    // (work already sent for review was finished when it was sent: whoever approves it is not asked)
    if (finish?.ask && existing.status.category !== 'done' && !this.isReviewStatus(existing.status) && !finish.finishedNow && !(finish.finishedOn && finish.finishedTime)
      && !isWorkingNow(new Date(), await getOrgTimezone(this.prisma), getOrgHolidays())) {
      throw new BadRequestException({ message: 'Say when you finished it, then mark it Completed. If you are not asked, reload Pulse.', code: 'FINISH_TIME_NEEDED' });
    }
    if (!finish?.finishedOn) return { claimedDay: null, finishedAt: null };
    const today = await orgTodayUtcMidnight(this.prisma);
    const when = new Date(finish.finishedOn + 'T00:00:00.000Z').getTime();
    if (Number.isNaN(when) || when > today) throw new BadRequestException('The finish date cannot be in the future.');
    if (existing.startDate && when < new Date(existing.startDate.toISOString().slice(0, 10) + 'T00:00:00.000Z').getTime()) {
      throw new BadRequestException('A task cannot be finished before it started.');
    }
    if (isBeyondBackdateWindow(new Date(when), today, PAST_ENTRY_WINDOW_DAYS) && !this.isAdminUser(user)) {
      throw new BadRequestException(`The finish date can be at most ${PAST_ENTRY_WINDOW_DAYS} working days back. Anything older was not logged in time.`);
    }
    if (!finish.finishedTime) return { claimedDay: finish.finishedOn, finishedAt: null };
    const tz = await getOrgTimezone(this.prisma);
    const [h, m] = finish.finishedTime.split(':').map(Number);
    let finishedAt = zonedInstant(finish.finishedOn, h * 60 + m, tz);
    if (finishedAt.getTime() > Date.now()) throw new BadRequestException('The finish time cannot be in the future.');
    // a task added for that very day cannot have been finished before it was added (work for past days is exempt)
    const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
    if (finishedAt < existing.createdAt && (!existing.startDate || existing.startDate.toISOString().slice(0, 10) >= dayOf(existing.createdAt))) {
      throw new BadRequestException('The finish time cannot be before the task was added.');
    }
    // (12:00:00 UTC exactly means "a day with no time", so a real time there is kept a second later)
    if (finishedAt.toISOString().endsWith('T12:00:00.000Z')) finishedAt = new Date(finishedAt.getTime() + 1000);
    return { claimedDay: finish.finishedOn, finishedAt };
  }

  private isReviewStatus(status: { isReviewStatus?: boolean | null; key?: string | null; label?: string | null }): boolean {
    return Boolean(
      status.isReviewStatus ||
      status.key === 'in_review' ||
      (status.label && status.label.toLowerCase().includes('review'))
    );
  }

  private isInProgressStatus(status: { category?: string | null; isReviewStatus?: boolean | null; requiresHoldReason?: boolean | null; key?: string | null; label?: string | null }): boolean {
    // A task on hold is paused: the work timer stops, so it is not "actively in progress".
    return status.category === 'in_progress' && !this.isReviewStatus(status) && !status.requiresHoldReason;
  }

  /**
   * Shared by transition() and the approval-decide path — actually moves the task to a new
   * status. onHoldReasonId is only meaningful when called from transition(); the
   * approval-decide call site doesn't thread it through (an approval-gated transition into a
   * hold-reason-required status is an untested edge case — not discussed, and rare enough not
   * to build out further here, an earlier owner decision).
   */
  private async applyStatusChange(id: string, toStatusId: string, actorId: string, onHoldReasonId?: string, onHoldNote?: string, opts: { quiet?: boolean; stopAt?: Date } = {}) {
    const before = await this.prisma.task.findUniqueOrThrow({ where: { id } });
    const toStatus = await this.prisma.workflowStatus.findUniqueOrThrow({ where: { id: toStatusId } });

    const wasRunning = before.timerStartedAt !== null;
    const isEnteringReview = this.isReviewStatus(toStatus);
    const isEnteringInProgress = this.isInProgressStatus(toStatus);

    let sessionMinutes = 0;
    let newTotalLogged = before.totalLoggedMinutes;

    // ── Timer lifecycle ────────────────────────────────────────────────────────
    // Days-unit tasks are calendar-tracked (not hour-tracked) — skip all timer banking.
    // For hours-unit tasks: when the timer was running and the task is moving OUT of
    // active in-progress (into review, on hold, todo, done, etc.), stop the timer and
    // bank elapsed session time into a TimeLog.
    const isHoursTask = before.estimateUnit === 'hours';
    if (wasRunning && !isEnteringInProgress && isHoursTask) {
      // the one place that banks a run (it stops at 6:30 PM of the start day, respects the run limit and cannot be done twice at once)
      sessionMinutes = await this.bankRunningTimer(id, before.assigneeId ?? actorId, isEnteringReview ? 'Auto-logged: submitted for review' : `Auto-logged: paused work (${toStatus.label})`, opts.stopAt);
      newTotalLogged = await this.sumTimeLogMinutes(id);
    } else if (!wasRunning) {
      // Keep totalLoggedMinutes in sync with actual TimeLog sum
      newTotalLogged = await this.sumTimeLogMinutes(id);
    }

    // An hours-per-day task that starts (or resumes) work clocks the person in by itself, whatever the hour, once its plan is complete.
    let autoClockedIn = false;
    if (isEnteringInProgress && isHoursTask && !wasRunning && !isGroupProject(before) && before.assigneeId && before.startDate && before.dueDate && (before.estimateValue ?? 0) > 0) {
      // at any hour of any day (only one clock can run at a time, so a clock already running elsewhere is left alone)
      autoClockedIn = !(await this.runningElsewhere(before.assigneeId, id));
    }
    // A group project planned in hours has a clock for each person: leaving In Progress stops them all, starting it clocks in whoever started it.
    if (isGroupProject(before) && isHoursTask) {
      if (!isEnteringInProgress) {
        await this.bankMemberTimer(id, null, isEnteringReview ? 'Auto-logged: submitted for review' : `Auto-logged: paused work (${toStatus.label})`);
        newTotalLogged = await this.sumTimeLogMinutes(id);
      } else if (before.startDate && before.dueDate && (before.estimateValue ?? 0) > 0) {
        const mine = await this.prisma.taskCollaborator.findFirst({ where: { taskId: id, userId: actorId, status: 'accepted', timerStartedAt: null }, select: { id: true } });
        if (mine && !(await this.runningElsewhere(actorId, id))) {
          await this.prisma.taskCollaborator.update({ where: { id: mine.id }, data: { timerStartedAt: new Date() } });
          await this.logActivity(id, actorId, 'clocked_in', { note: 'Clocked in automatically when the task started' });
        }
      }
    }

    const task = await this.prisma.task.update({
      where: { id },
      data: {
        statusId: toStatusId,
        completedAt: toStatus.category === 'done' ? new Date() : null,
        // First move out of To Do stops the SLA response clock.
        slaResponseAt: before.slaResponseAt ?? (toStatus.category !== 'todo' ? new Date() : undefined),
        onHoldReasonId: toStatus.requiresHoldReason ? onHoldReasonId : null,
        // On Hold bookkeeping: since when, waiting on whom, reminder clock, and SLA time already paused
        onHoldSince: toStatus.requiresHoldReason ? (before.onHoldSince ?? new Date()) : null,
        onHoldWaitingOn: toStatus.requiresHoldReason ? (onHoldNote?.trim() || before.onHoldWaitingOn) : null,
        onHoldRemindedAt: null,
        slaHoldMinutes:
          before.onHoldSince && !toStatus.requiresHoldReason
            ? before.slaHoldMinutes + businessMinutesBetween(before.onHoldSince, new Date())
            : undefined,
        // Preserve a running timer when staying in in_progress (e.g. in_progress→in_progress hop); a task that starts
        // work in office hours is clocked in automatically (see above).
        // Days-unit tasks never use a timer (calendar-tracked), so always null for them.
        timerStartedAt: isEnteringInProgress && before.estimateUnit === 'hours'
          ? (wasRunning ? before.timerStartedAt : autoClockedIn ? new Date() : null)
          : null,
        totalLoggedMinutes: newTotalLogged,
      },
    });
    // ── End timer lifecycle ────────────────────────────────────────────────────
    if (autoClockedIn) await this.logActivity(id, actorId, 'clocked_in', { note: 'Clocked in automatically when the task started' });

    const holdReason = toStatus.requiresHoldReason && onHoldReasonId ? await this.prisma.onHoldReason.findUnique({ where: { id: onHoldReasonId }, select: { label: true } }) : null;
    await this.logActivity(id, actorId, 'status_changed', {
      from: before.statusId,
      to: toStatusId,
      // the reason a task was paused is part of the record: why, and what it is waiting on
      ...(toStatus.requiresHoldReason ? { on_hold: true, on_hold_reason_id: onHoldReasonId, on_hold_reason: holdReason?.label ?? null, on_hold_note: onHoldNote?.trim() || null } : {}),
      // leaving hold: work is resumed (or the task moved on); keep how long it was paused
      ...(before.onHoldSince && !toStatus.requiresHoldReason ? { resumed_from_hold: true, held_since: before.onHoldSince.toISOString() } : {}),
    });
    // Lateness is judged on the day the task was sent for review, and the days it spent On Hold move its end date later.
    if (isEnteringReview) await this.prisma.task.update({ where: { id }, data: { lastReviewSubmittedAt: new Date() } });
    // sent back, handed over or reopened: the earlier review no longer says when the work was finished
    else if (before.lastReviewSubmittedAt && toStatus.category !== 'done') await this.prisma.task.update({ where: { id }, data: { lastReviewSubmittedAt: null } });
    // time On Hold or In Review moves the end date: count it when a task goes into or comes out of either
    const wasInReview = this.isReviewStatus((await this.prisma.workflowStatus.findUnique({ where: { id: before.statusId }, select: { isReviewStatus: true, key: true, label: true } })) ?? {});
    if (toStatus.requiresHoldReason || before.onHoldSince || isEnteringReview || wasInReview) await this.recomputeHeldDays(id);
    // The reason a task is paused (and when work resumes) is written into the task's Work notes & updates, so the whole story is in one place.
    if (toStatus.requiresHoldReason && !before.onHoldSince) {
      const waiting = onHoldNote?.trim();
      await this.prisma.taskComment.create({
        data: {
          taskId: id,
          authorId: actorId,
          body: `Put on hold${holdReason?.label ? ` (${holdReason.label})` : ''}${waiting ? `: ${waiting}` : '.'}`,
        },
      });
    } else if (!toStatus.requiresHoldReason && before.onHoldSince) {
      await this.prisma.taskComment.create({ data: { taskId: id, authorId: actorId, body: 'Resumed work after being on hold.' } });
    }
    if (toStatus.category === 'done' && before.collaborated && !isGroupProject(before)) {
      await this.prisma.taskCollaborator.updateMany({ where: { taskId: id, part: 'active' }, data: { part: 'done', finishedAt: new Date() } });
    }
    if (task.parentTaskId) {
      const parent = await this.prisma.task.findUnique({ where: { id: task.parentTaskId }, select: { isGroup: true } });
      if (parent?.isGroup) await this.rollupGroup(task.parentTaskId, actorId);
    }

    // Finished without ever being worked on (never In Progress, no time logged): no marks until a manager decides.
    // Exception: a short piece of work logged and finished entirely outside working hours (no subtasks) earns its marks without waiting.
    // Work entered for dates that had already started (today or up to 2 working days back) records work that was done: it is given without any approval.
    const enteredForPast = !!(before as { enteredForPastDates?: boolean }).enteredForPastDates;
    if (toStatus.category === 'done' && !enteredForPast && !task.marksStatus && task.assigneeId && !task.isGroup && !(await this.hasWorkEvidence(id)) && !(await this.isShortOffPieceNow(task))) {
      await this.holdMarks(task, 'no_work', actorId);
    } else if (toStatus.category === 'done' && !enteredForPast && !task.marksStatus && task.assigneeId && !task.isGroup && !task.parentTaskId && (await this.isFarUnderPlan(id))) {
      // Finished having used a small part of a big plan (an inflated or raised estimate looks exactly like this): a manager awards the marks or refuses them.
      await this.holdMarks(task, 'under_plan', actorId);
    }

    // Whoever did not make the change is told (see tellAboutStatusChange). A review decision tells the owner on its own, so it stays quiet here.
    if (!opts.quiet) await this.tellAboutStatusChange(task, toStatus, actorId, holdReason?.label, onHoldNote?.trim() || undefined);

    // When entering a review status: notify the assignee's manager, department head, and higher roles.
    if (isEnteringReview) {
      await this.notifyReviewersOfSubmission(task, actorId);
    }

    return {
      ...task,
      timerStartedAt: task.timerStartedAt,
      timer_started_at: task.timerStartedAt ? task.timerStartedAt.toISOString() : null,
      totalLoggedMinutes: task.totalLoggedMinutes,
      total_logged_minutes: task.totalLoggedMinutes,
    };
  }

  // ── Review actions (manager/head/admin only) ────────────────────────────────

  /**
   * Manager-facing review decision on a task that is currently in a review-gate status.
   * - approve: moves to the first 'done' status in the workflow, resolves active reviews.
   * - request_changes: moves back to the first 'todo' status, records a TaskReview with
   *   mandatory comments and optional reference attachments, and notifies the assignee.
   */
  async reviewAction(
    user: AccessTokenPayload,
    taskId: string,
    action: 'approve' | 'request_changes',
    comment?: string,
    attachments?: ReviewAttachmentItemDto[],
    endDate?: { new_due_date?: string; date_reason?: string },
  ) {
    if (action === 'request_changes' && (!comment || !comment.trim())) {
      throw new BadRequestException('A comment explaining what needs to change is required when requesting changes.');
    }

    const task = await this.get(user, taskId);
    if (!(await this.canReviewTask(user, task))) {
      throw new ForbiddenException('A manager cannot sign off their own work. The person who assigned this task, or another manager, a head or an admin, approves it or asks for changes.');
    }


    // Verify the task is currently in a review-gate status.
    const currentStatus = await this.prisma.workflowStatus.findUniqueOrThrow({ where: { id: task.statusId } });
    if (!this.isReviewStatus(currentStatus)) {
      throw new BadRequestException('This task is not currently in a review status.');
    }

    if (action === 'approve' && task.collaborated) {
      const waiting = await this.prisma.taskCollaborator.count({ where: { taskId, status: 'accepted', part: 'waiting' } });
      if (waiting > 0) {
        throw new BadRequestException('Other people still have a part to do on this shared task. Use "Hand over" on the Collaborators card to pass it to the next person instead of approving it as finished.');
      }
    }

    // Sending an overdue task back: the person is not to blame that the review took long, so the manager gives it new dates.
    let sentBackDate: { date: Date; reason: string } | null = null;
    if (action === 'request_changes' && ((await this.isPastItsEnd(task)) || this.waitedOverADayInReview(task))) {
      sentBackDate = await this.requireNewEndDate(task, endDate, 'sent_back');
    }

    if (action === 'approve') {
      const openSubtasks = task.subtasks.filter((s) => s.status.category !== 'done' && s.status.category !== 'cancelled');
      if (openSubtasks.length > 0) {
        throw new BadRequestException(`Cannot approve this task while ${openSubtasks.length} subtask(s) are still open.`);
      }
      await this.assertRequiredCustomFieldsFilled(taskId, task.departmentId);
    }

    // Find target status in the same workflow.
    const targetCategory = action === 'approve' ? 'done' : 'todo';
    const targetStatus = await this.prisma.workflowStatus.findFirst({
      where: { workflowId: task.workflowId, category: targetCategory },
      orderBy: { displayOrder: 'asc' },
    });
    if (!targetStatus) {
      throw new BadRequestException(`No '${targetCategory}' status found in this workflow.`);
    }

    // Store reference files first: if an upload is rejected (bad type / too large) nothing has
    // changed yet, so the reviewer can fix it and retry without a half-applied decision.
    const storedAttachments: { fileName: string; storagePath: string; mimeType: string; sizeBytes: number }[] = [];
    for (const att of attachments ?? []) {
      const buffer = Buffer.from(att.content_base64, 'base64');
      const fileName = att.file_name.replace(/[^\w.\- ()]/g, '_').slice(0, 200) || 'file';
      const storagePath = `review-attachments/${taskId}/${Date.now()}-${storedAttachments.length}-${fileName}`;
      await this.storage.putObject(storagePath, buffer, att.mime_type);
      storedAttachments.push({ fileName, storagePath, mimeType: att.mime_type, sizeBytes: buffer.length });
    }

    // Apply the status change (this also handles timer/TimeLog cleanup).
    await this.applyStatusChange(taskId, targetStatus.id, user.sub, undefined, undefined, { quiet: true });
    if (sentBackDate) await this.applyNewEndDate(user, task, sentBackDate.date, sentBackDate.reason, 'sent_back');

    // Create the formal TaskReview record
    const review = await this.prisma.taskReview.create({
      data: {
        taskId,
        reviewerId: user.sub,
        decision: action === 'approve' ? 'approved' : 'changes_requested',
        feedback: comment?.trim() || (action === 'approve' ? 'Approved and marked Completed' : 'Changes requested'),
        status: action === 'request_changes' ? 'active' : 'resolved',
        resolvedAt: action === 'approve' ? new Date() : null,
      },
    });

    // Record the stored reference attachments against the review
    for (const att of storedAttachments) {
      await this.prisma.taskReviewAttachment.create({
        data: {
          reviewId: review.id,
          fileName: att.fileName,
          storagePath: att.storagePath,
          mimeType: att.mimeType,
          sizeBytes: BigInt(att.sizeBytes),
        },
      });
    }

    // When approving, resolve any older active review requests for this task
    if (action === 'approve') {
      await this.prisma.taskReview.updateMany({
        where: { taskId, status: 'active', id: { not: review.id } },
        data: { status: 'resolved', resolvedAt: new Date() },
      });
    }

    // Notify the assignee of the review outcome (on a group project everyone on it, apart from the reviewer)
    const hear = isGroupProject(task as { workMode?: string | null }) ? await this.doersToTell(task, user.sub) : task.assigneeId ? [task.assigneeId] : [];
    if (hear.length) {
      const reviewer = await this.prisma.user.findUnique({
        where: { id: user.sub },
        select: { fullName: true },
      });
      const notifType = action === 'approve' ? 'task_approved' : 'review_changes_requested';
      for (const to of hear) {
        await this.notifications.notifyOne(to, notifType, {
          taskId,
          taskTitle: task.title,
          reviewerName: reviewer?.fullName ?? 'Manager',
          reviewAction: action,
          comment: comment?.trim(),
          attachmentCount: storedAttachments.length,
        });
      }
    }

    await this.logActivity(
      taskId,
      user.sub,
      action === 'approve' ? 'review_approved' : 'review_changes_requested',
      { action, comment: comment?.trim(), attachmentCount: storedAttachments.length },
    );

    return this.get(user, taskId);
  }

  /**
   * Fetches all formal review records for a task, with reviewer details and attachments.
   */
  async getReviews(user: AccessTokenPayload, taskId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found');
    assertDepartmentScope(user, task.departmentId, task.assigneeId);
    await assertMayOpen(this.prisma, user, task);

    const reviews = await this.prisma.taskReview.findMany({
      where: { taskId },
      orderBy: { createdAt: 'desc' },
      include: {
        reviewer: { select: { id: true, fullName: true, email: true, avatarUrl: true } },
        attachments: true,
      },
    });

    return Promise.all(reviews.map(async (r) => ({
      id: r.id,
      task_id: r.taskId,
      reviewer_id: r.reviewerId,
      reviewer: r.reviewer
        ? {
            id: r.reviewer.id,
            full_name: r.reviewer.fullName,
            email: r.reviewer.email,
            avatar_url: r.reviewer.avatarUrl,
          }
        : undefined,
      decision: r.decision,
      feedback: r.feedback,
      status: r.status,
      created_at: r.createdAt.toISOString(),
      resolved_at: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      attachments: await Promise.all(r.attachments.map(async (a) => ({
        id: a.id,
        review_id: a.reviewId,
        file_name: a.fileName,
        mime_type: a.mimeType,
        size_bytes: Number(a.sizeBytes),
        created_at: a.createdAt.toISOString(),
        download_url: await this.fileTokens.downloadUrl('review', a.id),
      }))),
    })));
  }

  /**
   * Called by an employee when they have finished making requested changes
   * and want to re-submit the task for manager review.
   */
  async resubmitReview(user: AccessTokenPayload, taskId: string, note?: string) {
    const task = await this.get(user, taskId);
    if (!this.isManagerOrAbove(user, task.departmentId) && !(await isDoer(this.prisma, task, user.sub))) {
      throw new ForbiddenException('Only the assignee or a manager can resubmit this task for review.');
    }

    // Find review status in the workflow
    const inReviewStatus = await this.prisma.workflowStatus.findFirst({
      where: { workflowId: task.workflowId, isReviewStatus: true },
    });
    if (!inReviewStatus) {
      throw new BadRequestException('No review status found in this workflow.');
    }

    // Mark previous active reviews as resolved
    await this.prisma.taskReview.updateMany({
      where: { taskId, status: 'active' },
      data: { status: 'resolved', resolvedAt: new Date() },
    });

    // Move task to in_review status
    await this.applyStatusChange(taskId, inReviewStatus.id, user.sub);

    if (note?.trim()) {
      await this.prisma.taskComment.create({
        data: { taskId, authorId: user.sub, body: `[Resubmitted for Review]: ${note.trim()}` },
      });
    }

    await this.logActivity(taskId, user.sub, 'resubmitted_for_review', { note: note?.trim() });

    return { success: true, message: 'Task resubmitted for review successfully' };
  }

  /**
   * Who hears about a status change (always the other person, never the one who made it):
   *  - the owner sends it for review: the higher role is told (notifyReviewersOfSubmission);
   *  - the owner marks it Completed: the higher role is told, the owner is not;
   *  - the higher role marks it Completed, puts it on hold or moves it anywhere: the owner is told;
   *  - the owner puts it on hold themselves: nobody is told (a reminder follows only if it stays on hold).
   */
  private async tellAboutStatusChange(
    task: { id: string; title: string; assigneeId: string | null; createdById: string; departmentId: string },
    toStatus: { label: string; category: string; requiresHoldReason: boolean },
    actorId: string,
    holdReason?: string,
    holdNote?: string,
  ) {
    const team = await groupMemberIds(this.prisma, task);
    // (the reviewers are told by notifyReviewersOfSubmission; on a group project the others on it also hear that it was sent)
    if (this.isReviewStatus(toStatus as any) && !team.length) return;
    if (team.length) return this.tellProjectAboutStatusChange(task, team, toStatus, actorId, holdReason, holdNote);
    const ownerId = task.assigneeId;
    const actorIsOwner = !ownerId || ownerId === actorId;
    const by = await this.prisma.user.findUnique({ where: { id: actorId }, select: { fullName: true } });
    const byName = by?.fullName ?? undefined;
    const base = { taskId: task.id, taskTitle: task.title, toStatus: toStatus.label, byName };

    if (toStatus.category === 'done') {
      if (actorIsOwner) {
        for (const id of await this.higherRolesOf(task, [actorId, ownerId])) await this.notifications.notify(id, 'status_changed', { ...base, completed: true });
      } else {
        await this.notifications.notify(ownerId!, 'status_changed', { ...base, completed: false });
      }
      return;
    }
    if (toStatus.requiresHoldReason) {
      if (!actorIsOwner) await this.notifications.notify(ownerId!, 'task_on_hold', { taskId: task.id, taskTitle: task.title, byName, reason: holdReason, waitingOn: holdNote });
      return;
    }
    if (!actorIsOwner) await this.notifications.notify(ownerId!, 'status_changed', base);
  }

  /** On a group project a change by one person is told to the others; completing it also tells the people above, like any task. */
  private async tellProjectAboutStatusChange(
    task: { id: string; title: string; assigneeId: string | null; createdById: string; departmentId: string },
    team: string[],
    toStatus: { label: string; category: string; requiresHoldReason: boolean },
    actorId: string,
    holdReason?: string,
    holdNote?: string,
  ) {
    const byName = (await this.prisma.user.findUnique({ where: { id: actorId }, select: { fullName: true } }))?.fullName ?? undefined;
    const base = { taskId: task.id, taskTitle: task.title, toStatus: toStatus.label, byName };
    for (const id of team.filter((x) => x !== actorId)) {
      if (toStatus.requiresHoldReason) await this.notifications.notifyOne(id, 'task_on_hold', { taskId: task.id, taskTitle: task.title, byName, reason: holdReason, waitingOn: holdNote });
      else await this.notifications.notifyOne(id, 'status_changed', base);
    }
    if (toStatus.category === 'done' && team.includes(actorId)) {
      for (const id of await this.higherRolesOf(task, [actorId, ...team])) await this.notifications.notifyOne(id, 'status_changed', { ...base, completed: true });
    }
  }

  /** The owner of a task, or everyone on a group project, except whoever just did the thing. */
  private async doersToTell(task: { id: string; assigneeId: string | null; workMode?: string | null }, actorId: string): Promise<string[]> {
    return (await doersOf(this.prisma, task)).filter((x) => x !== actorId);
  }

  /** The people above the owner of a task: their manager (or the department head when they have none), and whoever assigned it. */
  private async higherRolesOf(task: { assigneeId: string | null; createdById: string; departmentId: string }, exclude: (string | null | undefined)[]): Promise<string[]> {
    const out = new Set<string>();
    const owner = task.assigneeId ? await this.prisma.user.findUnique({ where: { id: task.assigneeId }, select: { managerId: true } }) : null;
    const dept = await this.prisma.department.findUnique({ where: { id: task.departmentId }, select: { headUserId: true } });
    const above = owner?.managerId ?? dept?.headUserId ?? null;
    if (above) out.add(above);
    if (task.createdById && task.createdById !== task.assigneeId) out.add(task.createdById);
    for (const x of exclude) if (x) out.delete(x);
    return [...out];
  }

  private async notifyReviewersOfSubmission(
    task: { id: string; title: string; departmentId: string; assigneeId?: string | null; createdById?: string | null },
    actorId: string,
  ) {
    const recipients = new Set<string>();

    // The person who assigned the work reviews it too.
    if (task.createdById && task.createdById !== actorId && task.createdById !== task.assigneeId) {
      recipients.add(task.createdById);
    }

    if (task.assigneeId) {
      const assignee = await this.prisma.user.findUnique({
        where: { id: task.assigneeId },
        select: { id: true, fullName: true, managerId: true },
      });
      if (assignee?.managerId && assignee.managerId !== actorId) {
        recipients.add(assignee.managerId);
      }
    }

    // Notify Department Head
    const department = await this.prisma.department.findUnique({
      where: { id: task.departmentId },
      select: { headUserId: true },
    });
    if (department?.headUserId && department.headUserId !== actorId) {
      recipients.add(department.headUserId);
    }

    // (everyone on a group project is doing the work, so none of them is asked to check it)
    for (const id of await groupMemberIds(this.prisma, task as { id: string; workMode?: string | null })) recipients.delete(id);

    // If no direct supervisor or head, alert managers/admins in the department
    if (recipients.size === 0) {
      const deptManagers = await this.prisma.user.findMany({
        where: {
          id: { not: actorId },
          isActive: true,
          OR: [
            {
              primaryDepartmentId: task.departmentId,
              roles: {
                some: {
                  role: {
                    permissions: { some: { permission: { key: 'task.delete' } } },
                  },
                },
              },
            },
            {
              roles: {
                some: {
                  role: { isSystemRole: true, name: 'Admin' },
                },
              },
            },
          ],
        },
        select: { id: true },
        take: 5,
      });
      for (const m of deptManagers) {
        recipients.add(m.id);
      }
    }

    const assignee = task.assigneeId
      ? await this.prisma.user.findUnique({ where: { id: task.assigneeId }, select: { fullName: true } })
      : null;

    for (const recipientId of recipients) {
      await this.notifications.notify(recipientId, 'task_submitted_for_review', {
        taskId: task.id,
        taskTitle: task.title,
        assigneeName: assignee?.fullName ?? 'An employee',
      });
    }
  }

  /**
   * Ensures all workflows have an 'In Review' status flagged as isReviewStatus=true
   * and the 'In Progress' status flagged as requiresEstimateBeforeEntry=true.
   * Called from onApplicationBootstrap in the workflow seeder.
   */
  async ensureDefaultWorkflowStatuses() {
    const workflows = await this.prisma.workflowDefinition.findMany({
      include: { statuses: true, transitions: true },
    });
    for (const wf of workflows) {
      const inProgressStatus = wf.statuses.find((s) => s.key === 'in_progress');
      let inReviewStatus = wf.statuses.find((s) => s.key === 'in_review' || (s.label && s.label.toLowerCase().includes('review')));
      const todoStatus = wf.statuses.find((s) => s.key === 'todo');
      const doneStatus = wf.statuses.find((s) => s.key === 'done');

      // Ensure in_review status exists and has isReviewStatus = true
      let createdReviewStatus = false;
      if (!inReviewStatus) {
        inReviewStatus = await this.prisma.workflowStatus.create({
          data: {
            workflowId: wf.id,
            key: 'in_review',
            label: 'In Review',
            category: 'in_progress',
            displayOrder: (inProgressStatus?.displayOrder ?? 1) + 1,
            color: '#f59e0b',
            requiresHoldReason: false,
            requiresEstimateBeforeEntry: false,
            isReviewStatus: true,
          },
        }).catch(() => undefined);
        createdReviewStatus = Boolean(inReviewStatus);
      } else if (!inReviewStatus.isReviewStatus) {
        await this.prisma.workflowStatus.update({
          where: { id: inReviewStatus.id },
          data: { isReviewStatus: true },
        }).catch(() => {});
      }

      // Wire up transitions for a review status we just had to create. (An existing review
      // status's transitions are the admin's to curate — never re-added behind their back.)
      if (!createdReviewStatus) continue;
      if (inProgressStatus && inReviewStatus) {
        const hasProgToRev = wf.transitions.some(
          (t) => t.fromStatusId === inProgressStatus.id && t.toStatusId === inReviewStatus!.id,
        );
        if (!hasProgToRev) {
          await this.prisma.workflowTransition.create({
            data: { workflowId: wf.id, fromStatusId: inProgressStatus.id, toStatusId: inReviewStatus.id },
          }).catch(() => {});
        }
      }

      if (inReviewStatus && doneStatus) {
        const hasRevToDone = wf.transitions.some(
          (t) => t.fromStatusId === inReviewStatus!.id && t.toStatusId === doneStatus.id,
        );
        if (!hasRevToDone) {
          await this.prisma.workflowTransition.create({
            data: { workflowId: wf.id, fromStatusId: inReviewStatus.id, toStatusId: doneStatus.id },
          }).catch(() => {});
        }
      }

      if (inReviewStatus && todoStatus) {
        const hasRevToTodo = wf.transitions.some(
          (t) => t.fromStatusId === inReviewStatus!.id && t.toStatusId === todoStatus.id,
        );
        if (!hasRevToTodo) {
          await this.prisma.workflowTransition.create({
            data: { workflowId: wf.id, fromStatusId: inReviewStatus.id, toStatusId: todoStatus.id },
          }).catch(() => {});
        }
      }
    }
  }

  // --- Phase 2: effort estimation ---

  async submitEstimate(user: AccessTokenPayload, taskId: string, requestedValue: number, unit: 'hours' | 'days') {
    const task = await this.get(user, taskId);

    // A days estimate is not typed in: it is every working day from the start date to the due date
    // (weekends and holidays skipped). Only a task with no dates yet falls back to the number sent.
    const value =
      unit === 'days' && task.startDate && task.dueDate
        ? Math.max(1, countWorkingDays(task.startDate, task.dueDate))
        : requestedValue;

    if (unit === 'hours' && (value < 0.25 || value > MAX_PLANNED_HOURS_PER_DAY)) {
      throw new BadRequestException(`Hours per day must be between 0.25 and ${MAX_PLANNED_HOURS_PER_DAY}: a working day has ${MAX_PLANNED_HOURS_PER_DAY} hours.`);
    }
    if (unit === 'days' && (value < 1 || value > 366)) {
      throw new BadRequestException('Days must be between 1 and 366.');
    }

    const isOverride = user.permissions.includes('task.override_locked_edits');
    if (task.estimateValue !== null) {
      const withinWindow =
        task.estimateSubmittedAt !== null && Date.now() - task.estimateSubmittedAt.getTime() <= 30 * 60 * 1000;
      const isOriginalSubmitter = task.estimateSubmittedById === user.sub;
      if (!isOverride && !isOriginalSubmitter) {
        throw new ForbiddenException('Only the person who submitted this estimate can change it — ask an Admin.');
      }
      if (!isOverride && !withinWindow) {
        // After the first half hour the person doing an hours task may still raise the hours a day themselves, as long as the total stays within
        // one working day (8 hours a day): planned for 5 they can add up to 3, planned for 2 up to 6. Lowering it, or going past 8, is asked for.
        // The whole task is then worked out again from the new estimate; the time already clocked still earns its marks.
        const allowed = unit === 'hours' && task.estimateUnit === 'hours' && task.estimateValue !== null && value > task.estimateValue && value <= MAX_PLANNED_HOURS_PER_DAY && (await isDoer(this.prisma, task, user.sub));
        if (!allowed) {
          throw new ForbiddenException(task.estimateUnit === 'hours' && unit === 'hours' && value > MAX_PLANNED_HOURS_PER_DAY ? `A day has ${MAX_PLANNED_HOURS_PER_DAY} working hours, so an hours-a-day task cannot be planned for more than that.` : 'You can raise the hours a day yourself, up to 8 hours a day in all. To lower it, or to change anything else, use "Request a change" so your manager can approve it.');
        }
      }
    } else if (!isOverride) {
      // A task with no estimate yet: only the current assignee can submit the first estimate.
      // If the task is unassigned, only a Manager or above may submit.
      if (task.assigneeId === null) {
        if (!this.isManagerOrAbove(user, task.departmentId)) {
          throw new ForbiddenException('Only a Manager can submit an estimate for an unassigned task.');
        }
      } else if (!(await isDoer(this.prisma, task, user.sub))) {
        throw new ForbiddenException('Only the assignee can submit an effort estimate for this task.');
      }
    }

    // Turning an hours task into a days task: a running work timer has no meaning any more, so it is banked and stopped first.
    if (unit === 'days' && task.estimateUnit === 'hours' && (task.timerStartedAt || isGroupProject(task))) {
      await this.bankRunningTimer(taskId, user.sub, 'Task changed to a days task');
    }

    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        estimateValue: value,
        estimateUnit: unit,
        estimateSubmittedAt: new Date(),
        estimateSubmittedById: user.sub,
      },
    });
    // Logged even for the submitter's own edit within the window, not just Admin overrides —
    // the user was explicit: "we will log the change even the admin does it."
    await this.logActivity(taskId, user.sub, 'estimate_submitted', {
      previousValue: task.estimateValue,
      previousUnit: task.estimateUnit,
      value,
      unit,
      isOverride: isOverride && !(task.estimateSubmittedById === user.sub),
    });
    void updated;
    return this.get(user, taskId);
  }

  /**
   * Banks the live session of a running timer into a TimeLog, stops the timer and re-syncs the
   * task's logged total. Sessions shorter than 15 seconds are discarded (accidental clicks);
   * anything longer is rounded to the nearest minute, minimum one. Returns minutes banked.
   */
  private async bankRunningTimer(taskId: string, userId: string, note: string, stopAt?: Date): Promise<number> {
    // (a group project keeps a clock for each person: this stops all of them)
    await this.bankMemberTimer(taskId, null, note);
    const before = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { timerStartedAt: true, estimateUnit: true },
    });
    if (!before?.timerStartedAt) return 0;
    // Claim the clock first: the one-minute sweeper and a person clocking out at the same moment must not both bank the same run.
    const claimed = await this.prisma.task.updateMany({ where: { id: taskId, timerStartedAt: before.timerStartedAt }, data: { timerStartedAt: null } });
    if (claimed.count === 0) return 0;

    // What was really worked: the minutes between clock-in and now, rounded to the nearest minute (a few seconds is nothing).
    // A run is never counted past 6:30 PM of the day it started (office hours), and a run can never be banked as longer than
    // the task allows, so a late pause cannot add extra minutes.
    const tz = await getOrgTimezone(this.prisma);
    const dayEnd = workDayEndFor(before.timerStartedAt, tz);
    const latest = dayEnd && dayEnd.getTime() < Date.now() ? dayEnd : new Date();
    const endedAt = stopAt && stopAt < latest ? stopAt : latest;
    const elapsedMs = Math.max(0, endedAt.getTime() - before.timerStartedAt.getTime());
    const cap = await this.prisma.task.findUnique({ where: { id: taskId }, select: { estimateValue: true, estimateUnit: true, startDate: true, dueDate: true, totalLoggedMinutes: true } });
    const allowed = cap ? this.sessionCapMinutes(cap) : Infinity;
    const sessionMinutes = Math.min(Math.round(elapsedMs / 60000), allowed);

    if (sessionMinutes > 0 && before.estimateUnit === 'hours') {
      await this.prisma.timeLog.create({
        data: { taskId, userId, minutes: sessionMinutes, note, loggedAt: endedAt },
      });
      await this.logActivity(taskId, userId, 'time_logged', { minutes: sessionMinutes, note });
    }
    const total = await this.sumTimeLogMinutes(taskId);
    await this.prisma.task.update({
      where: { id: taskId },
      data: { timerStartedAt: null, totalLoggedMinutes: total },
    });
    return sessionMinutes;
  }

  /** Is this person's clock running on some other task (their own task, or a group project they are on)? Its title, or null. */
  private async runningElsewhere(userId: string, exceptTaskId: string): Promise<string | null> {
    const own = await this.prisma.task.findFirst({ where: { assigneeId: userId, timerStartedAt: { not: null }, deletedAt: null, id: { not: exceptTaskId } }, select: { title: true } });
    if (own) return own.title;
    const project = await this.prisma.taskCollaborator.findFirst({ where: { userId, timerStartedAt: { not: null }, taskId: { not: exceptTaskId }, task: { deletedAt: null } }, select: { task: { select: { title: true } } } });
    return project?.task.title ?? null;
  }

  /**
   * Group project planned in hours: stops one person's clock (or everyone's, when no person is given) and logs what they worked, with the
   * same limits as any other clock (never past 6:30 PM of the day it started, never longer than their plan allows in one run). Minutes logged.
   */
  async bankMemberTimer(taskId: string, userId: string | null, note: string): Promise<number> {
    const rows = await this.prisma.taskCollaborator.findMany({ where: { taskId, timerStartedAt: { not: null }, ...(userId ? { userId } : {}) }, select: { id: true, userId: true, timerStartedAt: true } });
    if (!rows.length) return 0;
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { estimateValue: true, estimateUnit: true, startDate: true, dueDate: true } });
    if (!task) return 0;
    const tz = await getOrgTimezone(this.prisma);
    let logged = 0;
    for (const r of rows) {
      const dayEnd = workDayEndFor(r.timerStartedAt!, tz);
      const endedAt = dayEnd && dayEnd.getTime() < Date.now() ? dayEnd : new Date();
      const mine = (await this.prisma.timeLog.aggregate({ where: { taskId, userId: r.userId }, _sum: { minutes: true } }))._sum.minutes ?? 0;
      const allowed = this.sessionCapMinutes({ ...task, totalLoggedMinutes: mine });
      const minutes = Math.min(Math.round(Math.max(0, endedAt.getTime() - r.timerStartedAt!.getTime()) / 60000), allowed);
      if (minutes > 0 && task.estimateUnit === 'hours') {
        await this.prisma.timeLog.create({ data: { taskId, userId: r.userId, minutes, note, loggedAt: endedAt } });
        await this.logActivity(taskId, r.userId, 'time_logged', { minutes, note });
        logged += minutes;
      }
      await this.prisma.taskCollaborator.update({ where: { id: r.id }, data: { timerStartedAt: null } });
    }
    await this.prisma.task.update({ where: { id: taskId }, data: { totalLoggedMinutes: await this.sumTimeLogMinutes(taskId) } });
    return logged;
  }

  /** A task that becomes a group project while its owner's clock is running: the clock carries on as the owner's own. */
  async moveTimerToMember(taskId: string, ownerId: string): Promise<void> {
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { timerStartedAt: true } });
    if (!task?.timerStartedAt) return;
    await this.prisma.taskCollaborator.updateMany({ where: { taskId, userId: ownerId }, data: { timerStartedAt: task.timerStartedAt } });
    await this.prisma.task.update({ where: { id: taskId }, data: { timerStartedAt: null } });
  }

  /**
   * The clock rules for the personal clocks of group projects, run once a minute: stopped at 6:30 PM, at midnight, after 12 hours of work in a
   * day, when the planned time of the run is reached, or when the task or the person is gone. Returns how many were stopped.
   */
  async sweepMemberTimers(): Promise<number> {
    const rows = await this.prisma.taskCollaborator.findMany({
      where: { timerStartedAt: { not: null } },
      select: { userId: true, status: true, timerStartedAt: true, user: { select: { isActive: true } }, task: { select: { id: true, title: true, deletedAt: true, estimateValue: true, estimateUnit: true, startDate: true, dueDate: true } } },
    });
    if (!rows.length) return 0;
    const tz = await getOrgTimezone(this.prisma);
    const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    let stopped = 0;
    for (const r of rows) {
      const started = r.timerStartedAt!;
      const todayStart = zonedDayStart(new Date(), tz);
      const dayEnd = workDayEndFor(started, tz);
      const ran = Math.max(0, Math.floor((Date.now() - started.getTime()) / 60000));
      const today = (await this.prisma.timeLog.aggregate({ where: { userId: r.userId, loggedAt: { gte: todayStart } }, _sum: { minutes: true } }))._sum.minutes ?? 0;
      const mine = (await this.prisma.timeLog.aggregate({ where: { taskId: r.task.id, userId: r.userId }, _sum: { minutes: true } }))._sum.minutes ?? 0;
      let note: string | null = null;
      let reason: string | null = null;
      if (r.task.deletedAt || !r.user.isActive || r.status !== 'accepted') note = 'Auto-logged: timer stopped (task archived, or the person is no longer on it)';
      else if (dayEnd && dayEnd.getTime() <= Date.now()) { note = 'Auto-logged: paused at 6:30 PM (end of the working day)'; reason = 'it was 6:30 PM, the end of the working day'; }
      else if (dayOf(started) < dayOf(new Date())) { note = 'Auto-logged: clock stopped at midnight'; reason = 'it was midnight'; }
      else if (today + Math.max(0, (Date.now() - Math.max(started.getTime(), todayStart.getTime())) / 60000) >= 12 * 60) { note = 'Auto-logged: clock stopped after 12 hours of work today'; reason = 'you reached 12 hours of work today'; }
      else if (ran >= this.sessionCapMinutes({ ...r.task, totalLoggedMinutes: mine })) { note = 'Auto-logged: estimated time reached (auto-paused)'; reason = 'the planned time for this run was reached'; }
      if (!note) continue;
      await this.bankMemberTimer(r.task.id, r.userId, note);
      stopped++;
      if (reason) await this.notifications.notifyOne(r.userId, 'day_end_paused', { taskId: r.task.id, taskTitle: r.task.title, reason }, ['in_app']);
    }
    return stopped;
  }

  /**
   * Is the work clock allowed to run for this person right now? Office hours (Monday to Friday, 9:30 AM to 6:30 PM, organisation time)
   * and not one of the public holidays of the region they work in.
   */
  async isWorkingMoment(userId: string | null | undefined, at: Date = new Date()): Promise<boolean> {
    const tz = await getOrgTimezone(this.prisma);
    if (!isWithinWorkingHours(at, tz)) return false;
    if (!userId) return true;
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { workCountry: true, workState: true } });
    if (!u) return true;
    const holidays = await this.holidayCalendars.getHolidayDateKeys(u.workCountry, u.workState);
    return !holidays.has(zonedParts(at, tz).dayKey);
  }

  /**
   * Office hours end at 6:30 PM: a clock that is still running is paused and the time worked is banked. The person clocks in
   * again the next working day (they are told in the app). Returns the minutes banked, or null when nothing needed pausing.
   */
  async pauseTimerAtDayEnd(taskId: string): Promise<number | null> {
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, select: { timerStartedAt: true, assigneeId: true, createdById: true } });
    if (!t?.timerStartedAt) return null;
    const tz = await getOrgTimezone(this.prisma);
    const dayEnd = workDayEndFor(t.timerStartedAt, tz);
    // a clock started outside office hours (an admin clocking in late) is left to the normal limits
    if (!dayEnd || dayEnd.getTime() > Date.now()) return null;
    const minutes = await this.bankRunningTimer(taskId, t.assigneeId ?? t.createdById, 'Auto-logged: paused at 6:30 PM (end of the working day)');
    await this.logActivity(taskId, t.assigneeId ?? t.createdById, 'auto_paused', { note: 'Clock stopped automatically at 6:30 PM, the end of the working day. Clock in again whenever you work, at any hour.' });
    return minutes;
  }

  /** Stops and banks a running timer on behalf of the system (sweeper, archive). Returns minutes banked. */
  /** When a task is passed to the next collaborator while it is In Review or On Hold, it goes back to In Progress for them. */
  async resumeForNextPerson(taskId: string, actorId: string): Promise<void> {
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { workflowId: true, status: { select: { category: true, isReviewStatus: true, requiresHoldReason: true, key: true, label: true } } } });
    if (!task) return;
    const paused = this.isReviewStatus(task.status) || task.status.requiresHoldReason || task.status.category === 'todo';
    if (!paused) return;
    const working = await this.prisma.workflowStatus.findFirst({
      where: { workflowId: task.workflowId, category: 'in_progress', requiresHoldReason: false, isReviewStatus: false },
      orderBy: { displayOrder: 'asc' },
      select: { id: true },
    });
    if (working) await this.applyStatusChange(taskId, working.id, actorId, undefined, undefined, { quiet: true });
  }

  /** Stops a running timer and banks the session, when the task is passed to the next collaborator. */
  async bankTimerForHandoff(taskId: string, userId: string, note: string, stopAt?: Date): Promise<number> {
    return this.bankRunningTimer(taskId, userId, note, stopAt);
  }

  /**
   * Leave: work that is In Progress when a person's leave begins is put On Hold with the note "On leave" and the person is told. When the
   * leave is over the tasks held for it go back to In Progress by themselves (once). Held days earn nothing (not even through finishing early), but are never held against the person.
   */
  async leaveSweep(): Promise<{ held: number; resumed_reminders: number }> {
    const today = await orgTodayUtcMidnight(this.prisma);
    const todayDate = new Date(today);
    let held = 0;
    let resumedReminders = 0;
    const onLeave = await this.prisma.userLeave.findMany({ where: { fromDate: { lte: todayDate }, toDate: { gte: todayDate } }, select: { id: true, userId: true } });
    for (const l of onLeave) {
      const reason = (await this.prisma.onHoldReason.findFirst({ where: { label: 'On leave' } })) ?? (await this.prisma.onHoldReason.create({ data: { label: 'On leave' } }));
      const tasks = await this.prisma.task.findMany({
        // (a group project goes on while others on it are at work: the leave days simply do not count for the person who is away)
        where: { assigneeId: l.userId, deletedAt: null, isGroup: false, OR: [{ workMode: null }, { workMode: { not: GROUP_MODE } }], status: { category: 'in_progress', requiresHoldReason: false, isReviewStatus: false } },
        select: { id: true, title: true, workflowId: true },
      });
      for (const t of tasks) {
        // each task is held once per leave: work started during the leave is held too, but a task the person resumes on purpose is not held again
        const key = `${l.id}|${t.id}`;
        const already = await this.prisma.reminderLog.findFirst({ where: { kind: 'leave_hold_task', subjectKey: key, userId: l.userId }, select: { id: true } });
        if (already) continue;
        await this.prisma.reminderLog.create({ data: { kind: 'leave_hold_task', subjectKey: key, userId: l.userId } });
        const holdStatus = await this.prisma.workflowStatus.findFirst({ where: { workflowId: t.workflowId, requiresHoldReason: true }, orderBy: { displayOrder: 'asc' }, select: { id: true } });
        if (!holdStatus) continue;
        await this.applyStatusChange(t.id, holdStatus.id, l.userId, reason.id, 'On leave', { quiet: true });
        await this.notifications.notify(l.userId, 'on_leave_hold', { taskId: t.id, taskTitle: t.title }, ['in_app']).catch(() => undefined);
        held++;
      }
    }
    // the leave is over: the tasks held for it go back to In Progress by themselves (once per leave), and the person is told
    const ended = await this.prisma.userLeave.findMany({ where: { toDate: { lt: todayDate, gte: new Date(today - 14 * 86_400_000) } }, select: { id: true, userId: true } });
    for (const l of ended) {
      const done = await this.prisma.reminderLog.findFirst({ where: { kind: 'leave_ended', subjectKey: l.id, userId: l.userId }, select: { id: true } });
      if (done) continue;
      const heldKeys = await this.prisma.reminderLog.findMany({ where: { kind: 'leave_hold_task', userId: l.userId, subjectKey: { startsWith: `${l.id}|` } }, select: { subjectKey: true } });
      const heldIds = heldKeys.map((k) => k.subjectKey.split('|')[1]).filter(Boolean);
      const stillHeld = heldIds.length
        ? await this.prisma.task.findMany({ where: { id: { in: heldIds }, deletedAt: null, onHoldSince: { not: null }, onHoldReason: { label: 'On leave' } }, select: { id: true, title: true, workflowId: true } })
        : [];
      await this.prisma.reminderLog.create({ data: { kind: 'leave_ended', subjectKey: l.id, userId: l.userId } });
      if (stillHeld.length === 0) continue;
      for (const t of stillHeld) {
        const working = await this.prisma.workflowStatus.findFirst({ where: { workflowId: t.workflowId, category: 'in_progress', requiresHoldReason: false, isReviewStatus: false }, orderBy: { displayOrder: 'asc' }, select: { id: true } });
        if (working) await this.applyStatusChange(t.id, working.id, l.userId, undefined, 'Back from leave', { quiet: true });
      }
      await this.notifications.notify(l.userId, 'leave_ended', { count: stillHeld.length, titles: stillHeld.map((x) => x.title).slice(0, 3).join(', ') });
      resumedReminders++;
    }
    return { held, resumed_reminders: resumedReminders };
  }

  async stopTimerBySystem(taskId: string, note: string): Promise<number> {
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, select: { assigneeId: true, createdById: true } });
    if (!t) return 0;
    return this.bankRunningTimer(taskId, t.assigneeId ?? t.createdById, note);
  }

  /**
   * Employee clock-out — banks the active session time into a TimeLog and stops the timer
   * without changing the task's workflow status. The task stays In Progress; the assignee
   * can restart the timer later with Clock In.
   */
  async clockOut(user: AccessTokenPayload, taskId: string) {
    const existing = await this.get(user, taskId);

    if (!this.isManagerOrAbove(user, existing.departmentId) && !(await isDoer(this.prisma, existing, user.sub))) {
      throw new ForbiddenException('You can only clock out of tasks assigned to you.');
    }
    if (isGroupProject(existing)) {
      // everyone stops their own clock (a manager who is not on the project stops all of them)
      const mine = (await groupMemberIds(this.prisma, existing)).includes(user.sub);
      if ((await this.bankMemberTimer(taskId, mine ? user.sub : null, 'Auto-logged: employee clocked out')) > 0) await this.logActivity(taskId, user.sub, 'clocked_out', {});
      return this.get(user, taskId);
    }

    // Days-unit tasks are calendar-tracked — no timer to stop. Idempotent when already stopped.
    if (existing.estimateUnit !== 'hours' || existing.timerStartedAt === null) {
      return existing;
    }

    const sessionMinutes = await this.bankRunningTimer(
      taskId,
      existing.assigneeId ?? user.sub,
      'Auto-logged: employee clocked out',
    );
    const newTotalLogged = await this.sumTimeLogMinutes(taskId);

    await this.notifyIfEffortBudgetCrossed(existing, newTotalLogged - sessionMinutes, newTotalLogged);
    await this.logActivity(taskId, user.sub, 'clocked_out', {});

    return this.get(user, taskId);
  }

  /**
   * Employee clock-in — starts or resumes the live session timer on a task that is currently
   * in an In Progress status (e.g. after clocking out, or returning to work).
   * Idempotent: if the timer is already running, returns the task without modification.
   */
  async clockIn(user: AccessTokenPayload, taskId: string) {
    const existing = await this.get(user, taskId);

    if (!this.isManagerOrAbove(user, existing.departmentId) && !(await isDoer(this.prisma, existing, user.sub))) {
      throw new ForbiddenException('You can only clock in to tasks assigned to you.');
    }

    const before = await this.prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      include: { status: true },
    });

    if (!this.isInProgressStatus(before.status)) {
      throw new BadRequestException('Clock in is only available for tasks in an In Progress status.');
    }

    // Days-unit tasks are tracked by calendar dates, not hourly clock-in/out.
    if (before.estimateUnit !== 'hours') {
      throw new BadRequestException('Clock in is only for tasks planned in hours per day. Day-based tasks are tracked by their dates.');
    }

    // Ensure mandatory scheduling details are provided before clocking in
    if ((!before.startDate || !before.dueDate || !before.estimateValue || before.estimateValue <= 0) && !this.isAdminUser(user)) {
      throw new BadRequestException(
        'Cannot clock in to this task. Start Date, Due Date, and Effort Estimate are mandatory before starting work.',
      );
    }

    if (isGroupProject(before)) {
      const row = await this.prisma.taskCollaborator.findFirst({ where: { taskId, userId: user.sub, status: 'accepted' }, select: { id: true, timerStartedAt: true } });
      if (!row) throw new BadRequestException('Only the people on this group project can clock in on it: each person has their own clock.');
      if (row.timerStartedAt) return this.get(user, taskId);
      const busy = await this.runningElsewhere(user.sub, taskId);
      if (busy) throw new BadRequestException(`A timer is already running on "${busy}". Clock out of it before starting another task.`);
      await this.prisma.taskCollaborator.update({ where: { id: row.id }, data: { timerStartedAt: new Date() } });
      await this.logActivity(taskId, user.sub, 'clocked_in', { note: 'Employee clocked in' });
      return this.get(user, taskId);
    }

    // Idempotent: if timer is already running, return existing task.
    if (before.timerStartedAt !== null) {
      return this.get(user, taskId);
    }

    // Work can be clocked at any hour and on any day: evenings, weekends and holidays included. A clock that is left running is stopped by
    // itself (and the person is told), see pauseTimerAtDayEnd and checkAndAutoPauseDailyCap.

    // The person doing the work can only be on the clock for one task at a time — otherwise the
    // same hour would be double-counted across tasks.
    const workerId = before.assigneeId ?? user.sub;
    const busy = await this.runningElsewhere(workerId, taskId);
    if (busy) {
      throw new BadRequestException(
        `A timer is already running on "${busy}". Clock out of it before starting another task.`,
      );
    }

    await this.prisma.task.update({
      where: { id: taskId },
      data: { timerStartedAt: new Date() },
    });

    await this.logActivity(taskId, user.sub, 'clocked_in', { note: 'Employee clocked in' });

    return this.get(user, taskId);
  }

  // --- v1.1: Time tracking (docs/05-FEATURES.md §2.1 — optional everywhere, per B1 default) ---

  async listTimeLogs(user: AccessTokenPayload, taskId: string) {
    await this.get(user, taskId);
    return this.prisma.timeLog.findMany({ where: { taskId }, orderBy: { loggedAt: 'desc' } });
  }

  /**
   * Shared task filter for the timesheet endpoints: always limited to the caller's department
   * scope (a Manager in one department must not read another department's hours), optionally
   * narrowed to an assignee / department, and — when a period is given — to tasks that are
   * scheduled in it or have time logged in it.
   */
  private timesheetWhere(
    user: AccessTokenPayload,
    params: { department_id?: string; from?: string; to?: string },
    assigneeId?: string,
    grant?: GrantScope | null,
  ): Prisma.TaskWhereInput {
    // Someone who is not a manager but was given the Timesheet sees only what the grant covers (plus their own work).
    const scopeFragment = grant
      ? grant.org
        ? {}
        : { OR: [{ departmentId: { in: grant.departmentIds } }, { assigneeId: { in: [user.sub, ...grant.personIds] } }, onGroupProject({ in: [user.sub, ...grant.personIds] })] }
      : departmentScopeWhere(user);
    if (params.department_id && !(grant && (grant.org || grant.departmentIds.includes(params.department_id)))) assertDepartmentScope(user, params.department_id);
    const range = (field: 'dueDate' | 'startDate' | 'loggedAt') => ({
      [field]: {
        ...(params.from ? { gte: new Date(params.from) } : {}),
        ...(params.to ? { lte: new Date(params.to + (params.to.length <= 10 ? 'T23:59:59.999Z' : '')) } : {}),
      },
    });
    return {
      deletedAt: null,
      AND: [
        scopeFragment,
        ...(params.from || params.to
          ? [{ OR: [range('dueDate'), range('startDate'), { timeLogs: { some: range('loggedAt') } }, this.runningThrough(params)] }]
          : []),
        // a person's tasks include the group projects they are on
        ...(assigneeId ? [doingWhere(assigneeId)] : []),
      ],
      ...(params.department_id ? { departmentId: params.department_id } : {}),
    };
  }

  /** Begun by the end of the period and not over before it began: a long task running through the whole period belongs to it too. */
  private runningThrough(params: { from?: string; to?: string }): Prisma.TaskWhereInput {
    const from = params.from ? new Date(params.from) : null;
    return {
      ...(params.to ? { startDate: { lte: new Date(`${params.to.slice(0, 10)}T23:59:59.999Z`) } } : { startDate: { not: null } }),
      // (ticked off later than the month of its end date does not move it: it stays in that month, as on the scorecard)
      ...(from ? { OR: [{ dueDate: { gte: from } }, { heldDays: { gt: 0 }, completedAt: { gte: from } }, { completedAt: null, status: { category: { notIn: ['done', 'cancelled'] } } }] } : {}),
    };
  }

  /**
   * The time spent on each task between two days, in minutes: the same day by day hours as one person's timesheet, so the screens agree.
   * A task counted in hours: the time logged on those days plus the hours counted by the plan. Any other task: the hours the scorecard
   * puts on those days.
   */
  private async minutesInPeriod(
    tasks: { id: string; assigneeId: string | null; estimateUnit: string | null; createdAt: Date; startDate: Date | null; dueDate: Date | null; completedAt: Date | null; heldDays: number | null; status: { category: string; requiresHoldReason?: boolean | null; isReviewStatus?: boolean | null }; assignee?: { workCountry: string; workState: string } | null; timeLogs: { minutes: number; loggedAt: Date; userId: string }[] }[],
    params: { from?: string; to?: string },
    onlyPerson?: string,
  ): Promise<Map<string, number>> {
    const tz = await getOrgTimezone(this.prisma);
    const keyOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    const today = keyOf(new Date());
    const from = params.from?.slice(0, 10) ?? '0000-00-00';
    const to = params.to && params.to.slice(0, 10) < today ? params.to.slice(0, 10) : today;
    const inside = (day: string) => day >= from && day <= to;

    const owners = await this.prisma.user.findMany({ where: { id: { in: [...new Set(tasks.map((t) => t.assigneeId).filter((x): x is string => !!x))] } }, select: { id: true, primaryDepartmentId: true } });
    const deptOf = new Map(owners.map((o) => [o.id, o.primaryDepartmentId]));
    const byDept = new Map<string, Map<string, Map<string, Map<string, number>>>>();
    if (this.scorecards) {
      for (const dept of new Set(owners.map((o) => o.primaryDepartmentId).filter((x): x is string => !!x))) {
        try {
          byDept.set(dept, await this.scorecards.workedHours(dept));
        } catch {
          /* the scorecard source is unavailable: those tasks show what is on their clock */
        }
      }
    }

    const out = new Map<string, number>();
    const unknown: typeof tasks = [];
    for (const t of tasks) {
      const dept = t.assigneeId ? deptOf.get(t.assigneeId) : null;
      const used = dept ? byDept.get(dept) : undefined;
      const clocked = t.timeLogs.filter((l) => inside(keyOf(l.loggedAt)) && (!onlyPerson || l.userId === onlyPerson)).reduce((s, l) => s + l.minutes, 0);
      if (t.estimateUnit === 'hours') {
        let planned = 0;
        for (const [person, days] of (used && this.scorecards?.autoHoursOf(used).get(t.id)) || []) {
          if (onlyPerson && person !== onlyPerson) continue;
          for (const [day, minutes] of days) if (inside(day)) planned += minutes;
        }
        out.set(t.id, Math.round(clocked + planned));
        continue;
      }
      const people = used?.get(t.id);
      if (!people) {
        out.set(t.id, clocked);
        if (!clocked) unknown.push(t);
        continue;
      }
      let hours = 0;
      for (const [person, days] of people) {
        if (onlyPerson && person !== onlyPerson) continue;
        for (const [day, h] of days) if (inside(day)) hours += h;
      }
      out.set(t.id, Math.round(hours * 60));
    }

    // a task counted in days whose marks wait for a manager has no day by day credit: the days it was being worked on count, and a day
    // with several such tasks is shared between them (as on the timesheet)
    const waiting = unknown.filter((t) => t.estimateUnit === 'days');
    if (waiting.length) {
      const shared = new Map<string, { taskId: string; minutes: number }[]>();
      const statuses = await this.prisma.workflowStatus.findMany({ select: { id: true, category: true, requiresHoldReason: true, isReviewStatus: true } });
      const active = new Map(statuses.map((x) => [x.id, x.category === 'in_progress' && !x.requiresHoldReason && !x.isReviewStatus]));
      const paused = new Map(statuses.map((x) => [x.id, !!x.requiresHoldReason || !!x.isReviewStatus]));
      const log = await this.prisma.activityLogEntry.findMany({ where: { taskId: { in: waiting.map((t) => t.id) }, action: 'status_changed' }, orderBy: { createdAt: 'asc' }, select: { taskId: true, createdAt: true, metadata: true } });
      for (const t of waiting) {
        const events = log.filter((e) => e.taskId === t.id).map((e) => {
          const m = (e.metadata ?? {}) as { from?: string; to?: string };
          return { at: e.createdAt, from: active.get(m.from ?? '') ?? false, to: active.get(m.to ?? '') ?? false, paused: paused.get(m.to ?? '') ?? false };
        });
        const holidays = t.assignee ? await this.holidayCalendars.getHolidayDateKeys(t.assignee.workCountry, t.assignee.workState) : getOrgHolidays();
        const days = workedMinutesByDay({ createdAt: t.createdAt, startDate: t.startDate, dueDate: t.dueDate, heldDays: t.heldDays, completedAt: t.completedAt, category: t.status.category, requiresHoldReason: t.status.requiresHoldReason, isReviewStatus: t.status.isReviewStatus, halfDay: isHalfDay(t) }, events, { holidays, tz, now: new Date() }, { roundUp: true });
        for (const [day, minutes] of days) {
          if (!inside(day) || minutes <= 0) continue;
          const key = `${t.assigneeId}|${day}`;
          shared.set(key, [...(shared.get(key) ?? []), { taskId: t.id, minutes }]);
        }
      }
      for (const parts of shared.values()) {
        const total = parts.reduce((s, p) => s + p.minutes, 0);
        const day = Math.max(...parts.map((p) => p.minutes));
        for (const p of parts) out.set(p.taskId, (out.get(p.taskId) ?? 0) + Math.round((day * p.minutes) / total));
      }
    }
    return out;
  }

  private async teamGrant(user: AccessTokenPayload): Promise<GrantScope> {
    const own = grantScope(user, 'timesheet');
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { primaryDepartmentId: true } });
    return { org: own?.org ?? false, departmentIds: [...(own?.departmentIds ?? []), ...(me?.primaryDepartmentId ? [me.primaryDepartmentId] : [])], personIds: own?.personIds ?? [] };
  }

  /**
   * Aggregated timesheet — returns one row per task with total logged minutes.
   * Employees see only their own tasks; managers/admins see all tasks in the given department.
   */
  async listAllTimeLogs(
    user: AccessTokenPayload,
    params: { department_id?: string; from?: string; to?: string; user_id?: string; team?: boolean },
  ) {
    const manager = this.isManagerOrAbove(user) || seesEveryone(user);
    // the Timeline's team view: an employee also sees the rows of their own primary department (nothing else is widened)
    const grant = manager ? null : params.team ? await this.teamGrant(user) : grantScope(user, 'timesheet');
    const isPrivileged = manager || !!grant;

    // Employees are always scoped to their own tasks only
    const assigneeFilter = !isPrivileged ? user.sub : params.user_id ?? undefined;

    const where = this.timesheetWhere(user, params, assigneeFilter, grant);

    const tasks = await this.prisma.task.findMany({
      where,
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      take: 500,
      include: {
        status: { select: { id: true, label: true, color: true, category: true, isReviewStatus: true, requiresHoldReason: true } },
        priority: { select: { id: true, label: true, color: true } },
        assignee: { select: { id: true, fullName: true, email: true, workCountry: true, workState: true } },
        department: { select: { id: true, name: true } },
        parentTask: { select: { title: true, isGroup: true } },
        timeLogs: { select: { minutes: true, loggedAt: true, userId: true } },
        collaborators: { where: { status: 'accepted' }, orderBy: { position: 'asc' }, select: { userId: true, user: { select: { fullName: true, email: true } } } },
      },
    });
    // a group project is listed under the person asked about, with their own clock; with nobody asked about, under everyone on it
    const onIt = (t: (typeof tasks)[number]) => (t.workMode === GROUP_MODE ? t.collaborators : []);
    const asked = (t: (typeof tasks)[number]) => onIt(t).find((c) => c.userId === assigneeFilter) ?? null;
    for (const t of tasks) if (asked(t) && t.estimateUnit === 'hours') t.timeLogs = t.timeLogs.filter((l) => l.userId === assigneeFilter);
    // with a period chosen, the hours are those spent inside it; without one, everything spent on the task
    const periodChosen = !!(params.from || params.to);
    const inPeriod = periodChosen ? await this.minutesInPeriod(tasks as never, params, assigneeFilter) : null;
    const workedBy = periodChosen ? new Map<string, number | null>() : await this.workedMinutesMany(tasks.filter((t) => t.estimateUnit !== 'hours') as never);
    const planned = periodChosen ? new Map<string, number>() : await this.plannedHours(tasks);
    const overdue = await this.overdueFlags(tasks as never);

    return tasks.map((t) => ({
      id: t.id,
      title: t.title,
      ...overdue.get(t.id),
      parent_title: t.parentTask && !t.parentTask.isGroup ? t.parentTask.title : null,
      parent_task_id: t.parentTaskId,
      is_group: t.isGroup,
      is_mine: t.assigneeId === user.sub || onIt(t).some((c) => c.userId === user.sub),
      assignee_id: asked(t)?.userId ?? t.assigneeId,
      assignee_name: asked(t)?.user.fullName ?? (onIt(t).length > 1 ? onIt(t).map((c) => c.user.fullName).join(', ') : t.assignee?.fullName ?? null),
      assignee_email: asked(t)?.user.email ?? t.assignee?.email ?? null,
      department_id: t.departmentId,
      department_name: t.department?.name ?? null,
      status: t.status,
      priority: t.priority,
      start_date: t.startDate,
      due_date: t.dueDate,
      effective_due_date: t.dueDate ? this.endWithHolds(t.dueDate, t.heldDays) : null,
      held_days: t.heldDays ?? 0,
      created_at: t.createdAt,
      completed_at: t.completedAt,
      estimate_unit: t.estimateUnit,
      total_logged_minutes: inPeriod ? (inPeriod.get(t.id) ?? 0) : this.timesheetMinutes(t, workedBy.get(t.id)) + (planned.get(t.id) ?? 0),
    }));
  }

  /**
   * Time on a task for the timesheet: the clocked time of a task counted in hours; for a day-based task (no clock) 8 hours for every
   * working day from its start up to when it finished (or today), within its end date, held days left out; a half-day task counts 4.
   */
  private timesheetMinutes(t: { estimateUnit: string | null; startDate: Date | null; dueDate: Date | null; completedAt: Date | null; heldDays?: number | null; dayPortion?: string | null; status: { category: string } | null; timeLogs: { minutes: number }[] }, worked?: number | null): number {
    const logged = t.timeLogs.reduce((sum, l) => sum + l.minutes, 0);
    if (t.estimateUnit === 'hours') return logged;
    // a day task: the hours the scorecard credits (the same everywhere); only when that is not known, its own clock
    if (worked != null) return worked;
    if (logged > 0) return logged;
    // a day-based task has no clock: the hours it was really worked (whole hours, every started hour counting)
    return worked ?? 0;
  }

  /**
   * Per-employee timesheet detail — returns every task assigned to a given user with
   * all individual time-log entries expanded. Role-scoped: employees can only query their
   * own ID; managers/admins can query any user in their department scope.
   */
  async employeeTimesheetDetail(
    actor: AccessTokenPayload,
    targetUserId: string,
    params: { department_id?: string; from?: string; to?: string },
  ) {
    const isPrivileged = this.isManagerOrAbove(actor) || seesEveryone(actor);
    const grant = isPrivileged ? null : grantScope(actor, 'timesheet');

    // Employees can only view their own detail, unless a Timesheet grant covers this person
    if (!isPrivileged && actor.sub !== targetUserId && !(await grantCoversPerson(this.prisma, actor, 'timesheet', targetUserId))) {
      throw new ForbiddenException('You can only view your own timesheet detail.');
    }

    const where = this.timesheetWhere(actor, params, targetUserId, actor.sub === targetUserId ? null : grant && { org: true, departmentIds: [], personIds: [] });

    const tasks = await this.prisma.task.findMany({
      where,
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      take: 500,
      include: {
        status: { select: { id: true, label: true, color: true, category: true } },
        priority: { select: { id: true, label: true, color: true } },
        assignee: { select: { id: true, fullName: true, email: true } },
        department: { select: { id: true, name: true } },
        timeLogs: {
          orderBy: { loggedAt: 'asc' },
          select: { id: true, minutes: true, note: true, loggedAt: true, createdAt: true, userId: true },
        },
      },
    });

    const planned = await this.plannedHours(tasks);
    return tasks.map((row) => {
      // on a group project only this person's own time is theirs
      const t = row.workMode === GROUP_MODE ? { ...row, timeLogs: row.timeLogs.filter((l) => l.userId === targetUserId) } : row;
      // Total effort budget in minutes (hours/day x working days, or days x a working day)
      const estimateMinutes = estimateTotalMinutes({
        value: t.estimateValue,
        unit: t.estimateUnit,
        startDate: t.startDate,
        dueDate: t.dueDate,
      });
      return {
        id: t.id,
        title: t.title,
        description: t.description,
        assignee_id: t.assigneeId,
        assignee_name: t.assignee?.fullName ?? null,
        assignee_email: t.assignee?.email ?? null,
        department_name: t.department?.name ?? null,
        status: t.status,
        priority: t.priority,
        start_date: t.startDate,
        due_date: t.dueDate,
        effective_due_date: t.dueDate ? this.endWithHolds(t.dueDate, t.heldDays) : null,
        held_days: t.heldDays ?? 0,
        created_at: t.createdAt,
        completed_at: t.completedAt,
        effort_estimate_minutes: estimateMinutes,
        total_logged_minutes: t.timeLogs.reduce((sum, l) => sum + l.minutes, 0) + (planned.get(t.id) ?? 0),
        planned_counted_minutes: planned.get(t.id) ?? 0,
        time_logs: t.timeLogs.map((l) => ({
          id: l.id,
          minutes: l.minutes,
          note: l.note,
          logged_at: l.loggedAt,
          created_at: l.createdAt,
        })),
      };
    });
  }

  /** Shared validation for any manually entered time: sane length, valid date, never in the future. */
  private async assertLoggable(minutes: number, loggedAt?: string, allowFuture = false, whose?: string, exceptLogId?: string) {
    if (minutes > ENTRY_MAX_MINUTES) {
      throw new BadRequestException('One time entry cannot be more than 12 hours.');
    }
    const when = loggedAt ? new Date(loggedAt) : new Date();
    if (Number.isNaN(when.getTime())) throw new BadRequestException('logged_at is not a valid date.');
    // Date-only values arrive as UTC midnight; allow anything up to the end of the org's "today".
    const tz = await getOrgTimezone(this.prisma);
    const endOfToday = zonedDayStart(new Date(Date.now() + 24 * 3600 * 1000), tz).getTime();
    if (!allowFuture && when.getTime() > Math.max(endOfToday, Date.now())) {
      throw new BadRequestException('Time cannot be logged for a future date.');
    }
    // everything one person has on that day, clocked and typed in together
    if (whose) {
      const from = zonedDayStart(when, tz);
      const logs = await this.prisma.timeLog.findMany({ where: { userId: whose, loggedAt: { gte: from, lt: new Date(from.getTime() + 86_400_000) }, task: { deletedAt: null }, ...(exceptLogId ? { id: { not: exceptLogId } } : {}) }, select: { minutes: true } });
      const already = logs.reduce((sum, l) => sum + l.minutes, 0);
      if (already + minutes > DAY_MAX_MINUTES) throw new BadRequestException(`One day cannot have more than 16 hours of time. That day already has ${hoursText(already)}.`);
    }
  }

  async addTimeLog(user: AccessTokenPayload, taskId: string, minutes: number, note?: string, loggedAt?: string, forUserId?: string) {
    const task = await this.get(user, taskId);
    if (task.estimateUnit === 'days') throw new BadRequestException('This task is planned in days, so it has no logged time. It is judged by its dates.');

    // Adding time by hand is a manager's call (Admin / Head of Department / Manager). Employees
    // ask for it with a time request, which the reviewer approves or rejects.
    if (!this.isManagerOrAbove(user, task.departmentId)) {
      throw new ForbiddenException('Only managers can add time directly — send a time request instead.');
    }
    // Time belongs to the person who did the work: the one named, else yourself when you work on this task, else its owner.
    // (until 30 Nov 2026 it was always filed under the manager who typed it, so it never showed on the owner's timesheet)
    const shared = await this.prisma.taskCollaborator.findMany({ where: { taskId, status: 'accepted' }, select: { userId: true } });
    const workers = new Set([task.assigneeId, ...shared.map((c) => c.userId)].filter(Boolean) as string[]);
    // (on a group project nobody is "the" owner of the time: whoever is not on it says whose it is)
    if (!forUserId && !workers.has(user.sub) && isGroupProject(task as { workMode?: string | null })) throw new BadRequestException('Choose whose time this is.');
    const whose = forUserId ?? (workers.has(user.sub) ? user.sub : task.assigneeId ?? user.sub);
    if (forUserId && forUserId !== user.sub && !workers.has(forUserId)) throw new BadRequestException('Time can only be added for the owner of this task or someone who works on it.');
    await this.assertLoggable(minutes, loggedAt, this.isAdminUser(user), whose);
    const when = loggedAt ? new Date(loggedAt) : new Date();

    const totalBefore = await this.sumTimeLogMinutes(taskId);

    const log = await this.prisma.timeLog.create({
      data: { taskId, userId: whose, minutes, note, loggedAt: loggedAt ? when : undefined },
    });
    await this.logActivity(taskId, user.sub, 'time_logged', { minutes, timeLogId: log.id, ...(whose !== user.sub ? { for: whose } : {}) });

    const totalAfter = await this.sumTimeLogMinutes(taskId);
    await this.prisma.task.update({ where: { id: taskId }, data: { totalLoggedMinutes: totalAfter } });

    await this.notifyIfEffortBudgetCrossed(task, totalBefore, totalAfter);
    return log;
  }

  /**
   * Same 30-minute self-edit window + Admin override as submitEstimate() above
   * — the window is measured from createdAt (when the entry
   * was made), not loggedAt (which date the work happened on; can be backdated).
   */
  async deleteTimeLog(user: AccessTokenPayload, taskId: string, logId: string) {
    if (!this.isAdminUser(user)) throw new ForbiddenException('Only an admin can delete a time entry.');
    await this.get(user, taskId);
    const log = await this.prisma.timeLog.findUnique({ where: { id: logId } });
    if (!log || log.taskId !== taskId) throw new NotFoundException('Time log entry not found');
    await this.prisma.timeLog.delete({ where: { id: logId } });
    const total = await this.sumTimeLogMinutes(taskId);
    await this.prisma.task.update({ where: { id: taskId }, data: { totalLoggedMinutes: total } });
    await this.logActivity(taskId, user.sub, 'time_log_deleted', { timeLogId: logId, minutes: log.minutes, note: log.note });
    return { success: true, total_logged_minutes: total };
  }

  async updateTimeLog(
    user: AccessTokenPayload,
    taskId: string,
    logId: string,
    data: { minutes?: number; note?: string; loggedAt?: string },
  ) {
    const task = await this.get(user, taskId);
    const log = await this.prisma.timeLog.findUnique({ where: { id: logId } });
    if (!log || log.taskId !== taskId) throw new NotFoundException('Time log entry not found');
    // Time entries are corrected by managers (Admin / Head of Department / Manager) only; employees
    // send a time request instead of adjusting their own hours.
    if (!this.isManagerOrAbove(user, task.departmentId)) {
      throw new ForbiddenException('Only managers can edit time entries — send a time request instead.');
    }
    if (data.minutes !== undefined || data.loggedAt !== undefined) {
      // (same rule as adding time: only an admin may put time on a future date)
      await this.assertLoggable(data.minutes ?? log.minutes, data.loggedAt ?? log.loggedAt.toISOString(), this.isAdminUser(user), log.userId, log.id);
    }
    const isOriginalLogger = log.userId === user.sub;

    const totalBefore = await this.sumTimeLogMinutes(taskId);
    const updated = await this.prisma.timeLog.update({
      where: { id: logId },
      data: {
        minutes: data.minutes,
        note: data.note,
        loggedAt: data.loggedAt ? new Date(data.loggedAt) : undefined,
      },
    });
    await this.logActivity(taskId, user.sub, 'time_log_updated', {
      timeLogId: logId,
      previousMinutes: log.minutes,
      minutes: updated.minutes,
      isOverride: !isOriginalLogger,
    });

    const totalAfter = await this.sumTimeLogMinutes(taskId);
    await this.prisma.task.update({ where: { id: taskId }, data: { totalLoggedMinutes: totalAfter } });

    await this.notifyIfEffortBudgetCrossed(task, totalBefore, totalAfter);
    return updated;
  }

  // --- Time requests (employee asks, reviewer approves) ---

  private timeRequestInclude = {
    requester: { select: { id: true, fullName: true } },
    reviewer: { select: { id: true, fullName: true } },
  } as const;

  /** Who should be told about a request on this task: assigner, the assignee's manager, the department head. */
  private async reviewerIdsFor(task: { createdById: string; assigneeId?: string | null; departmentId: string }, exceptUserId: string) {
    const ids = new Set<string>([task.createdById]);
    if (task.assigneeId) {
      const assignee = await this.prisma.user.findUnique({ where: { id: task.assigneeId }, select: { managerId: true } });
      if (assignee?.managerId) ids.add(assignee.managerId);
    }
    const dept = await this.prisma.department.findUnique({ where: { id: task.departmentId }, select: { headUserId: true } });
    if (dept?.headUserId) ids.add(dept.headUserId);
    ids.delete(exceptUserId);
    return [...ids];
  }

  /** Since when something on this task has been waiting for a reviewer (the oldest thing that is still waiting). */
  async waitingSince(task: { id: string; statusId: string; status: { isReviewStatus?: boolean | null; key?: string | null; label?: string | null } }): Promise<Date | null> {
    const dates: Date[] = [];
    if (this.isReviewStatus(task.status)) {
      const e = await this.prisma.activityLogEntry.findFirst({ where: { taskId: task.id, action: 'status_changed', metadata: { path: ['to'], equals: task.statusId } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
      if (e) dates.push(e.createdAt);
    }
    const a = await this.prisma.approvalStep.findFirst({ where: { taskId: task.id, status: 'pending' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    if (a) dates.push(a.createdAt);
    const r = await this.prisma.taskActionRequest.findFirst({ where: { taskId: task.id, status: 'pending' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    if (r) dates.push(r.createdAt);
    const m = await this.prisma.taskTimeRequest.findFirst({ where: { taskId: task.id, status: 'pending' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    if (m) dates.push(m.createdAt);
    return dates.length ? new Date(Math.min(...dates.map((d) => d.getTime()))) : null;
  }

  /** The people a request on this task goes to (assigner, manager, department head), without the person asking. */
  reviewersOf(task: { createdById: string; assigneeId?: string | null; departmentId: string }, exceptUserId: string) {
    return this.reviewerIdsFor(task, exceptUserId);
  }

  // ── Marks approval ───────────────────────────────────────────────────────────────

  /** Is there real work behind this task: it was In Progress at some point, or time was logged on it? */
  private async hasWorkEvidence(taskId: string): Promise<boolean> {
    if ((await this.prisma.timeLog.count({ where: { taskId, minutes: { gt: 0 } } })) > 0) return true;
    const active = await this.prisma.workflowStatus.findMany({ where: { category: 'in_progress', requiresHoldReason: false, isReviewStatus: false }, select: { id: true } });
    if (active.length === 0) return false;
    const moves = await this.prisma.activityLogEntry.count({
      where: { taskId, action: 'status_changed', OR: active.map((s) => ({ metadata: { path: ['to'], equals: s.id } })) },
    });
    return moves > 0;
  }

  /** Work logged and finished entirely outside working hours: it needs no manager to allocate its marks. A task with subtasks never counts. */
  private async isShortOffPieceNow(task: { id: string; createdAt: Date }): Promise<boolean> {
    if (!isShortOffPiece(task.createdAt, new Date(), getOrgHolidays())) return false;
    return (await this.prisma.task.count({ where: { parentTaskId: task.id, deletedAt: null } })) === 0;
  }

  /**
   * A task of at least 3 planned days that was finished having used less than 40% of its plan (the hours clocked on an hours-per-day task, the hours it
   * was In Progress on a day-based one). A task that pays for its plan however little work it took could be made worth more just by planning it bigger.
   */
  async isFarUnderPlan(taskId: string): Promise<boolean> {
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, include: { status: true, timeLogs: { select: { minutes: true } } } });
    if (!t || t.parentTaskId || t.isGroup || !t.estimateValue) return false;
    const planned = estimateTotalMinutes({ value: t.estimateValue, unit: t.estimateUnit, startDate: t.startDate, dueDate: t.dueDate });
    if (!planned || planned < UNDER_PLAN_MIN_DAYS * WORKDAY_MINUTES) return false;
    const used = t.estimateUnit === 'hours' ? t.timeLogs.reduce((sum, l) => sum + l.minutes, 0) : (await this.workedMinutesOf(t as never).catch(() => null)) ?? 0;
    return used < planned * UNDER_PLAN_SHARE;
  }

  /** Marks wait for a manager. The owner sees a note on the scorecard and the managers are told in the app. */
  private async holdMarks(task: { id: string; title: string; assigneeId: string | null; createdById: string; departmentId: string }, reason: 'no_work' | 'past_dates' | 'under_plan', actorId: string) {
    await this.prisma.task.update({ where: { id: task.id }, data: { marksStatus: 'pending', marksPendingReason: reason, marksRequestedAt: new Date() } });
    await this.logActivity(task.id, actorId, 'marks_requested', { reason });
    const owner = task.assigneeId ? await this.prisma.user.findUnique({ where: { id: task.assigneeId }, select: { fullName: true } }) : null;
    for (const id of await this.reviewerIdsFor(task, task.assigneeId ?? actorId)) {
      await this.notifications.notify(id, 'task_marks_requested', { taskId: task.id, taskTitle: task.title, assigneeName: owner?.fullName, reason });
    }
  }

  /** Finished or past-dated work waiting for marks, for the managers who can decide (Settings inbox). */
  async listPendingMarks(user: AccessTokenPayload) {
    const taskWhere: Prisma.TaskWhereInput = { deletedAt: null, marksStatus: 'pending' };
    const managedForMarks = this.managedDepartmentIds(user);
    if (managedForMarks === null) {
      // every department
    } else if (managedForMarks.length) {
      taskWhere.OR = [{ departmentId: { in: managedForMarks } }, { createdById: user.sub, assigneeId: { not: user.sub } }];
    } else {
      taskWhere.createdById = user.sub;
      taskWhere.assigneeId = { not: user.sub };
    }
    const rows = await this.prisma.task.findMany({
      where: taskWhere,
      orderBy: { marksRequestedAt: 'asc' },
      take: 200,
      select: {
        id: true, title: true, startDate: true, dueDate: true, completedAt: true, createdById: true, assigneeId: true, departmentId: true,
        marksPendingReason: true, marksRequestedAt: true, marksStatus: true, marksDecisionNote: true, estimateValue: true, estimateUnit: true,
        assignee: { select: { id: true, fullName: true } },
        status: { select: { label: true, category: true } },
        parentTask: { select: { title: true, isGroup: true } },
      },
    });
    const out = [];
    for (const r of rows) if (await this.canReviewTask(user, r)) out.push(r);
    return out;
  }

  /**
   * A manager decides whether a task that was finished without work, or entered for past dates, earns marks. The marks are never
   * typed in: approving lets the normal calculation (the scorecard rules) decide, refusing gives no marks.
   */
  async decideMarks(user: AccessTokenPayload, taskId: string, dto: { decision: 'approved' | 'rejected'; note?: string }) {
    const task = await this.prisma.task.findFirst({ where: { id: taskId, deletedAt: null }, include: { status: { select: { category: true } } } });
    if (!task) throw new NotFoundException('Task not found');
    assertDepartmentScope(user, task.departmentId, task.assigneeId);
    await assertMayOpen(this.prisma, user, task);
    if (!(await this.canReviewTask(user, task))) throw new ForbiddenException('Only the person who assigned this task, or a manager, head or admin, can decide its marks.');
    // A cancelled task keeps the marks for the days worked; a manager may instead decide that it earns none.
    const cancelledNoMarks = task.status.category === 'cancelled' && !task.marksStatus && dto.decision === 'rejected';
    // A refusal is not final for an admin: they can still give the marks (for example after a click by mistake). Given marks are final.
    const canChange = this.isAdminUser(user) && task.marksStatus === 'rejected' && dto.decision === 'approved';
    if (task.marksStatus !== 'pending' && !canChange && !cancelledNoMarks) throw new BadRequestException('The marks for this task are not waiting for a decision.');
    const note = dto.note?.trim() || null;
    if (dto.decision === 'rejected' && !note) throw new BadRequestException('Add a short reason so the person knows why no marks were given.');
    await this.prisma.task.update({
      where: { id: taskId },
      data: { marksStatus: dto.decision, marksAwarded: null, marksCreditDate: null, marksDecidedById: user.sub, marksDecidedAt: new Date(), marksDecisionNote: note },
    });
    await this.logActivity(taskId, user.sub, 'marks_decided', { decision: dto.decision, note });
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    await this.notifications.tellManagerOfHeadDecision({ requesterId: task.assigneeId, deciderId: user.sub, what: `${task.title} (marks)`, decision: dto.decision, taskId });
    for (const to of await this.doersToTell(task, user.sub)) {
      await this.notifications.notifyOne(to, 'task_marks_decided', { taskId, taskTitle: task.title, decision: dto.decision, marks: null, byName: me?.fullName, comment: note });
    }
    return { id: taskId, marks_status: dto.decision };
  }

  /** What is waiting on a reviewer for this task, in plain words ("" when nothing is). */
  private async whatIsWaiting(task: { id: string; status: { isReviewStatus?: boolean | null; key?: string | null; label?: string | null } }): Promise<string[]> {
    const out: string[] = [];
    if (this.isReviewStatus(task.status)) out.push('it was submitted for review');
    if ((await this.prisma.approvalStep.count({ where: { taskId: task.id, status: 'pending' } })) > 0) out.push('an approval was asked for');
    if ((await this.prisma.taskActionRequest.count({ where: { taskId: task.id, status: 'pending' } })) > 0) out.push('a request (archive / delete / convert) is pending');
    if ((await this.prisma.taskTimeRequest.count({ where: { taskId: task.id, status: 'pending' } })) > 0) out.push('a time request is pending');
    return out;
  }

  /**
   * "Remind them": tells the reviewers (the manager, the department head, whoever assigned the work, and the approvers) that
   * something on this task is waiting for an answer. Sent in the app and as a desktop alert only, never by email, and at most
   * once every 30 minutes per task so it cannot be used to spam.
   */
  async nudgeReviewers(user: AccessTokenPayload, taskId: string, note?: string) {
    const task = await this.get(user, taskId);
    const isParty = (await isDoer(this.prisma, task, user.sub)) || task.createdById === user.sub || this.isAdminUser(user);
    if (!isParty) throw new ForbiddenException('Only the person doing this task, who assigned it, or an Admin can send a reminder.');
    const waiting = await this.whatIsWaiting(task as any);
    if (waiting.length === 0) throw new BadRequestException('Nothing on this task is waiting for an answer.');

    const since = new Date(Date.now() - REMIND_GAP_MS);
    const recent = await this.prisma.activityLogEntry.findFirst({ where: { taskId, action: 'reviewer_reminded', createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    if (recent) throw new BadRequestException(`They were reminded ${hoursAgoText(recent.createdAt)}. You can remind them again ${inText(new Date(recent.createdAt.getTime() + REMIND_GAP_MS))}.`);
    const waitingSince = await this.waitingSince(task as any);
    if (waitingSince && Date.now() - waitingSince.getTime() < REMIND_GAP_MS) {
      throw new BadRequestException(`You can remind them once it has been waiting a day, ${inText(new Date(waitingSince.getTime() + REMIND_GAP_MS))}.`);
    }

    const recipients = new Set<string>(await this.reviewerIdsFor(task, user.sub));
    if (waiting.some((w) => w.startsWith('an approval'))) {
      const candidates = await this.prisma.userRole.findMany({
        where: { role: { permissions: { some: { permission: { key: 'approval.approve' } } } }, user: { isActive: true } },
        include: { role: true },
      });
      candidates
        .filter((ur) => ur.role.departmentId === null || ur.role.departmentId === task.departmentId || ur.departmentOverride === task.departmentId)
        .forEach((ur) => recipients.add(ur.userId));
      recipients.delete(user.sub);
    }
    if (recipients.size === 0) throw new BadRequestException('There is nobody to remind: this task has no manager, department head or approver.');

    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    const cleanNote = note?.trim().slice(0, 300) || undefined;
    for (const id of recipients) {
      await this.notifications.notify(id, 'review_nudge', { taskId, taskTitle: task.title, requesterName: me?.fullName ?? user.email, waitingFor: waiting.join(' and '), note: cleanNote }, ['in_app']);
    }
    await this.logActivity(taskId, user.sub, 'reviewer_reminded', { waiting, notified: recipients.size });
    return { reminded: recipients.size, waiting };
  }

  /** A person asks a manager or Admin to change a subtask (its owner or dates). In-app and desktop only; the change itself is made by the manager. */
  /**
   * A manager is told when someone on their team records work for dates that already started. Nothing needs approving (since 27 Nov 2026):
   * the work is counted on its own dates. A manager can still mark a "recorded" entry overdue if they do not think it is valid (see markOverdue).
   */
  private async tellManagerOfPastEntry(
    user: AccessTokenPayload,
    task: { id: string; title: string; assigneeId: string | null; startDate: Date | null; dueDate: Date | null; createdById: string; parentTaskId?: string | null },
    kind: 'recorded' | 'running',
    isSubtask: boolean,
  ) {
    // a manager or admin entering it for someone else already knows about it
    if (!task.assigneeId || task.createdById !== task.assigneeId || user.sub !== task.assigneeId) return;
    if (this.isAdminUser(user)) return;
    const assignee = await this.prisma.user.findUnique({ where: { id: task.assigneeId }, select: { fullName: true, managerId: true, primaryDepartment: { select: { headUserId: true } } } });
    const reviewer = assignee?.managerId ?? assignee?.primaryDepartment?.headUserId ?? null;
    if (!reviewer || reviewer === task.assigneeId) return;
    const parentTitle = isSubtask && task.parentTaskId ? (await this.prisma.task.findUnique({ where: { id: task.parentTaskId }, select: { title: true } }))?.title : undefined;
    await this.notifications.notify(reviewer, 'past_entry_created', {
      taskId: task.id,
      taskTitle: task.title,
      parentTitle,
      assigneeName: assignee?.fullName,
      itemKind: isSubtask ? 'subtask' : 'task',
      entryKind: kind,
      startDate: task.startDate?.toISOString().slice(0, 10),
      dueDate: task.dueDate?.toISOString().slice(0, 10),
    });
  }

  /**
   * A manager (or above) can mark a past entry overdue when they think the entry is not valid. It then counts as overdue like any other
   * late work, so the small overdue deduction applies. Nobody marks their own work overdue.
   */
  async markOverdue(user: AccessTokenPayload, taskId: string, note?: string) {
    const task = await this.get(user, taskId);
    if (!can(user, 'task.mark_overdue', task.departmentId)) throw new ForbiddenException('Only a manager or an admin can mark a task overdue.');
    if (!this.isAdminUser(user) && (await isDoer(this.prisma, task, user.sub))) throw new ForbiddenException('You cannot mark your own work overdue.');
    if (!task.overdueWaived) throw new BadRequestException('This task is not a past entry that was excused from overdue.');
    await this.prisma.task.update({ where: { id: taskId }, data: { overdueWaived: false, overdueMarkedById: user.sub, overdueMarkedAt: new Date() } });
    await this.logActivity(taskId, user.sub, 'marked_overdue', { note: note?.trim() || null });
    for (const to of await this.doersToTell(task, user.sub)) {
      await this.notifications.notifyOne(to, 'task_overdue', { taskId, taskTitle: task.title, comment: note?.trim() || 'A manager marked this past entry overdue.' });
    }
    return this.get(user, taskId);
  }

  /**
   * Asks a manager to change a subtask's (or a past-dated task's) dates or owner. The request is saved, so the manager can approve it
   * (the change is then made) or decline it, and the person can be reminded about it. A subtask can never end after its main task.
   */
  async requestSubtaskChange(user: AccessTokenPayload, taskId: string, dto: { note?: string; start_date?: string; due_date?: string; assignee_id?: string; proposed_unit?: 'days' | 'hours'; proposed_hours?: number }) {
    const task = await this.get(user, taskId);
    // anyone on the task can ask: its owner, everyone on a group project, every collaborator (also one whose turn has not come, or has passed), whoever assigned it
    const onIt = (await isDoer(this.prisma, task, user.sub)) || (await this.prisma.taskCollaborator.count({ where: { taskId, userId: user.sub, status: { in: ['accepted', 'left'] } } })) > 0;
    if (!(onIt || task.createdById === user.sub || this.isAdminUser(user))) {
      throw new ForbiddenException('Only a person on this task, or who assigned it, can ask for a change.');
    }
    const note = (dto?.note ?? '').trim().slice(0, 500);
    const dayOf = (v?: string) => {
      if (!v) return null;
      if (!/^\d{4}-\d{2}-\d{2}/.test(v)) throw new BadRequestException('Dates must look like 2026-11-06.');
      return new Date(`${v.slice(0, 10)}T00:00:00Z`);
    };
    const start = dayOf(dto?.start_date);
    const due = dayOf(dto?.due_date);
    const unit = dto?.proposed_unit === 'days' || dto?.proposed_unit === 'hours' ? dto.proposed_unit : null;
    if (unit === 'hours' && !(Number(dto?.proposed_hours) >= 0.25 && Number(dto?.proposed_hours) <= MAX_PLANNED_HOURS_PER_DAY)) throw new BadRequestException('Hours per day must be between 0.25 and 8: a working day has 8 hours.');
    if (unit && unit === task.estimateUnit && (unit === 'days' || Number(dto?.proposed_hours) === task.estimateValue)) throw new BadRequestException('The task is already measured that way.');
    if (!note && !start && !due && !dto?.assignee_id && !unit) throw new BadRequestException('Say what should change, for example the new end date, the type of the task, or who should own it.');
    const effStart = start ?? task.startDate;
    const effDue = due ?? task.dueDate;
    if (effStart && effDue && effDue < effStart) throw new BadRequestException('The end date cannot be before the start date.');
    if (task.parentTaskId && (start || due)) {
      const parent = await this.prisma.task.findUnique({ where: { id: task.parentTaskId }, select: { startDate: true, dueDate: true, heldDays: true, isGroup: true } });
      if (parent && !parent.isGroup) {
        if (start && parent.startDate && start < parent.startDate) throw new BadRequestException(`A subtask cannot start before its main task (${dmy(parent.startDate)}).`);
        if (due && parent.dueDate && due > this.endWithHolds(parent.dueDate, parent.heldDays)) throw new BadRequestException(`A subtask cannot end after its main task (${dmy(this.endWithHolds(parent.dueDate, parent.heldDays))}). Choose an earlier date.`);
      }
    }
    if (dto?.assignee_id) await this.assertAssignable(dto.assignee_id);
    const open = await this.prisma.subtaskChangeRequest.count({ where: { taskId, requesterId: user.sub, status: 'pending' } });
    if (open > 0) throw new BadRequestException('You already have a change request waiting for this task. You can remind your manager about it.');

    const recipients = new Set<string>(await this.reviewerIdsFor(task, user.sub));
    const admins = await this.prisma.userRole.findMany({
      where: { role: { permissions: { some: { permission: { key: 'role.manage' } } } }, user: { isActive: true } },
      select: { userId: true },
    });
    admins.forEach((a) => recipients.add(a.userId));
    recipients.delete(user.sub);
    if (recipients.size === 0) throw new BadRequestException('There is nobody to send this to.');

    const request = await this.prisma.subtaskChangeRequest.create({
      data: { taskId, requesterId: user.sub, note: note || 'Please change the task as shown.', proposedStartDate: start, proposedDueDate: due, proposedAssigneeId: dto?.assignee_id ?? null, proposedUnit: unit, proposedHours: unit === 'hours' ? Number(dto?.proposed_hours) : null },
    });
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    const proposedOwner = dto?.assignee_id ? (await this.prisma.user.findUnique({ where: { id: dto.assignee_id }, select: { fullName: true } }))?.fullName : undefined;
    const proposed = [start ? `start ${dmy(start)}` : '', due ? `end ${dmy(due)}` : '', unit ? (unit === 'hours' ? `measured in ${dto?.proposed_hours} hours a day` : 'measured in days') : '', proposedOwner ? `owner ${proposedOwner}` : ''].filter(Boolean).join(', ');
    for (const id of recipients) {
      await this.notifications.notify(id, 'subtask_change_request', { taskId, taskTitle: task.title, requesterName: me?.fullName ?? user.email, note: [proposed ? `Asks for: ${proposed}.` : '', note].filter(Boolean).join(' '), requestId: request.id }, ['in_app']);
    }
    await this.logActivity(taskId, user.sub, 'change_requested', { note, requestId: request.id, proposed, notified: recipients.size });
    return { sent: recipients.size, id: request.id };
  }

  // ── The end date a task is judged against ────────────────────────────────────

  /** Is this person a manager (or higher) for this department, so that work they give to somebody else counts its priority? */
  canGiveWork(user: AccessTokenPayload, departmentId: string): boolean {
    return this.isManagerOrAbove(user, departmentId);
  }

  priorityKeyLabel(id: string) {
    return this.prisma.priorityDefinition.findUnique({ where: { id }, select: { key: true, label: true } });
  }

  /** The fields the marks tracker needs for one task. */
  trackerRow(id: string) {
    return this.prisma.task.findUnique({
      where: { id },
      select: {
        id: true, departmentId: true, assigneeId: true, createdById: true, createdAt: true, startDate: true, dueDate: true, completedAt: true, estimateUnit: true, estimateValue: true,
        assignedByHigher: true, marksStatus: true, workMode: true,
        parentTask: { select: { isGroup: true } },
        heldDays: true,
        heldHalves: true,
        heldMinutes: true,
        priority: { select: { key: true, label: true } },
        assignee: { select: { fullName: true } },
        collaborators: { where: { status: 'accepted' }, select: { userId: true, user: { select: { fullName: true } } } },
      },
    });
  }

  private lastHeldRecount = 0;

  /**
   * Keeps held work honest day by day (runs every minute from the job tick):
   *  1. a task or subtask that is On Hold has its end date moved a day later for every working day it stays on hold (recounted at most every 30 minutes);
   *  2. when a subtask's end date, moved by its holds, goes past its main task's end date, the main task is put On Hold ("Needs a new end date")
   *     and its end date does NOT move: somebody has to move it. As soon as it is moved far enough the main task goes back to In Progress.
   */
  /**
   * Marks that wait for a manager stay at nothing until somebody decides, but they cannot wait for ever: in the last 3 working days of the month,
   * and on the first 5 days of the next, everyone who can decide is told every day how many are waiting (and how many are left over from last
   * month), and on those first days the admins are told as well. Once a day, from 9:30 in the morning.
   */
  async marksMonthEndNudge(): Promise<string | { notified: number; waiting: number; left_over: number }> {
    const KEY = 'marks.month_end.last';
    const todayKey = new Date(await orgTodayUtcMidnight(this.prisma)).toISOString().slice(0, 10);
    const last = await getState<{ day?: string }>(this.prisma, KEY, {});
    if (last.day === todayKey) return 'already told today';
    const tz = await getOrgTimezone(this.prisma);
    if (!isPastWorkStart(new Date(), tz)) return 'not yet';
    const [y, m, d] = todayKey.split('-').map(Number);
    const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const workingLeft = countWorkingDays(todayKey, monthEnd, getOrgHolidays());
    const endOfMonth = workingLeft <= 3;
    const leftOver = d <= 5;
    if (!endOfMonth && !leftOver) return 'outside the month-end days';
    const monthStart = new Date(Date.UTC(y, m - 1, 1));
    const pending = await this.prisma.task.findMany({ where: { deletedAt: null, marksStatus: 'pending' }, select: { id: true, createdById: true, assigneeId: true, departmentId: true, marksRequestedAt: true } });
    await setState(this.prisma, KEY, { day: todayKey });
    if (pending.length === 0) return 'nothing waiting';
    const per = new Map<string, { total: number; old: number }>();
    let old = 0;
    for (const t of pending) {
      const isOld = !!t.marksRequestedAt && t.marksRequestedAt < monthStart;
      if (isOld) old++;
      for (const id of await this.reviewerIdsFor(t, t.assigneeId ?? '')) {
        const e = per.get(id) ?? { total: 0, old: 0 };
        e.total++;
        if (isOld) e.old++;
        per.set(id, e);
      }
    }
    // the first days of the month: the admins hear about what was left from last month
    if (leftOver && old > 0) {
      const admins = await this.prisma.user.findMany({ where: { isActive: true, roles: { some: { role: { name: 'Admin' } } } }, select: { id: true } });
      for (const a of admins) if (!per.has(a.id)) per.set(a.id, { total: pending.length, old });
    }
    for (const [id, v] of per) {
      await this.notifications.notify(id, 'marks_month_end', { count: v.total, old: v.old, leftOver: leftOver, link: '/settings#requests' }, ['in_app', 'email']);
    }
    return { notified: per.size, waiting: pending.length, left_over: old };
  }

  /**
   * One-time catch-up after the hold rule changed (an end date moves a day only for a day the task was still waiting at 6:30 PM after 3 hours or more) and after weekend or holiday
   * overtime on day-based tasks became a whole day. Every task that has held days is counted again with the new rule, a hundred at a time on
   * each scheduler run, and the hours shown on existing overtime claims are brought in line. It remembers how far it got, and when it is done it
   * never runs again; counting again is exact and safe to repeat.
   */
  async migrateHoldRule(): Promise<string | { recounted: number; done: boolean; overtime_claims_updated?: number; kept_end_date?: number }> {
    const KEY = 'migration.hold_rule_v3';
    const state = await getState<{ done?: boolean; after?: string; recounted?: number; overtime?: number; kept?: number }>(this.prisma, KEY, {});
    if (state.done) return 'done';
    const batch = await this.prisma.task.findMany({
      where: { deletedAt: null, dueDate: { not: null }, OR: [{ heldDays: { gt: 0 } }, { heldMinutes: { gt: 0 } }], ...(state.after ? { id: { gt: state.after } } : {}) },
      orderBy: { id: 'asc' },
      take: 100,
      select: { id: true },
    });
    let kept = 0;
    for (const t of batch) {
      const before = await this.prisma.task.findUnique({ where: { id: t.id }, select: { dueDate: true, heldDays: true, heldMinutes: true, heldHalves: true } });
      await this.recomputeHeldDays(t.id, { rewriteNotes: true }).catch(() => undefined);
      const after = await this.prisma.task.findUnique({ where: { id: t.id }, select: { dueDate: true, heldDays: true } });
      if (!before?.dueDate || !after || after.heldDays >= before.heldDays) continue;
      // a part of this task was planned inside the longer end it used to have: counting the days again would leave it ending before that part and
      // put the whole task On Hold. Those tasks keep the end date people already planned around (any later status change counts them afresh).
      const open = await this.prisma.task.findMany({ where: { parentTaskId: t.id, deletedAt: null, dueDate: { not: null }, status: { category: { in: ['todo', 'in_progress'] } } }, select: { dueDate: true, heldDays: true } });
      const newEnd = this.endWithHolds(after.dueDate ?? before.dueDate, after.heldDays).getTime();
      if (open.some((x) => this.endWithHolds(x.dueDate!, x.heldDays).getTime() > newEnd)) {
        await this.prisma.task.update({ where: { id: t.id }, data: { heldDays: before.heldDays, heldMinutes: before.heldMinutes, heldHalves: before.heldHalves } });
        kept++;
      }
    }
    const recounted = (state.recounted ?? 0) + batch.length;
    const keptTotal = (state.kept ?? 0) + kept;
    if (batch.length < 100) {
      const overtime = await this.alignOvertimeClaims();
      await setState(this.prisma, KEY, { done: true, recounted, overtime, kept: keptTotal });
      new Logger(TasksService.name).log(`Hold rule catch-up finished: ${recounted} tasks counted again (${keptTotal} kept their end date because a part was planned inside it), ${overtime} overtime claims brought in line.`);
      return { recounted, done: true, overtime_claims_updated: overtime, kept_end_date: keptTotal };
    }
    await setState(this.prisma, KEY, { after: batch[batch.length - 1].id, recounted, kept: keptTotal });
    return { recounted, done: false };
  }

  /** A claim for weekend or holiday days on a day-based task counts every day as 8 hours: the hours stored on existing claims say so too. */
  private async alignOvertimeClaims(): Promise<number> {
    const claims = await this.prisma.overtimeRequest.findMany({ where: { status: { in: ['pending', 'approved'] }, task: { estimateUnit: 'days', deletedAt: null } }, select: { id: true, day: true, endDay: true, minutes: true } });
    const holidays = getOrgHolidays();
    const off = (k: string) => new Date(`${k}T00:00:00Z`).getUTCDay() % 6 === 0 || holidays.has(k);
    let changed = 0;
    for (const c of claims) {
      const days = claimDays(c.day, c.endDay);
      if (!days.every(off)) continue;
      const whole = days.length * 8 * 60;
      if (c.minutes === whole) continue;
      await this.prisma.overtimeRequest.update({ where: { id: c.id }, data: { minutes: whole } });
      changed++;
    }
    return changed;
  }

  /**
   * Collaborators: the person before finished after their part's end date and the days planned for the next person are gone. The task goes On Hold
   * ("Needs more days", it earns nothing and nobody is marked late for the wait) and the next person and the managers are told. It carries on by itself
   * as soon as a manager gives the part new dates (see resumeWhenDaysGiven). Returns false when the task was already on hold or finished.
   */
  async holdForNoDays(taskId: string, nextUserId: string, info: { fromName?: string; nextName?: string } = {}): Promise<boolean> {
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, select: { id: true, title: true, workflowId: true, departmentId: true, createdById: true, assigneeId: true, status: { select: { category: true, requiresHoldReason: true } } } });
    if (!t || t.status.category === 'done' || t.status.category === 'cancelled' || t.status.requiresHoldReason) return false;
    const holdStatus = await this.prisma.workflowStatus.findFirst({ where: { workflowId: t.workflowId, requiresHoldReason: true }, orderBy: { displayOrder: 'asc' }, select: { id: true } });
    if (!holdStatus) return false;
    const reason = (await this.prisma.onHoldReason.findFirst({ where: { label: NEEDS_DAYS_REASON } })) ?? (await this.prisma.onHoldReason.create({ data: { label: NEEDS_DAYS_REASON } }));
    await this.applyStatusChange(taskId, holdStatus.id, nextUserId, reason.id, 'No days left for this part: a manager has to give more days', { quiet: true });
    const payload = { taskId, taskTitle: t.title, fromName: info.fromName, nextName: info.nextName };
    await this.notifications.notify(nextUserId, 'part_on_hold', { ...payload, toNext: true }, ['in_app']).catch(() => undefined);
    for (const id of await this.reviewerIdsFor(t, nextUserId)) {
      if (id !== nextUserId) await this.notifications.notify(id, 'part_on_hold', payload, ['in_app']).catch(() => undefined);
    }
    return true;
  }

  /** A task held for "Needs more days" goes back to In Progress once the part whose turn it is has days again (its end date is today or later). */
  async resumeWhenDaysGiven(taskId: string, actorId: string): Promise<boolean> {
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, select: { id: true, workflowId: true, assigneeId: true, dueDate: true, heldDays: true, onHoldReason: { select: { label: true } }, status: { select: { requiresHoldReason: true } } } });
    if (!t || !t.status.requiresHoldReason || t.onHoldReason?.label !== NEEDS_DAYS_REASON) return false;
    const todayMs = await orgTodayUtcMidnight(this.prisma);
    const part = await this.prisma.taskCollaborator.findFirst({ where: { taskId, part: 'active', status: 'accepted' }, select: { plannedEnd: true } });
    const end = part?.plannedEnd ?? (t.dueDate ? this.endWithHolds(t.dueDate, t.heldDays) : null);
    if (!end || end.getTime() < todayMs) return false;
    const working = await this.prisma.workflowStatus.findFirst({ where: { workflowId: t.workflowId, category: 'in_progress', requiresHoldReason: false, isReviewStatus: false }, orderBy: { displayOrder: 'asc' }, select: { id: true } });
    if (!working) return false;
    await this.applyStatusChange(taskId, working.id, t.assigneeId ?? actorId, undefined, 'More days given', { quiet: true });
    return true;
  }

  /**
   * Set by the collaborators service: when the end date of a task shared in turns is moved (by an approved request), the part whose turn it is
   * gets those days, and the parts after it move along. Without this the next change of the parts would put the old end date back.
   */
  relayEndMoved?: (taskId: string, oldEnd: Date | null, newEnd: Date) => Promise<void>;

  async holdSweep(): Promise<{ recounted: number; parents_held: number; parents_resumed: number }> {
    const out = { recounted: 0, parents_held: 0, parents_resumed: 0 };
    if (Date.now() - this.lastHeldRecount > 30 * 60_000) {
      this.lastHeldRecount = Date.now();
      const held = await this.prisma.task.findMany({ where: { deletedAt: null, dueDate: { not: null }, OR: [{ onHoldSince: { not: null } }, { status: { isReviewStatus: true } }] }, select: { id: true }, take: 3000 });
      for (const h of held) { await this.recomputeHeldDays(h.id).catch(() => undefined); out.recounted++; }
    }
    const subs = await this.prisma.task.findMany({
      where: { deletedAt: null, parentTaskId: { not: null }, dueDate: { not: null }, status: { category: { in: ['todo', 'in_progress'] } }, parentTask: { is: { isGroup: false, deletedAt: null, dueDate: { not: null }, status: { category: { in: ['todo', 'in_progress'] } } } } },
      select: { dueDate: true, heldDays: true, parentTask: { select: { id: true, title: true, dueDate: true, heldDays: true, assigneeId: true, workflowId: true, onHoldSince: true, onHoldReason: { select: { label: true } }, status: { select: { requiresHoldReason: true, isReviewStatus: true, category: true } } } } },
      take: 6000,
    });
    const lastEnd = new Map<string, { parent: NonNullable<(typeof subs)[number]['parentTask']>; end: number }>();
    for (const x of subs) {
      if (!x.parentTask || !x.dueDate) continue;
      const end = this.endWithHolds(x.dueDate, x.heldDays).getTime();
      const cur = lastEnd.get(x.parentTask.id);
      if (!cur || end > cur.end) lastEnd.set(x.parentTask.id, { parent: x.parentTask, end });
    }
    for (const { parent, end } of lastEnd.values()) {
      if (!parent.dueDate || !parent.assigneeId) continue;
      const parentEnd = this.endWithHolds(parent.dueDate, parent.heldDays).getTime();
      const alreadyHeldForThis = parent.status.requiresHoldReason && parent.onHoldReason?.label === NEEDS_END_DATE_REASON;
      if (end > parentEnd && !parent.status.requiresHoldReason && !parent.status.isReviewStatus && parent.status.category === 'in_progress') {
        const reason = (await this.prisma.onHoldReason.findFirst({ where: { label: NEEDS_END_DATE_REASON } })) ?? (await this.prisma.onHoldReason.create({ data: { label: NEEDS_END_DATE_REASON } }));
        const holdStatus = await this.prisma.workflowStatus.findFirst({ where: { workflowId: parent.workflowId, requiresHoldReason: true }, orderBy: { displayOrder: 'asc' }, select: { id: true } });
        if (!holdStatus) continue;
        await this.applyStatusChange(parent.id, holdStatus.id, parent.assigneeId, reason.id, 'A subtask now ends after this task: move the end date of this task to carry on', { quiet: true }).catch(() => undefined);
        await this.notifications.notify(parent.assigneeId, 'task_on_hold', { taskId: parent.id, taskTitle: parent.title, reason: 'a subtask now ends after it: move its end date to carry on' }, ['in_app']).catch(() => undefined);
        out.parents_held++;
      } else if (alreadyHeldForThis && end <= parentEnd) {
        const working = await this.prisma.workflowStatus.findFirst({ where: { workflowId: parent.workflowId, category: 'in_progress', requiresHoldReason: false, isReviewStatus: false }, orderBy: { displayOrder: 'asc' }, select: { id: true } });
        if (working) { await this.applyStatusChange(parent.id, working.id, parent.assigneeId, undefined, 'End date moved', { quiet: true }).catch(() => undefined); out.parents_resumed++; }
      }
    }
    // a main task held for this reason whose subtasks have all finished or gone has nothing left to wait for
    const waiting = await this.prisma.task.findMany({ where: { deletedAt: null, onHoldSince: { not: null }, onHoldReason: { label: NEEDS_END_DATE_REASON }, assigneeId: { not: null } }, select: { id: true, assigneeId: true, workflowId: true } });
    for (const w of waiting) {
      if (lastEnd.has(w.id)) continue;
      const working = await this.prisma.workflowStatus.findFirst({ where: { workflowId: w.workflowId, category: 'in_progress', requiresHoldReason: false, isReviewStatus: false }, orderBy: { displayOrder: 'asc' }, select: { id: true } });
      if (working) { await this.applyStatusChange(w.id, working.id, w.assigneeId!, undefined, 'End date moved', { quiet: true }).catch(() => undefined); out.parents_resumed++; }
    }
    // tasks held because no days were left: they carry on once a manager has given the part new dates
    const noDays = await this.prisma.task.findMany({ where: { deletedAt: null, onHoldSince: { not: null }, onHoldReason: { label: NEEDS_DAYS_REASON } }, select: { id: true, assigneeId: true }, take: 500 });
    for (const w of noDays) if (await this.resumeWhenDaysGiven(w.id, w.assigneeId ?? '').catch(() => false)) out.parents_resumed++;
    return out;
  }

  /**
   * May this person move this task's end date later by themselves, and between which days? The same rules update() applies: a manager
   * may choose any later day; the person doing a main task may do it once, on its end date or the two working days before it, by one to
   * three working days.
   */
  async endDateChoice(user: AccessTokenPayload, taskId: string): Promise<{ may: boolean; manager: boolean; earliest: string; latest: string | null }> {
    const task = await this.get(user, taskId);
    const todayMs = await orgTodayUtcMidnight(this.prisma);
    const manager = this.isManagerOrAbove(user, task.departmentId);
    const end = task.dueDate ? this.endWithHolds(task.dueDate, task.heldDays) : null;
    const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const earliest = key(Math.max(todayMs, end?.getTime() ?? todayMs) + 86_400_000);
    if (manager) return { may: true, manager, earliest, latest: null };
    const no = { may: false, manager, earliest, latest: null };
    if (!end || task.parentTaskId || task.enteredForPastDates || !(await isDoer(this.prisma, task as unknown as { id: string; assigneeId: string | null; workMode?: string | null }, user.sub))) return no;
    if (end.getTime() < todayMs || countWorkingDays(new Date(todayMs), end) > SELF_EXTEND_WORKING_DAYS || (await this.prisma.taskDateNote.count({ where: { taskId, kind: 'self_extension' } })) > 0) return no;
    const from = new Date(end.getTime() + 86_400_000);
    let latest: string | null = null;
    for (let n = 0; n < 40; n++) {
      const day = new Date(from.getTime() + n * 86_400_000);
      const extra = countWorkingDays(from, day);
      if (extra > 3) break;
      if (extra >= 1) latest = key(day.getTime());
    }
    return latest ? { may: true, manager, earliest, latest } : no;
  }

  /** A main task's end date counting the working days it waited On Hold: the latest a subtask may end. */
  private endWithHolds(due: Date, held?: number | null): Date {
    return effectiveDueDate(due, held ?? 0, getOrgHolidays());
  }


  /**
   * The hours a day-based task has really used, in minutes (see worked-time.ts for the rule): the same number on the task page, the Timeline timesheet and the
   * employee timesheet. Null when there is nothing to count.
   */
  private async workedMinutesMany(
    items: { id: string; createdAt: Date; startDate: Date | null; dueDate: Date | null; completedAt: Date | null; heldDays: number | null; assigneeId: string | null; dayPortion?: string | null; status: { category: string; requiresHoldReason?: boolean | null; isReviewStatus?: boolean | null }; assignee?: { workCountry: string; workState: string } | null }[],
  ): Promise<Map<string, number | null>> {
    const out = new Map<string, number | null>();
    if (items.length === 0) return out;
    const tz = await getOrgTimezone(this.prisma);
    const statuses = await this.prisma.workflowStatus.findMany({ select: { id: true, category: true, requiresHoldReason: true, isReviewStatus: true } });
    const active = new Map(statuses.map((x) => [x.id, x.category === 'in_progress' && !x.requiresHoldReason && !x.isReviewStatus]));
    const paused = new Map(statuses.map((x) => [x.id, !!x.requiresHoldReason || !!x.isReviewStatus]));
    const log = await this.prisma.activityLogEntry.findMany({ where: { taskId: { in: items.map((i) => i.id) }, action: 'status_changed' }, orderBy: { createdAt: 'asc' }, select: { taskId: true, createdAt: true, metadata: true } });
    const byTask = new Map<string, WorkedEvent[]>();
    for (const e of log) {
      const m = (e.metadata ?? {}) as { from?: string; to?: string };
      byTask.set(e.taskId!, [...(byTask.get(e.taskId!) ?? []), { at: e.createdAt, from: active.get(m.from ?? '') ?? false, to: active.get(m.to ?? '') ?? false, paused: paused.get(m.to ?? '') ?? false }]);
    }
    const calendars = new Map<string, ReadonlySet<string>>();
    const now = new Date();
    for (const t of items) {
      const ck = t.assignee ? `${t.assignee.workCountry}::${t.assignee.workState}` : 'org';
      if (!calendars.has(ck)) calendars.set(ck, t.assignee ? await this.holidayCalendars.getHolidayDateKeys(t.assignee.workCountry, t.assignee.workState) : getOrgHolidays());
      out.set(t.id, workedMinutes({ createdAt: t.createdAt, startDate: t.startDate, dueDate: t.dueDate, heldDays: t.heldDays, completedAt: t.completedAt, category: t.status.category, requiresHoldReason: t.status.requiresHoldReason, isReviewStatus: t.status.isReviewStatus, halfDay: isHalfDay(t) }, byTask.get(t.id) ?? [], { holidays: calendars.get(ck)!, tz, now }, { roundUp: true }));
    }
    // the hours the scorecard credits to the same work (the 8 hour day shared between the tasks running that day): the one number every screen shows
    const shared = await this.sharedUsedMinutes(items);
    for (const [id, minutes] of shared) out.set(id, minutes > 0 ? Math.round(minutes) : null);
    return out;
  }

  /** Minutes of hours-per-day tasks counted by the plan (see ScorecardsService.plannedHourTotals): added wherever their hours are shown. */
  private async plannedHours(items: { id: string; assigneeId: string | null; estimateUnit: string | null; startDate: Date | null; createdAt: Date; completedAt: Date | null }[]): Promise<Map<string, number>> {
    return this.scorecards?.plannedHourTotals ? this.scorecards.plannedHourTotals(items) : new Map();
  }

  /** The hours used by tasks counted in days, in minutes, from the shared source (ScorecardsService.workedHours). Only tasks it knows are returned. */
  private async sharedUsedMinutes(items: { id: string; assigneeId: string | null }[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!this.scorecards || items.length === 0) return out;
    try {
      const ownerIds = [...new Set(items.map((i) => i.assigneeId).filter((x): x is string => !!x))];
      const owners = await this.prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, primaryDepartmentId: true } });
      const deptOf = new Map(owners.map((o) => [o.id, o.primaryDepartmentId]));
      const byDept = new Map<string, Map<string, Map<string, Map<string, number>>>>();
      for (const item of items) {
        const dept = item.assigneeId ? deptOf.get(item.assigneeId) : null;
        if (!dept) continue;
        if (!byDept.has(dept)) byDept.set(dept, await this.scorecards.workedHours(dept));
        const people = byDept.get(dept)!.get(item.id);
        if (!people) continue;
        let hours = 0;
        for (const days of people.values()) for (const h of days.values()) hours += h;
        out.set(item.id, hours * 60);
      }
    } catch {
      /* the scorecard source is unavailable: the screens fall back to the task's own count */
    }
    return out;
  }

  /**
   * The hours of each main task's live subtasks, in minutes, counted exactly as the subtask itself shows them (the scorecard gives a day to the subtask that
   * was worked and the main task keeps only the other days, so a main task's own hours never include these: add them once, here, wherever a main task's hours are shown).
   * Only main tasks are asked about, so a subtask is never added to a subtask and nothing is added twice. Not for the timesheets, which list every subtask on its own row.
   */
  private async subtaskMinutesOf(mainIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (mainIds.length === 0) return out;
    const subs = await this.prisma.task.findMany({ where: { parentTaskId: { in: mainIds }, deletedAt: null, estimateUnit: 'days' }, include: { status: true, assignee: { select: { workCountry: true, workState: true } } } });
    const minutes = await this.workedMinutesMany(subs as never);
    for (const sub of subs) out.set(sub.parentTaskId!, (out.get(sub.parentTaskId!) ?? 0) + (minutes.get(sub.id) ?? 0));
    return out;
  }

  /** A main task's hours: its own plus its subtasks' (see subtaskMinutesOf). */
  private async workedMinutesWithSubtasks(task: Parameters<TasksService['workedMinutesOf']>[0] & { parentTaskId?: string | null }): Promise<number | null> {
    const own = await this.workedMinutesOf(task);
    if (task.parentTaskId) return own;
    const sub = (await this.subtaskMinutesOf([task.id])).get(task.id) ?? 0;
    return own == null && sub === 0 ? null : (own ?? 0) + sub;
  }

  /** The list's hours used for finished day-based tasks, with each main task's subtasks added. */
  private async listUsedMinutes(items: { id: string; assigneeId: string | null; estimateUnit?: string | null; parentTaskId?: string | null; status?: { category?: string } | null }[]): Promise<Map<string, number>> {
    const dayBased = items.filter((t) => t.estimateUnit !== 'hours');
    // the same count as the task page, also for a task the scorecard has no day by day hours for
    const used = new Map<string, number>();
    const finished = dayBased.filter((t) => t.status?.category === 'done').map((t) => ({ ...t, assignee: null }));
    for (const [id, minutes] of await this.workedMinutesMany(finished as never)) if (minutes != null) used.set(id, minutes);
    const mains = dayBased.filter((t) => !t.parentTaskId && t.status?.category === 'done').map((t) => t.id);
    for (const [id, minutes] of await this.subtaskMinutesOf(mains)) if (minutes > 0) used.set(id, (used.get(id) ?? 0) + minutes);
    return used;
  }

  private async workedMinutesOf(task: { id: string; createdAt: Date; startDate: Date | null; dueDate: Date | null; completedAt: Date | null; heldDays: number | null; assigneeId: string | null; dayPortion?: string | null; status: { category: string; requiresHoldReason?: boolean | null; isReviewStatus?: boolean | null } }): Promise<number | null> {
    const owner = task.assigneeId ? await this.prisma.user.findUnique({ where: { id: task.assigneeId }, select: { workCountry: true, workState: true } }) : null;
    return (await this.workedMinutesMany([{ ...task, assignee: owner }])).get(task.id) ?? null;
  }

  /**
   * Works out how much working time a task has spent paused, by the hour, and keeps the end-date notes in step. Paused means On Hold or In Review
   * (and, for the marks only, on leave). Only working time counts (9:30 AM to 6:30 PM on working days, without the lunch hour: 8 hours a day). The end
   * date moves one working day for every working day on which the task was still waiting at 6:30 PM and had waited 3 hours or more of that day
   * (see countHeldDays, which also keeps a task that was not overdue from showing a past end date). The exact minutes are kept for the marks. Safe to repeat.
   */
  async recomputeHeldDays(taskId: string, opts: { rewriteNotes?: boolean } = {}): Promise<void> {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { dueDate: true, startDate: true, completedAt: true, assigneeId: true, workMode: true, heldDays: true, heldMinutes: true, graceDays: true, assignee: { select: { workCountry: true, workState: true } }, status: { select: { requiresHoldReason: true, isReviewStatus: true, key: true, label: true } } },
    });
    if (!task || !task.dueDate) return;
    const holidays = task.assignee ? await this.holidayCalendars.getHolidayDateKeys(task.assignee.workCountry, task.assignee.workState) : getOrgHolidays();
    const tz = await getOrgTimezone(this.prisma);
    // a new end date given by a manager (reopening, sending back, handing over) starts the count again
    const reset = await this.prisma.taskDateNote.findFirst({ where: { taskId, kind: { in: ['reopened', 'sent_back', 'reassigned'] } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const events = await this.prisma.activityLogEntry.findMany({
      where: { taskId, action: 'status_changed', ...(reset ? { createdAt: { gte: reset.createdAt } } : {}) },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true, metadata: true },
    });
    const statusIds = [...new Set(events.map((e) => ((e.metadata ?? {}) as { to?: string }).to).filter((x): x is string => !!x))];
    const statusRows = statusIds.length ? await this.prisma.workflowStatus.findMany({ where: { id: { in: statusIds } }, select: { id: true, requiresHoldReason: true, isReviewStatus: true, key: true, label: true } }) : [];
    const statusById = new Map(statusRows.map((x) => [x.id, x]));
    type Hold = { from: Date; to: Date; label: string; leave: boolean };
    const holds: Hold[] = [];
    let open: { from: Date; label: string; leave: boolean } | null = null;
    for (const e of events) {
      const meta = (e.metadata ?? {}) as { to?: string; on_hold?: boolean; on_hold_reason?: string | null; on_hold_note?: string | null };
      if (open) { holds.push({ from: open.from, to: e.createdAt, label: open.label, leave: open.leave }); open = null; }
      const st = meta.to ? statusById.get(meta.to) : undefined;
      if (meta.on_hold === true || st?.requiresHoldReason) {
        open = { from: e.createdAt, leave: FIXED_END_HOLDS.test(meta.on_hold_reason ?? ''), label: ['On Hold', [meta.on_hold_reason, meta.on_hold_note ? `waiting on ${meta.on_hold_note}` : ''].filter(Boolean).join(', ')].filter(Boolean).join(' ').replace(/^On Hold (.+)$/, 'On Hold ($1)') };
      } else if (st && this.isReviewStatus(st)) {
        // waiting for a reviewer is waiting too: it is never held against the person doing the work
        open = { from: e.createdAt, leave: false, label: 'In Review' };
      }
    }
    const pausedNow = task.status.requiresHoldReason || this.isReviewStatus(task.status);
    if (open && pausedNow) holds.push({ from: open.from, to: new Date(), label: open.label, leave: open.leave });

    // The person's leave days earn nothing on this task either (the days of leave inside the task's dates, until it was finished): they count as paused for
    // the marks. Unlike a hold, leave never moves the end date by itself: the person asks for more time. Time already paused is not counted twice.
    // (on a group project others carry on: one person's leave days are left out of that person's own marks instead)
    if (task.assigneeId && !isGroupProject(task)) {
      const lo = task.startDate ? Math.max(task.startDate.getTime(), reset ? reset.createdAt.getTime() : 0) : 0;
      const hi = Math.min(task.completedAt ? task.completedAt.getTime() + 86_400_000 : Infinity, addBusinessDays(task.dueDate, (task.heldDays ?? 0) + 2, holidays).getTime() + 86_400_000);
      for (const l of await this.prisma.userLeave.findMany({ where: { userId: task.assigneeId }, select: { fromDate: true, toDate: true } })) {
        const from = Math.max(l.fromDate.getTime(), lo);
        const to = Math.min(l.toDate.getTime() + 86_400_000, hi);
        if (to > from) holds.push({ from: new Date(from), to: new Date(to), label: 'On leave', leave: true });
      }
      holds.sort((a, b) => a.from.getTime() - b.from.getTime());
    }

    const minutesOn = (dayKey: string, from: Date, to: Date) => workMinutesOnDay(dayKey, from, to, tz);
    // all paused time, leave included: the time that earns no marks
    const totalMinutes = holds.length > 0 ? holdMinutesInIntervals(holds.map((h) => [h.from, h.to] as [Date, Date]), holidays, minutesOn) : 0;
    // only holds and reviews (not leave) move the end date (see countHeldDays)
    const waits = holds.filter((h) => !h.leave);
    const typed = await this.prisma.taskDateNote.findFirst({ where: { taskId, kind: 'hold_absorbed', ...(reset ? { createdAt: { gte: reset.createdAt } } : {}) }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const steps = countHeldDays({
      dueDate: task.dueDate,
      waits: waits.map((h) => [h.from, h.to]),
      openNow: !!(open && pausedNow),
      typedAt: typed?.createdAt ?? null,
      graceDays: task.graceDays ?? 1,
      holidays,
      tz,
    });
    const intervals: [Date, Date][] = [];
    let total = 0;
    let beforeMinutes = 0;
    const notes: { days: number; floor: number; absorbed: boolean; minutes: number; totalMinutes: number; label: string; from: Date; to: Date }[] = [];
    waits.forEach((h, n) => {
      intervals.push([h.from, h.to]);
      const mins = holdMinutesInIntervals(intervals, holidays, minutesOn);
      const step = steps[n];
      if (mins > beforeMinutes || step.days !== total) notes.push({ days: step.days - total, floor: step.floor, absorbed: step.absorbed, minutes: mins - beforeMinutes, totalMinutes: mins, label: h.label, from: h.from, to: h.to });
      total = step.days;
      beforeMinutes = mins;
    });
    if (!opts.rewriteNotes && total === task.heldDays && task.heldMinutes === totalMinutes) {
      const existing = await this.prisma.taskDateNote.count({ where: { taskId, kind: 'hold' } });
      if (existing === notes.length) return;
    }
    const clockOf = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
    await this.prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id: taskId }, data: { heldDays: total, heldMinutes: totalMinutes, heldHalves: Math.round(totalMinutes / (WORKDAY_MINUTES / 2)) } });
      await tx.taskDateNote.deleteMany({ where: { taskId, kind: 'hold' } });
      let counted = 0;
      for (const n of notes) {
        const fromDate = addBusinessDays(task.dueDate!, counted, holidays);
        counted += n.days;
        const toDate = addBusinessDays(task.dueDate!, counted, holidays);
        await tx.taskDateNote.create({
          data: {
            taskId,
            kind: 'hold',
            fromDate,
            toDate,
            days: n.days,
            createdAt: n.to,
            reason: n.absorbed
              ? `${n.label} from ${clockOf(n.from)} to ${clockOf(n.to)}: already part of the end date that was set by hand.`
              : n.floor > 0
                ? `${n.label} from ${clockOf(n.from)} to ${clockOf(n.to)}: ${hoursText(n.minutes)} of working time. It was not overdue when it started waiting, so the end date moves ${n.days} working day${n.days === 1 ? '' : 's'} (${dmy(fromDate)} to ${dmy(toDate)}).`
                : n.days > 0
                  ? `${n.label} from ${clockOf(n.from)} to ${clockOf(n.to)}: ${hoursText(n.minutes)} of working time (${hoursText(n.totalMinutes)} in all). It was still waiting at 6:30 PM on ${n.days} working day${n.days === 1 ? '' : 's'} (3 hours or more each), so the end date counts ${n.days} working day${n.days === 1 ? '' : 's'} later (${dmy(fromDate)} to ${dmy(toDate)}).`
                  : `${n.label} from ${clockOf(n.from)} to ${clockOf(n.to)}: ${hoursText(n.minutes)} of working time (${hoursText(n.totalMinutes)} in all). The end date does not move: it moves only for a day on which the task is still waiting at 6:30 PM after 3 hours or more of waiting that day.`,
          },
        });
      }
    });
  }

  /** The new end date and its reason, checked; thrown as NEEDS_NEW_END_DATE when the person has not given them yet. */
  private async requireNewEndDate(
    existing: { id: string; parentTaskId: string | null },
    extras: { new_due_date?: string; date_reason?: string } | undefined,
    why: 'reopen' | 'sent_back' | 'reassign',
  ): Promise<{ date: Date; reason: string }> {
    const reason = extras?.date_reason?.trim();
    const raw = extras?.new_due_date;
    const need = {
      reopen: 'This task is being reopened after it was finished, so it needs a new end date and the reason.',
      sent_back: 'The end date has passed, or the task waited more than a day in review, so before sending it back give it a new end date and say why. The person is not to blame for the wait.',
      reassign: 'This task is already past its end date, so give it a new end date before it goes to someone else. They are not to blame for the time before they had it.',
    }[why];
    if (!raw || !reason) throw new BadRequestException({ message: need, code: 'NEEDS_NEW_END_DATE', details: { why } });
    const date = new Date(`${raw}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) throw new BadRequestException('The new end date is not valid.');
    const today = await orgTodayUtcMidnight(this.prisma);
    if (date.getTime() < today) throw new BadRequestException('The new end date cannot be in the past. Choose today or a later day.');
    if (existing.parentTaskId) {
      const parent = await this.prisma.task.findUnique({ where: { id: existing.parentTaskId }, select: { dueDate: true, heldDays: true, isGroup: true } });
      if (parent && !parent.isGroup && parent.dueDate && date.getTime() > this.endWithHolds(parent.dueDate, parent.heldDays).getTime()) {
        throw new BadRequestException(`A subtask cannot end after its main task (${dmy(this.endWithHolds(parent.dueDate, parent.heldDays))}). Choose an earlier date, or move the main task's end date first.`);
      }
    }
    return { date, reason };
  }

  /** Gives a task a new end date, with a note that says why (shown on the task page), and keeps the estimate in step. */
  private async applyNewEndDate(
    user: AccessTokenPayload,
    existing: { id: string; dueDate: Date | null; startDate: Date | null; parentTaskId: string | null; estimateUnit: string | null; assigneeId: string | null },
    date: Date,
    reason: string,
    kind: 'reopened' | 'sent_back' | 'reassigned',
  ): Promise<void> {
    // the day of grace is given once: a task whose end date is reset after it was reached gets no second one
    const data: Prisma.TaskUncheckedUpdateInput = { dueDate: date, heldDays: 0, graceDays: 0, overdueWaived: false, enteredForPastDates: false };
    if (existing.startDate && existing.estimateUnit === 'days') {
      data.estimateValue = countPlannedDays(existing.startDate, date);
    }
    await this.prisma.task.update({ where: { id: existing.id }, data });
    const who = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    const label = { reopened: 'Reopened', sent_back: 'Sent back', reassigned: 'Given to a new owner' }[kind];
    await this.prisma.taskDateNote.create({ data: { taskId: existing.id, kind, fromDate: existing.dueDate, toDate: date, reason: `${label} by ${who?.fullName ?? 'a manager'}: ${reason}`, actorId: user.sub } });
    await this.logActivity(existing.id, user.sub, 'field_updated', { fields: ['due_date'], due_date: { from: existing.dueDate, to: date }, note: reason });
  }

  /** Waiting for review for more than a day: the person is not to blame, so a manager who sends it back gives new dates. */
  private waitedOverADayInReview(task: { lastReviewSubmittedAt?: Date | null }): boolean {
    return !!task.lastReviewSubmittedAt && Date.now() - task.lastReviewSubmittedAt.getTime() > 24 * 3_600_000;
  }

  /** Is this task past the end date it is judged against (its end date plus the days it waited On Hold)? */
  private async isPastItsEnd(task: { dueDate: Date | null; heldDays: number; graceDays?: number; assigneeId: string | null }): Promise<boolean> {
    if (!task.dueDate) return false;
    const holidays = task.assigneeId
      ? await (async () => {
          const u = await this.prisma.user.findUnique({ where: { id: task.assigneeId! }, select: { workCountry: true, workState: true } });
          return u ? this.holidayCalendars.getHolidayDateKeys(u.workCountry, u.workState) : getOrgHolidays();
        })()
      : getOrgHolidays();
    return isOverdueOnBusinessDay(effectiveDueDate(task.dueDate, task.heldDays, holidays), new Date(), holidays, task.graceDays);
  }

  /**
   * Keeps every days-based main task's estimate equal to its working days from start to end (holidays skipped), so moving a date can
   * never leave a stale estimate behind. Safe to run often: it only touches tasks that are out of step.
   */
  async syncDaysEstimates(): Promise<{ checked: number; fixed: number } | string> {
    if (getOrgHolidays().size === 0) return 'skipped (holidays not loaded yet)';
    const rows = await this.prisma.task.findMany({
      where: { deletedAt: null, isGroup: false, parentTaskId: null, estimateUnit: 'days', dayPortion: null, startDate: { not: null }, dueDate: { not: null } },
      select: { id: true, estimateValue: true, startDate: true, dueDate: true },
      take: 5000,
    });
    let fixed = 0;
    for (const r of rows) {
      const days = countPlannedDays(r.startDate!, r.dueDate!);
      if (Number(r.estimateValue) === days) continue;
      await this.prisma.task.update({ where: { id: r.id }, data: { estimateValue: days } });
      await this.prisma.activityLogEntry.create({ data: { taskId: r.id, action: 'field_updated', metadata: { fields: ['estimate_value'], estimate_value: { from: r.estimateValue, to: days }, note: 'Days estimate set to the working days from start to end date' } } });
      fixed++;
    }
    // days spent On Hold (older tasks are filled in the first time, and a task that is on hold right now grows as days pass)
    const held = await this.prisma.activityLogEntry.findMany({ where: { action: 'status_changed', metadata: { path: ['on_hold'], equals: true } }, distinct: ['taskId'], select: { taskId: true }, take: 5000 });
    for (const h of held) if (h.taskId) await this.recomputeHeldDays(h.taskId);
    // people on leave (recent or coming): their tasks lose the marks for the leave days and their end dates move, even when nothing was ever put On Hold
    const leaveUsers = await this.prisma.userLeave.findMany({ where: { toDate: { gte: new Date(Date.now() - 120 * 86_400_000) } }, distinct: ['userId'], select: { userId: true } });
    if (leaveUsers.length > 0) {
      const leaveTasks = await this.prisma.task.findMany({ where: { assigneeId: { in: leaveUsers.map((u) => u.userId) }, deletedAt: null, dueDate: { not: null } }, select: { id: true }, take: 3000 });
      const done = new Set(held.map((h) => h.taskId));
      for (const t of leaveTasks) if (!done.has(t.id)) await this.recomputeHeldDays(t.id);
    }
    return { checked: rows.length, fixed, holdsChecked: held.length } as { checked: number; fixed: number };
  }

  /**
   * Measures the rest of a task in days or in hours per day (approved by a manager). What the people before already worked keeps the type
   * it had while they had the task (it was saved when they handed over), so nobody's marks change.
   */
  async changeTaskType(taskId: string, unit: 'days' | 'hours', hoursPerDay: number | null, actorId: string): Promise<void> {
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { startDate: true, dueDate: true, parentTaskId: true, timerStartedAt: true, assigneeId: true, estimateValue: true } });
    if (!task) throw new NotFoundException('Task not found');
    if (task.timerStartedAt && task.assigneeId) await this.bankRunningTimer(taskId, task.assigneeId, 'Auto-logged: the task is now measured differently');
    const value = unit === 'hours'
      ? hoursPerDay && hoursPerDay > 0 ? hoursPerDay : (task.estimateValue ?? 6)
      : task.startDate && task.dueDate ? countPlannedDays(task.startDate, task.dueDate) : (task.estimateValue ?? 1);
    await this.prisma.task.update({ where: { id: taskId }, data: { estimateUnit: unit, estimateValue: value, timerStartedAt: null } });
    await this.logActivity(taskId, actorId, 'field_updated', { fields: ['estimate_unit'], estimate_unit: { to: unit }, estimate_value: { to: value }, note: 'The rest of the task is now measured in ' + (unit === 'hours' ? `${value} hours a day` : 'days') });
  }

  /** A manager or higher measures a task in days or hours a day without a request (an employee asks with "Request a change"). */
  async changeTypeDirect(user: AccessTokenPayload, taskId: string, unit?: 'days' | 'hours', hoursPerDay?: number) {
    const task = await this.get(user, taskId);
    if (!this.isManagerOrAbove(user, task.departmentId)) throw new ForbiddenException('Only a manager, head or admin can change this directly. Use "Request a change".');
    if (unit !== 'days' && unit !== 'hours') throw new BadRequestException('Choose days or hours a day.');
    if (unit === 'hours' && !(Number(hoursPerDay) >= 0.25 && Number(hoursPerDay) <= MAX_PLANNED_HOURS_PER_DAY)) throw new BadRequestException(`Hours a day must be between 0.25 and ${MAX_PLANNED_HOURS_PER_DAY}. Anything worked past that on the same day is overtime.`);
    if (unit === task.estimateUnit && (unit === 'days' || Number(hoursPerDay) === task.estimateValue)) throw new BadRequestException('It is already counted that way.');
    await this.changeTaskType(taskId, unit, unit === 'hours' ? Number(hoursPerDay) : null, user.sub);
    return { success: true };
  }

  /** Change requests waiting for this manager (Settings inbox and the notification). */
  async listChangeRequests(user: AccessTokenPayload) {
    const taskWhere: Prisma.TaskWhereInput = { deletedAt: null };
    const managedForChanges = this.managedDepartmentIds(user);
    if (managedForChanges !== null && managedForChanges.length === 0) return [];
    if (managedForChanges !== null) taskWhere.departmentId = { in: managedForChanges };
    const tasks = await this.prisma.task.findMany({ where: taskWhere, select: { id: true } });
    const reqs = await this.prisma.subtaskChangeRequest.findMany({ where: { status: 'pending', taskId: { in: tasks.map((t) => t.id) } }, orderBy: { createdAt: 'asc' }, take: 200 });
    return this.describeChangeRequests(reqs);
  }

  /** How much of its full bonus a subtask earns for the days its dates cover: 1 day 3%, 2 days 6%, the full 10% from 3 working days; counted in hours, a day is hours / 8. */
  private subtaskBonusShare(unit: string | null, value: number | null, start: Date | null, due: Date | null): number {
    const days = Math.max(1, start && due ? countWorkingDays(start, due) : 1);
    return subtaskBonusFraction(days, unit === 'hours' ? value : null);
  }

  private async describeChangeRequests(reqs: { id: string; taskId: string; requesterId: string; note: string; proposedStartDate: Date | null; proposedDueDate: Date | null; proposedAssigneeId: string | null; proposedUnit: string | null; proposedHours: number | null; status: string; reviewerNote: string | null; createdAt: Date }[]) {
    if (reqs.length === 0) return [];
    const tasks = await this.prisma.task.findMany({
      where: { id: { in: reqs.map((r) => r.taskId) } },
      select: { id: true, title: true, parentTaskId: true, startDate: true, dueDate: true, heldDays: true, estimateUnit: true, estimateValue: true, assignee: { select: { fullName: true } }, parentTask: { select: { title: true, isGroup: true, dueDate: true, heldDays: true } } },
    });
    const byTask = new Map(tasks.map((t) => [t.id, t]));
    const userIds = [...new Set(reqs.flatMap((r) => [r.requesterId, r.proposedAssigneeId].filter((x): x is string => !!x)))];
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    const cfg = await this.prisma.scorecardConfig.findFirst({ select: { settings: true } });
    const bonusPct = Number((cfg?.settings as { subtask_bonus_pct?: number } | null)?.subtask_bonus_pct ?? 10);
    return reqs.map((r) => {
      const t = byTask.get(r.taskId);
      const isSub = !!t?.parentTaskId && !!t.parentTask && !t.parentTask.isGroup;
      const shareBefore = isSub && t ? this.subtaskBonusShare(t.estimateUnit, t.estimateValue, t.startDate, t.dueDate) : 0;
      const shareAfter = isSub && t && (r.proposedStartDate || r.proposedDueDate) ? this.subtaskBonusShare(t.estimateUnit, t.estimateValue, r.proposedStartDate ?? t.startDate, r.proposedDueDate ?? t.dueDate) : shareBefore;
      return {
        bonus_old_pct: isSub ? Math.round(shareBefore * bonusPct * 10) / 10 : null,
        bonus_new_pct: isSub ? Math.round(shareAfter * bonusPct * 10) / 10 : null,
        raises_bonus: isSub && shareAfter > shareBefore + 1e-9,
        id: r.id,
        task_id: r.taskId,
        task_title: t?.title ?? '',
        parent_title: t?.parentTask && !t.parentTask.isGroup ? t.parentTask.title : null,
        parent_due_date: t?.parentTask && !t.parentTask.isGroup ? day(t.parentTask.dueDate ? this.endWithHolds(t.parentTask.dueDate, t.parentTask.heldDays) : null) : null,
        requester: names.get(r.requesterId) ?? null,
        note: r.note,
        current_start_date: day(t?.startDate ?? null),
        current_due_date: day(t?.dueDate ? this.endWithHolds(t.dueDate, t.heldDays) : null),
        current_owner: t?.assignee?.fullName ?? null,
        proposed_start_date: day(r.proposedStartDate),
        proposed_due_date: day(r.proposedDueDate),
        proposed_owner: r.proposedAssigneeId ? names.get(r.proposedAssigneeId) ?? null : null,
        current_unit: t?.estimateUnit ?? null,
        current_hours: t?.estimateUnit === 'hours' ? t.estimateValue : null,
        proposed_unit: r.proposedUnit,
        proposed_hours: r.proposedHours,
        created_at: r.createdAt.toISOString(),
      };
    });
  }

  /** The manager decides a change request: approving makes the change, declining needs a reason. An admin can still approve a declined one. */
  async decideChangeRequest(user: AccessTokenPayload, requestId: string, decision: 'approved' | 'rejected', note?: string, extraMarks?: boolean) {
    const req = await this.prisma.subtaskChangeRequest.findUnique({ where: { id: requestId } });
    if (!req) throw new NotFoundException('Request not found');
    const task = await this.prisma.task.findFirst({ where: { id: req.taskId, deletedAt: null } });
    if (!task) throw new NotFoundException('Task not found');
    assertDepartmentScope(user, task.departmentId, task.assigneeId);
    await assertMayOpen(this.prisma, user, task);
    if (!this.isManagerOrAbove(user, task.departmentId)) throw new ForbiddenException('Only a manager, head or admin can decide a change request.');
    if (req.requesterId === user.sub && !this.isAdminUser(user)) throw new ForbiddenException('You cannot decide your own request.');
    const reopening = req.status === 'rejected' && decision === 'approved' && this.isAdminUser(user);
    if (req.status !== 'pending' && !reopening) throw new BadRequestException('This request has already been decided.');
    const reason = note?.trim() || null;
    if (decision === 'rejected' && !reason) throw new BadRequestException('Add a short reason so the person knows why it was declined.');

    let applied = false;
    let bonusDecision: 'with' | 'without' | null = null;
    if (decision === 'approved') {
      // a subtask whose new dates would raise its bonus (1 day to 2 days or more): the approver says whether the extra marks are given
      if (task.parentTaskId && (req.proposedStartDate || req.proposedDueDate)) {
        const before = this.subtaskBonusShare(task.estimateUnit, task.estimateValue, task.startDate, task.dueDate);
        const after = this.subtaskBonusShare(task.estimateUnit, task.estimateValue, req.proposedStartDate ?? task.startDate, req.proposedDueDate ?? task.dueDate);
        if (after > before + 1e-9) {
          if (typeof extraMarks !== 'boolean') throw new BadRequestException('These dates raise the bonus of the subtask. Choose "Approve with the extra marks" or "Approve without the extra marks".');
          bonusDecision = extraMarks ? 'with' : 'without';
          await this.prisma.task.update({ where: { id: task.id }, data: { subtaskBonusCap: extraMarks ? null : before } });
        }
      }
      const iso = (d: Date | null) => (d ? `${d.toISOString().slice(0, 10)}T00:00:00.000Z` : undefined);
      const patch: Record<string, string> = {};
      if (req.proposedStartDate) patch.start_date = iso(req.proposedStartDate)!;
      if (req.proposedDueDate) patch.due_date = iso(req.proposedDueDate)!;
      if (Object.keys(patch).length > 0) {
        await this.update(user, req.taskId, patch as never);
        applied = true;
        // a task shared in turns ends when its last part ends: the extra days go to the part whose turn it is, and the parts after it move along
        if (req.proposedDueDate && task.workMode === 'relay' && this.relayEndMoved) await this.relayEndMoved(req.taskId, task.dueDate, req.proposedDueDate).catch(() => undefined);
        await this.resumeWhenDaysGiven(req.taskId, user.sub).catch(() => undefined);
      }
      if (req.proposedAssigneeId && req.proposedAssigneeId !== task.assigneeId) {
        await this.assign(user, req.taskId, req.proposedAssigneeId);
        applied = true;
      }
      if (req.proposedUnit) {
        await this.changeTaskType(req.taskId, req.proposedUnit as 'days' | 'hours', req.proposedHours, user.sub);
        applied = true;
      }
    }
    await this.prisma.subtaskChangeRequest.update({ where: { id: requestId }, data: { status: decision, reviewerId: user.sub, reviewerNote: reason, decidedAt: new Date(), bonusDecision } });
    await this.logActivity(req.taskId, user.sub, 'change_request_decided', { requestId, decision, note: reason, applied, bonus: bonusDecision });
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    await this.notifications.tellManagerOfHeadDecision({ requesterId: req.requesterId, deciderId: user.sub, what: `${task.title} (change request)`, decision, taskId: req.taskId });
    if (req.requesterId !== user.sub) {
      await this.notifications.notify(req.requesterId, 'subtask_change_decided', { taskId: req.taskId, taskTitle: task.title, decision, byName: me?.fullName, comment: reason, applied }, ['in_app']);
    }
    // the others on a group project are told that its dates or planned time changed
    if (decision === 'approved' && applied) {
      for (const other of await groupMemberIds(this.prisma, { id: req.taskId })) {
        if (other !== user.sub && other !== req.requesterId) await this.notifications.notifyOne(other, 'group_updated', { taskId: req.taskId, taskTitle: task.title, byName: me?.fullName }, ['in_app']);
      }
    }
    return { success: true, decision, applied };
  }

  // ── overtime requests ("I worked outside working hours") ─────────────────────────────────────────────

  /**
   * A person tells their manager they worked on a task outside working hours on one day (a weekend, a holiday, early or late), with what
   * they did and a proof. Only once it is approved does that day earn the outside-hours bonus on the task. Weekends are not counted otherwise.
   */
  async requestOvertime(user: AccessTokenPayload, taskId: string, dto: { day: string; end_day?: string; minutes?: number; note: string; proof?: string }) {
    await this.get(user, taskId); // can this person see it at all
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: { id: true, title: true, isGroup: true, parentTaskId: true, assigneeId: true, createdById: true, departmentId: true, startDate: true, dueDate: true, createdAt: true, completedAt: true, estimateUnit: true, status: { select: { category: true } }, collaborators: { where: { status: 'accepted' }, select: { userId: true } } },
    });
    if (!task) throw new NotFoundException('Task not found');
    if (task.isGroup) throw new BadRequestException('Ask for overtime on the task you worked on, not on its group.');
    const mine = task.assigneeId === user.sub || task.collaborators.some((c) => c.userId === user.sub);
    if (!mine) throw new ForbiddenException('Only the person who worked on this task can ask for overtime on it.');
    if (task.status.category === 'todo') throw new BadRequestException('Move the task to In Progress first: overtime counts only on work that was being done.');
    // planned entirely on weekend or holiday days: it is counted as overtime by itself, so there is nothing to ask for
    if (task.estimateUnit === 'days' && task.startDate && task.dueDate) {
      const planned: string[] = [];
      for (let t = task.startDate.getTime(), n = 0; t <= task.dueDate.getTime() && n < 60; t += 86_400_000, n++) planned.push(new Date(t).toISOString().slice(0, 10));
      if (planned.length > 0 && planned.every((k) => new Date(`${k}T00:00:00Z`).getUTCDay() % 6 === 0 || getOrgHolidays().has(k))) {
        throw new BadRequestException('Every day of this task is on a weekend or a holiday, so it is counted as overtime automatically. There is nothing to ask for.');
      }
    }
    const day = (dto.day ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(new Date(`${day}T00:00:00Z`).getTime())) throw new BadRequestException('Choose the day you worked.');
    const todayKey = new Date(await orgTodayUtcMidnight(this.prisma)).toISOString().slice(0, 10);
    if (day > todayKey) throw new BadRequestException('You cannot ask for a day that has not happened yet.');
    if (day < new Date(Date.parse(`${todayKey}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10)) throw new BadRequestException('Overtime can be asked for within 30 days. For older work, ask your manager.');
    const tz = await getOrgTimezone(this.prisma);
    const keyOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    const firstDay = keyOf(task.startDate ?? task.createdAt);
    if (day < firstDay) throw new BadRequestException('That day is before the task started.');
    if (task.completedAt && day > keyOf(task.completedAt)) throw new BadRequestException('That day is after the task was finished.');
    // a claim can cover several days in a row (a weekend, a few evenings): from `day` to `end_day`
    let endDay: string | null = null;
    if (dto.end_day && dto.end_day.slice(0, 10) !== day) {
      endDay = dto.end_day.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(endDay) || Number.isNaN(new Date(`${endDay}T00:00:00Z`).getTime())) throw new BadRequestException('Choose a valid last day.');
      if (endDay < day) throw new BadRequestException('The last day cannot be before the first day.');
      if (endDay > todayKey) throw new BadRequestException('You cannot ask for a day that has not happened yet.');
      if (task.completedAt && endDay > keyOf(task.completedAt)) throw new BadRequestException('That day is after the task was finished.');
    }
    const lastDay = endDay ?? day;
    const spanDays = Math.round((Date.parse(`${lastDay}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000) + 1;
    if (spanDays > 14) throw new BadRequestException('One claim can cover at most 14 days. Send another claim for the rest.');
    // A day-based task has no clock: a claim that only covers weekend or holiday days counts every day as a whole working day, so no hours are asked.
    const dayKeys: string[] = [];
    for (let n = 0; n < spanDays; n++) dayKeys.push(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10));
    const isOffDay = (k: string) => new Date(`${k}T00:00:00Z`).getUTCDay() % 6 === 0 || getOrgHolidays().has(k);
    const wholeDays = task.estimateUnit === 'days' && dayKeys.every(isOffDay);
    const minutes = wholeDays ? spanDays * 8 * 60 : dto.minutes;
    if (!wholeDays && (minutes === undefined || !Number.isInteger(minutes) || minutes < 60)) throw new BadRequestException('Overtime counts from one hour of work.');
    if (!wholeDays && (minutes as number) > 16 * 60 * spanDays) throw new BadRequestException('That is more than 16 hours a day. Please check the time.');
    const note = (dto.note ?? '').trim();
    const proof = (dto.proof ?? '').trim();
    if (note.length < 10) throw new BadRequestException('Describe what you did (a few words at least).');
    const kind = new Date(`${day}T00:00:00Z`).getUTCDay() % 6 === 0 || getOrgHolidays().has(day) ? 'weekend_or_holiday' : 'early_or_late';
    // the same days cannot be claimed twice
    const mineOpen = await this.prisma.overtimeRequest.findMany({ where: { userId: user.sub, status: { in: ['pending', 'approved'] }, task: { OR: [{ id: task.parentTaskId ?? task.id }, { parentTaskId: task.parentTaskId ?? task.id }] } }, select: { taskId: true, day: true, endDay: true, status: true } });
    const clash = mineOpen.find((o) => o.taskId === taskId && o.day <= lastDay && (o.endDay ?? o.day) >= day);
    if (clash) throw new BadRequestException(clash.status === 'approved' ? 'Those days are already approved.' : 'You already asked for those days. It is waiting for your manager.');

    const request = await this.prisma.overtimeRequest.create({ data: { taskId, userId: user.sub, day, endDay, minutes: minutes as number, kind, note, proof } });
    await this.logActivity(taskId, user.sub, 'overtime_requested', { requestId: request.id, day, end_day: endDay, minutes, whole_days: wholeDays });
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    for (const id of await this.reviewerIdsFor(task, user.sub)) {
      await this.notifications.notify(id, 'overtime_requested', { taskId, taskTitle: task.title, requesterName: me?.fullName, day: endDay ? `${day} to ${endDay}` : day, minutes, note });
    }
    return this.overtimeView(request, me?.fullName);
  }

  private async overtimeView(r: { id: string; taskId: string; userId: string; day: string; endDay?: string | null; minutes: number; kind: string; note: string; proof: string; status: string; reviewerId: string | null; reviewerNote: string | null; createdAt: Date; decidedAt: Date | null; proofFileName?: string | null; proofSizeBytes?: bigint | null }, requesterName?: string | null, reviewerName?: string | null) {
    const proof_file = r.proofFileName ? { name: r.proofFileName, size_bytes: Number(r.proofSizeBytes ?? 0), download_url: await this.fileTokens.downloadUrl('overtime', r.id) } : null;
    return { proof_file, id: r.id, task_id: r.taskId, user_id: r.userId, requester_name: requesterName ?? null, day: r.day, end_day: r.endDay ?? null, minutes: r.minutes, kind: r.kind, note: r.note, proof: r.proof, status: r.status, reviewer_name: reviewerName ?? null, reviewer_note: r.reviewerNote, created_at: r.createdAt.toISOString(), decided_at: r.decidedAt?.toISOString() ?? null };
  }

  /** The overtime requests on one task: reviewers see all of them, everyone else only their own. */
  async listOvertime(user: AccessTokenPayload, taskId: string) {
    const task = await this.get(user, taskId);
    const rows = await this.prisma.overtimeRequest.findMany({
      where: { taskId, ...(user.viewOnly || (await this.canReviewTask(user, task)) ? {} : { userId: user.sub }) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const ids = [...new Set(rows.flatMap((r) => [r.userId, r.reviewerId].filter((x): x is string => !!x)))];
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    return Promise.all(rows.map((r) => this.overtimeView(r, names.get(r.userId), r.reviewerId ? names.get(r.reviewerId) : null)));
  }

  /** Every overtime request waiting for this person's answer, across tasks (for the requests list). */
  async pendingOvertime(user: AccessTokenPayload) {
    const rows = await this.prisma.overtimeRequest.findMany({
      where: { status: 'pending', task: { deletedAt: null, ...departmentScopeWhere(user) } },
      include: { task: { select: { id: true, title: true, departmentId: true, assigneeId: true, createdById: true } } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    const out: { id: string; task_id: string; task_title: string; requester_name: string | null; day: string; end_day: string | null; minutes: number; note: string; created_at: string }[] = [];
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    for (const r of rows) {
      if (r.userId === user.sub && !this.isAdminUser(user)) continue;
      if (!(await this.canReviewTask(user, r.task))) continue;
      out.push({ id: r.id, task_id: r.taskId, task_title: r.task.title, requester_name: names.get(r.userId) ?? null, day: r.day, end_day: r.endDay ?? null, minutes: r.minutes, note: r.note, created_at: r.createdAt.toISOString() });
    }
    return out;
  }

  /** A manager, head or administrator approves or declines. Nobody decides their own request. An approved day updates the scorecard at once. */
  async decideOvertime(user: AccessTokenPayload, requestId: string, decision: 'approved' | 'rejected', note?: string) {
    const req = await this.prisma.overtimeRequest.findUnique({ where: { id: requestId }, include: { task: true } });
    if (!req || req.task.deletedAt) throw new NotFoundException('Request not found');
    assertDepartmentScope(user, req.task.departmentId, req.task.assigneeId);
    await assertMayOpen(this.prisma, user, req.task);
    if (req.userId === user.sub && !this.isAdminUser(user)) throw new ForbiddenException('You cannot decide your own overtime request. Your manager, head or an administrator decides it.');
    if (!(await this.canReviewTask(user, req.task))) throw new ForbiddenException('Only the person who assigned this task, or a manager, head or admin, can decide overtime.');
    if (req.status !== 'pending') throw new BadRequestException('This request has already been decided.');
    const reason = note?.trim() || null;
    if (decision === 'rejected' && !reason) throw new BadRequestException('Add a short reason so the person knows why it was declined.');
    // claim it first: two reviewers deciding together must not both win
    const claimed = await this.prisma.overtimeRequest.updateMany({ where: { id: requestId, status: 'pending' }, data: { status: decision, reviewerId: user.sub, reviewerNote: reason, decidedAt: new Date() } });
    if (claimed.count === 0) throw new BadRequestException('This request has already been decided.');
    await this.logActivity(req.taskId, user.sub, 'overtime_decided', { requestId, decision, day: req.day, minutes: req.minutes, note: reason });
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    await this.notifications.tellManagerOfHeadDecision({ requesterId: req.userId, deciderId: user.sub, what: `${req.task.title} (overtime)`, decision, taskId: req.taskId });
    if (req.userId !== user.sub) await this.notifications.notify(req.userId, 'overtime_decided', { taskId: req.taskId, taskTitle: req.task.title, decision, day: req.day, byName: me?.fullName, comment: reason }, ['in_app']);
    return { success: true, decision };
  }

  async requestTimeLog(user: AccessTokenPayload, taskId: string, minutes: number, note: string, loggedAt?: string) {
    const task = await this.get(user, taskId);
    if (task.estimateUnit === 'days') throw new BadRequestException('This task is planned in days, so it has no logged time. It is judged by its dates.');
    if (!(await isDoer(this.prisma, task, user.sub))) {
      throw new ForbiddenException('Only the person the task is assigned to can request time on it.');
    }
    if (!note?.trim()) throw new BadRequestException('Tell your reviewer what the time was spent on.');
    await this.assertLoggable(minutes, loggedAt, this.isAdminUser(user), user.sub);
    // Time is recorded at once, for any day inside the task's own dates: nothing waits for a manager.
    const when = loggedAt ? new Date(loggedAt) : new Date();
    const dayKey = when.toISOString().slice(0, 10);
    if (!this.isAdminUser(user)) {
      const first = task.startDate?.toISOString().slice(0, 10);
      const last = task.dueDate?.toISOString().slice(0, 10);
      if ((first && dayKey < first) || (last && dayKey > last && dayKey > new Date(await orgTodayUtcMidnight(this.prisma)).toISOString().slice(0, 10))) {
        throw new BadRequestException('Time can only be logged for a day inside its own task dates.');
      }
    }
    const totalBefore = await this.sumTimeLogMinutes(taskId);
    const log = await this.prisma.timeLog.create({ data: { taskId, userId: user.sub, minutes, note: note.trim(), loggedAt: loggedAt ? when : undefined } });
    await this.logActivity(taskId, user.sub, 'time_logged', { minutes, timeLogId: log.id, loggedOn: dayKey });
    const totalAfter = await this.sumTimeLogMinutes(taskId);
    await this.prisma.task.update({ where: { id: taskId }, data: { totalLoggedMinutes: totalAfter } });
    await this.notifyIfEffortBudgetCrossed(task, totalBefore, totalAfter);
    return { ...log, status: 'approved', applied: true };
  }

  /** Requests on one task: reviewers see all of them, everyone else only their own. */
  async listTimeRequests(user: AccessTokenPayload, taskId: string) {
    const task = await this.get(user, taskId);
    return this.prisma.taskTimeRequest.findMany({
      where: { taskId, ...(user.viewOnly || (await this.canReviewTask(user, task)) ? {} : { requesterId: user.sub }) },
      orderBy: { createdAt: 'desc' },
      include: this.timeRequestInclude,
      take: 100,
    });
  }

  /** Everything waiting for this person's decision, across tasks (for the Settings inbox). */
  async listPendingTimeRequests(user: AccessTokenPayload) {
    const where: Prisma.TaskTimeRequestWhereInput = { status: 'pending' };
    const taskWhere: Prisma.TaskWhereInput = { deletedAt: null };
    const managedForTime = this.managedDepartmentIds(user);
    if (managedForTime === null) {
      // every department
    } else if (managedForTime.length) {
      taskWhere.OR = [{ departmentId: { in: managedForTime } }, { createdById: user.sub, assigneeId: { not: user.sub } }];
    } else {
      taskWhere.createdById = user.sub;
      taskWhere.assigneeId = { not: user.sub };
    }
    where.task = taskWhere;
    return this.prisma.taskTimeRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { ...this.timeRequestInclude, task: { select: { id: true, title: true, parentTask: { select: { title: true, isGroup: true } } } } },
    });
  }

  async decideTimeRequest(user: AccessTokenPayload, requestId: string, decision: 'approved' | 'rejected', reviewerNote?: string) {
    const req = await this.prisma.taskTimeRequest.findUnique({ where: { id: requestId }, include: { task: true } });
    if (!req || req.task.deletedAt) throw new NotFoundException('Time request not found');
    assertDepartmentScope(user, req.task.departmentId, req.task.assigneeId);
    await assertMayOpen(this.prisma, user, req.task);
    if (!(await this.canReviewTask(user, req.task))) {
      throw new ForbiddenException('Only the person who assigned this task, or a manager, head or admin, can decide time requests.');
    }
    if (req.status !== 'pending' && !(req.status === 'rejected' && decision === 'approved' && this.isAdminUser(user))) throw new BadRequestException('This request has already been decided.');
    if (decision === 'rejected' && !reviewerNote?.trim()) {
      throw new BadRequestException('Add a short reason so the employee knows why it was declined.');
    }

    if (decision === 'approved') await this.assertLoggable(req.minutes, req.loggedAt?.toISOString(), true, req.requesterId);
    // Claim the request before anything is written: two reviewers pressing Approve together must not add the time twice.
    const claimed = await this.prisma.taskTimeRequest.updateMany({ where: { id: requestId, status: req.status }, data: { status: decision, reviewerId: user.sub, reviewerNote: reviewerNote?.trim() || null, decidedAt: new Date() } });
    if (claimed.count === 0) throw new BadRequestException('This request has already been decided.');

    if (decision === 'approved') {
      const totalBefore = await this.sumTimeLogMinutes(req.taskId);
      const log = await this.prisma.timeLog.create({
        data: { taskId: req.taskId, userId: req.requesterId, minutes: req.minutes, note: req.note, loggedAt: req.loggedAt },
      });
      await this.logActivity(req.taskId, user.sub, 'time_logged', { minutes: req.minutes, timeLogId: log.id, approvedRequestId: req.id });
      const totalAfter = await this.sumTimeLogMinutes(req.taskId);
      await this.prisma.task.update({ where: { id: req.taskId }, data: { totalLoggedMinutes: totalAfter } });
      await this.notifyIfEffortBudgetCrossed(req.task, totalBefore, totalAfter);
    }

    const updated = await this.prisma.taskTimeRequest.update({
      where: { id: requestId },
      data: { status: decision, reviewerId: user.sub, reviewerNote: reviewerNote?.trim() || null, decidedAt: new Date() },
      include: this.timeRequestInclude,
    });
    await this.logActivity(req.taskId, user.sub, 'time_request_decided', { decision, minutes: req.minutes, requestId });
    await this.notifications.tellManagerOfHeadDecision({ requesterId: req.requesterId, deciderId: user.sub, what: `${req.task.title} (time request)`, decision, taskId: req.taskId });
    if (req.requesterId !== user.sub) {
      await this.notifications.notify(req.requesterId, 'time_request_decided', {
        taskId: req.taskId,
        taskTitle: req.task.title,
        decision,
        minutes: req.minutes,
        comment: reviewerNote?.trim(),
      });
    }
    return updated;
  }

  private async sumTimeLogMinutes(taskId: string): Promise<number> {
    const agg = await this.prisma.timeLog.aggregate({ where: { taskId }, _sum: { minutes: true } });
    return agg._sum.minutes ?? 0;
  }

  /**
   * Fires once, the moment logged effort first crosses the effort budget (an earlier owner decision
   * §H3) — comparing totalBefore/totalAfter against the threshold, not just "is it over now",
   * so re-logging more time after already crossing doesn't notify again and again.
   * Notifies both the assigned employee and the person who created/assigned the task, and
   * stops a still-running timer so it can't silently keep accruing over budget.
   */
  private async notifyIfEffortBudgetCrossed(
    task: { id: string; title: string; assigneeId?: string | null; createdById?: string | null; estimateValue?: number | null; estimateUnit?: string | null; startDate?: Date | null; dueDate?: Date | null },
    totalBefore: number,
    totalAfter: number,
  ) {
    const budget = estimateTotalMinutes({
      value: task.estimateValue,
      unit: task.estimateUnit,
      startDate: task.startDate,
      dueDate: task.dueDate,
    });
    if (budget === null || budget <= 0) return;

    if (totalBefore <= budget && totalAfter > budget) {
      const liveTask = await this.prisma.task.findUnique({
        where: { id: task.id },
        select: { timerStartedAt: true, assigneeId: true, createdById: true },
      });
      if (liveTask?.timerStartedAt) {
        await this.bankRunningTimer(
          task.id,
          liveTask.assigneeId ?? liveTask.createdById,
          '[Auto-paused] Timer stopped automatically — estimated time exceeded.',
        );
      }

      const recipients = new Set<string>();
      if (task.assigneeId) recipients.add(task.assigneeId);
      if (task.createdById) recipients.add(task.createdById);

      for (const userId of recipients) {
        await this.notifications.notify(userId, 'effort_budget_exceeded', {
          taskId: task.id,
          taskTitle: task.title,
          estimateMinutes: budget,
          loggedMinutes: totalAfter,
        });
      }
    }
  }

  // --- v1.1: Approval workflows (docs/05-FEATURES.md §2.5) ---

  async listApprovalSteps(user: AccessTokenPayload, taskId: string) {
    await this.get(user, taskId);
    return this.prisma.approvalStep.findMany({ where: { taskId }, orderBy: { stepOrder: 'asc' } });
  }

  /**
   * Approve/reject a pending step. Anyone holding `approval.approve` within the task's
   * department scope can decide it (single-step chains for v1.1 — see ApprovalStep.stepOrder
   * for where multi-step sequencing would extend this; not built out further yet since the
   * doc doesn't specify how approver assignment per step should work beyond "configured by
   * Admins per workflow").
   */
  async decideApprovalStep(user: AccessTokenPayload, approvalStepId: string, decision: 'approved' | 'rejected', comment?: string) {
    if (!user.permissions.includes('approval.approve')) {
      throw new ForbiddenException('Missing required permission: approval.approve');
    }
    const step = await this.prisma.approvalStep.findUnique({
      where: { id: approvalStepId },
      include: { task: true, transition: true },
    });
    if (!step) throw new NotFoundException('Approval step not found');
    const reopening = step.status === 'rejected' && decision === 'approved' && this.isAdminUser(user);
    if (step.status !== 'pending' && !reopening) {
      throw new BadRequestException('This approval step has already been decided');
    }
    assertDepartmentScope(user, step.task.departmentId, step.task.assigneeId);
    await assertMayOpen(this.prisma, user, step.task);
    if (reopening && step.task.statusId !== step.transition.fromStatusId) {
      throw new BadRequestException('The task has moved on since this was declined, so the change can no longer be applied here.');
    }

    // claim it first: two approvers deciding together must not both move the task
    const claimed = await this.prisma.approvalStep.updateMany({ where: { id: approvalStepId, status: step.status }, data: { status: decision, approverId: user.sub, comment, decidedAt: new Date() } });
    if (claimed.count === 0) throw new BadRequestException('This approval step has already been decided');
    const updated = await this.prisma.approvalStep.findUniqueOrThrow({ where: { id: approvalStepId } });
    await this.logActivity(step.taskId, user.sub, 'approval_decided', { approvalStepId, decision });

    if (decision === 'approved') {
      await this.applyStatusChange(step.taskId, step.transition.toStatusId, user.sub);
    } else if (step.task.assigneeId) {
      await this.notifications.notify(step.task.assigneeId, 'status_changed', {
        taskId: step.taskId,
        taskTitle: step.task.title,
        approvalRejected: true,
      });
    }
    return updated;
  }

  private async nameOfPerson(id: string): Promise<string | undefined> {
    return (await this.prisma.user.findUnique({ where: { id }, select: { fullName: true } }))?.fullName;
  }

  private async notifyApprovers(departmentId: string, taskId: string, taskTitle: string, requesterName?: string) {
    const candidates = await this.prisma.userRole.findMany({
      where: { role: { permissions: { some: { permission: { key: 'approval.approve' } } } } },
      include: { role: true },
    });
    const approverIds = new Set(
      candidates
        .filter((ur) => ur.role.departmentId === null || ur.role.departmentId === departmentId || ur.departmentOverride === departmentId)
        .map((ur) => ur.userId),
    );
    for (const userId of approverIds) {
      await this.notifications.notify(userId, 'approval_requested', { taskId, taskTitle, requesterName });
    }
  }

  async activity(user: AccessTokenPayload, id: string) {
    await this.get(user, id);
    // a main task's history also holds the history of its subtasks, so the whole story of the work is in one place
    const subs = await this.prisma.task.findMany({ where: { parentTaskId: id }, select: { id: true } });
    const rows = await this.prisma.activityLogEntry.findMany({
      where: { taskId: { in: [id, ...subs.map((s) => s.id)] } },
      orderBy: { createdAt: 'desc' },
      take: 800,
      include: { actor: { select: { id: true, fullName: true } }, task: { select: { id: true, title: true } } },
    });
    return rows.map(({ task, ...r }) => (r.taskId !== id && task ? { ...r, subtask: { id: task.id, title: task.title } } : r));
  }

  async listComments(user: AccessTokenPayload, id: string) {
    await this.get(user, id);
    return this.prisma.taskComment.findMany({
      where: { taskId: id, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { author: { select: { id: true, fullName: true, email: true, avatarUrl: true } } },
    });
  }

  async addComment(user: AccessTokenPayload, id: string, body: string) {
    const task = await this.get(user, id);
    const comment = await this.prisma.taskComment.create({
      data: { taskId: id, authorId: user.sub, body },
      include: { author: { select: { id: true, fullName: true, email: true, avatarUrl: true } } },
    });
    await this.logActivity(id, user.sub, 'commented', { commentId: comment.id });

    // Mentioned people are notified once each — never the author mentioning themselves.
    const mentioned = (await this.extractMentionedUserIds(body)).filter((userId) => userId !== user.sub);
    for (const userId of mentioned) {
      await this.notifications.notify(userId, 'comment_mention', {
        taskId: id,
        taskTitle: task.title,
        byName: comment.author?.fullName,
      });
    }
    return comment;
  }

  private async extractMentionedUserIds(body: string): Promise<string[]> {
    const ids = new Set<string>();

    // Tiptap mention nodes rendered as HTML: <span data-type="mention" data-id="<uuid>">
    // We match just the UUID attr value so we don't need a full HTML parser.
    for (const m of body.matchAll(/data-id="([0-9a-f-]{36})"/gi)) {
      ids.add(m[1]);
    }

    // Legacy plain-text @email mentions — kept for backward compat with non-RTE comments.
    const emails = [...body.matchAll(/@([\w.+-]+@[\w.-]+\.\w+)/g)].map((m) => m[1]);
    if (emails.length) {
      const users = await this.prisma.user.findMany({ where: { email: { in: emails } } });
      for (const u of users) ids.add(u.id);
    }

    return [...ids];
  }


  private async resolveDefaultWorkflow(departmentId: string) {
    const deptSpecific = await this.prisma.workflowDefinition.findFirst({
      where: { departmentId, isActive: true },
    });
    if (deptSpecific) return deptSpecific;

    const orgDefault = await this.prisma.workflowDefinition.findFirst({
      where: { departmentId: null, isDefault: true, isActive: true },
    });
    if (!orgDefault) throw new BadRequestException('No default workflow is configured');
    return orgDefault;
  }

  private async resolveDefaultPriority(departmentId: string) {
    const deptSpecific = await this.prisma.priorityDefinition.findFirst({
      where: { departmentId, isDefault: true, isActive: true },
    });
    if (deptSpecific) return deptSpecific;

    const orgDefault = await this.prisma.priorityDefinition.findFirst({
      where: { departmentId: null, isDefault: true, isActive: true },
    });
    if (!orgDefault) throw new BadRequestException('No default priority is configured');
    return orgDefault;
  }

  private async activeCustomFieldDefinitions(departmentId: string) {
    return this.prisma.customFieldDefinition.findMany({
      where: { OR: [{ departmentId }, { departmentId: null }], isActive: true },
    });
  }

  /** True when a stored/submitted custom field value counts as "not filled in". */
  private isEmptyCustomValue(value: unknown): boolean {
    if (value === null || value === undefined) return true;
    if (typeof value === 'string') return value.trim() === '';
    if (Array.isArray(value)) return value.length === 0;
    return false;
  }

  /**
   * Checks submitted custom field values against their definitions (type, allowed options).
   * Unknown keys are ignored (matches the "extra fields ignored" convention) rather than failing.
   */
  private async validateCustomFieldValues(departmentId: string, values?: Record<string, unknown>) {
    if (!values) return;
    const byKey = new Map((await this.activeCustomFieldDefinitions(departmentId)).map((d) => [d.key, d]));
    const bad = (label: string, why: string) => {
      throw new BadRequestException(`Custom field "${label}" ${why}.`);
    };

    for (const [key, value] of Object.entries(values)) {
      const def = byKey.get(key);
      if (!def) continue;
      if (this.isEmptyCustomValue(value)) {
        if (def.isRequired) bad(def.label, 'is required');
        continue;
      }
      const options = Array.isArray(def.options) ? (def.options as unknown[]).map(String) : [];
      switch (def.fieldType) {
        case 'text':
          if (typeof value !== 'string') bad(def.label, 'must be text');
          break;
        case 'number':
          if (typeof value !== 'number' || !Number.isFinite(value)) bad(def.label, 'must be a number');
          break;
        case 'boolean':
          if (typeof value !== 'boolean') bad(def.label, 'must be true or false');
          break;
        case 'date':
          if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) bad(def.label, 'must be a valid date');
          break;
        case 'select':
          if (typeof value !== 'string' || (options.length > 0 && !options.includes(value))) bad(def.label, 'must be one of the allowed options');
          break;
        case 'multi_select':
          if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || (options.length > 0 && !options.includes(v)))) {
            bad(def.label, 'must only contain allowed options');
          }
          break;
        case 'user_reference':
          if (typeof value !== 'string') bad(def.label, 'must reference a user');
          break;
      }
    }
  }

  /** Required custom fields must be filled in before a task can be closed. */
  private async assertRequiredCustomFieldsFilled(taskId: string, departmentId: string) {
    const required = (await this.activeCustomFieldDefinitions(departmentId)).filter((d) => d.isRequired);
    if (required.length === 0) return;
    const stored = await this.prisma.taskCustomFieldValue.findMany({
      where: { taskId, fieldDefinitionId: { in: required.map((d) => d.id) } },
    });
    const filled = new Set(stored.filter((v) => !this.isEmptyCustomValue(v.value)).map((v) => v.fieldDefinitionId));
    const missing = required.filter((d) => !filled.has(d.id)).map((d) => d.label);
    if (missing.length > 0) {
      throw new BadRequestException(`Fill in the required field(s) before completing this task: ${missing.join(', ')}.`);
    }
  }

  private async upsertCustomFieldValues(
    taskId: string,
    departmentId: string,
    values: Record<string, unknown>,
  ) {
    const definitions = await this.activeCustomFieldDefinitions(departmentId);
    const byKey = new Map(definitions.map((d) => [d.key, d]));

    for (const [key, value] of Object.entries(values)) {
      const def = byKey.get(key);
      if (!def) continue; // unknown field for this department — ignore rather than 400, matches "extra fields ignored" convention
      await this.prisma.taskCustomFieldValue.upsert({
        where: { taskId_fieldDefinitionId: { taskId, fieldDefinitionId: def.id } },
        update: { value: value as Prisma.InputJsonValue },
        create: { taskId, fieldDefinitionId: def.id, value: value as Prisma.InputJsonValue },
      });
    }
  }

  async logActivity(taskId: string, actorId: string, action: string, metadata: Record<string, unknown>) {
    await this.prisma.activityLogEntry.create({
      data: { taskId, actorId, action, metadata: metadata as Prisma.InputJsonValue },
    });
  }

  /**
   * Bulk action on a set of tasks (plan §1.3) — reassign, transition, or soft-delete (archive).
   * Each task is processed independently: RBAC + department-scope are checked per task so partial
   * success is possible. The response reports how many succeeded and lists per-row errors.
   */
  async bulkAction(
    user: AccessTokenPayload,
    ids: string[],
    action: 'reassign' | 'transition' | 'archive' | 'delete',
    payload: { assignee_id?: string | null; status_id?: string; finished_on?: string; finished_time?: string; finished_now?: boolean },
  ) {
    const results: { id: string; ok: boolean; error?: string }[] = [];

    for (const id of ids) {
      try {
        if (action === 'reassign') {
          await this.assign(user, id, payload.assignee_id ?? null);
        } else if (action === 'transition') {
          if (!payload.status_id) throw new BadRequestException('status_id required for transition');
          await this.transition(user, id, payload.status_id, undefined, undefined, { finishedOn: payload.finished_on, finishedTime: payload.finished_time, finishedNow: payload.finished_now, ask: true });
        } else if (action === 'delete') {
          // Same rule as the single-task delete: only managers / heads / admins; employees send a request instead.
          await this.permanentDelete(user, id, (payload as { keep_marks?: boolean }).keep_marks === true);
        } else if (action === 'archive') {
          const task = await this.prisma.task.findUnique({ where: { id } });
          if (!task) throw new NotFoundException('Task not found');
          assertDepartmentScope(user, task.departmentId, task.assigneeId);
          await assertMayOpen(this.prisma, user, task);
          const canManage = await this.canDirectlyManageTask(user, task);
          if (!canManage) {
            throw new ForbiddenException('Only managers and in-charge roles can directly archive tasks.');
          }
          await this.stopTimerBySystem(id, 'Auto-logged: task archived');
          await this.prisma.task.update({ where: { id }, data: { deletedAt: new Date() } });
          await this.logActivity(id, user.sub, 'archived', { bulk: true });
        }
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }

    const succeeded = results.filter((r) => r.ok).length;
    return { succeeded, failed: results.length - succeeded, results };
  }
}

