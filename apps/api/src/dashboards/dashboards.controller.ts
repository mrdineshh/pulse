import { minutesAgainstPlan } from '../common/team.util';
import { ScorecardsService } from '../scorecards/scorecards.service';
import { NOT_A_SUBTASK } from '../common/subtask.util';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { estimateTotalMinutes, countedFinishDay } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { assertDepartmentScope } from '../common/scope.util';
import { orgTodayUtcMidnight, weekEndMs } from '../common/time.util';
import { holdSpans } from '../common/hold-spans';
import { TaskStatsService } from '../stats/task-stats.service';
import { RbacService } from '../rbac/rbac.service';
import { AccessService } from '../common/access.service';
import { HolidayCalendarsService } from '../holiday-calendars/holiday-calendars.service';
import { effectiveDueDate, isOverdueOnBusinessDay } from '../common/business-days.util';
import { getOrgHolidays } from '@taskapp/shared-types';
import { doingWhere } from '../common/team.util';

/** Basic v1 dashboards (docs/05-FEATURES.md §1.6) — precursors to the full v1.2 reporting engine. */
/**
 * Work waiting for review is other people's work. The exception is your own work when nobody above you could sign it off:
 * Admin and Management (organisation-wide), and a Head of Department in their own department.
 */
function ownWorkRule(user: AccessTokenPayload) {
  return {
    OR: [
      { assigneeId: { not: user.sub } },
      ...(user.hasOrgWideRole && user.permissions.includes('task.delete') ? [{ id: { not: '' } }] : []),
      ...(user.permissions.includes('task.delete') ? [{ department: { headUserId: user.sub } }] : []),
    ],
  };
}

@ApiTags('dashboards')
@Controller('dashboards')
export class DashboardsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: TaskStatsService,
    private readonly rbac: RbacService,
    private readonly holidayCalendars: HolidayCalendarsService,
    private readonly scorecards?: ScorecardsService,
  ) {}

  /**
   * Tasks sent for review that this person can approve — a small, cheap list for the header's
   * review queue (the assigner, the assignee's manager, the department head, or an Admin).
   */
  @Get('review-queue')
  @RequirePermission('task.view')
  async reviewQueue(@CurrentUser() user: AccessTokenPayload) {
    const isAdmin = user.hasOrgWideRole && user.permissions.includes('task.delete');
    const scope = isAdmin
      ? {}
      : {
          OR: [
            { createdById: user.sub },
            ...(user.permissions.includes('task.delete')
              ? [{ assignee: { managerId: user.sub } }, { department: { headUserId: user.sub } }]
              : []),
          ],
        };
    const tasks = await this.prisma.task.findMany({
      where: { deletedAt: null, status: { isReviewStatus: true }, AND: [ownWorkRule(user)], ...scope },
      select: {
        id: true,
        title: true,
        updatedAt: true,
        parentTask: { select: { title: true, isGroup: true } },
        assignee: { select: { fullName: true } },
        priority: { select: { label: true, color: true } },
      },
      orderBy: { updatedAt: 'asc' },
      take: 25,
    });
    return tasks.map((t) => ({
      id: t.id,
      title: t.title,
      // a subtask is reviewed on its own, but is shown with the task it belongs to
      parent_title: t.parentTask && !t.parentTask.isGroup ? t.parentTask.title : null,
      assignee_name: t.assignee?.fullName ?? null,
      priority: t.priority?.label ?? null,
      priority_color: t.priority?.color ?? null,
      submitted_at: t.updatedAt.toISOString(),
    }));
  }

  @Get('personal')
  @RequirePermission('task.view')
  async personal(@CurrentUser() user: AccessTokenPayload) {
    const today = new Date(await orgTodayUtcMidnight(this.prisma));
    const weekEnd = new Date(weekEndMs(today.getTime()));
    // a person's work: their own tasks and the group projects they are on
    const base = { deletedAt: null as null, AND: [NOT_A_SUBTASK, doingWhere(user.sub)] };
    const open = { category: { in: ['todo' as const, 'in_progress' as const] } };

    // Work waiting for THIS person to approve: tasks they assigned, their reports' tasks, their
    // department's tasks (Head of Department) — or everything, for an Admin.
    const isAdmin = user.hasOrgWideRole && user.permissions.includes('task.delete');
    const reviewScope = isAdmin
      ? {}
      : {
          OR: [
            { createdById: user.sub },
            ...(user.permissions.includes('task.delete')
              ? [{ assignee: { managerId: user.sub } }, { department: { headUserId: user.sub } }]
              : []),
          ],
        };

    const [openTasks, dueThisWeek, recentlyCompleted, stats, toReview] = await Promise.all([
      this.prisma.task.findMany({
        where: { ...base, status: open },
        include: {
          status: true,
          priority: true,
          onHoldReason: { select: { id: true, label: true } },
          timeLogs: { select: { minutes: true } },
          subtasks: { where: { deletedAt: null }, select: { id: true, title: true, workflowId: true, status: { select: { category: true, requiresHoldReason: true, isReviewStatus: true } } } },
        },
        orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      }),
      // A task due today counts as due this week (compare against the org-local day, not "now").
      // (the end date counts the working days a task waited On Hold, so the stored date is looked at a little wider and judged below)
      this.prisma.task.findMany({ where: { ...base, dueDate: { gte: new Date(today.getTime() - 60 * 86_400_000), lte: weekEnd }, status: open }, select: { dueDate: true, heldDays: true } }),
      // tasks AND subtasks this person finished (a subtask is finished work too)
      this.prisma.task.findMany({
        where: { AND: [doingWhere(user.sub)], deletedAt: null, isGroup: false, status: { category: 'done' } },
        include: { parentTask: { select: { title: true, isGroup: true } } },
        orderBy: { completedAt: 'desc' },
        take: 12,
      }),
      this.stats.computeOpenTaskStats({ AND: [NOT_A_SUBTASK, doingWhere(user.sub)] }),
      this.prisma.task.findMany({
        where: {
          deletedAt: null,
          status: { isReviewStatus: true },
          AND: [ownWorkRule(user)],
          ...reviewScope,
        },
        include: { status: true, priority: true, assignee: { select: { id: true, fullName: true } } },
        orderBy: { updatedAt: 'asc' },
        take: 25,
      }),
    ]);

    // calls this person logged (up to today)
    const finishedCalls = await this.prisma.customerCall.findMany({
      where: { ownerId: user.sub, deletedAt: null, callDate: { lte: today } },
      orderBy: [{ callDate: 'desc' }, { createdAt: 'desc' }],
      take: 12,
      select: { id: true, customerName: true, callDate: true, durationMinutes: true, createdAt: true },
    });
    // One list of finished work: tasks, subtasks and calls, newest first. Someone who has finished a lot sees 5, otherwise 3.
    const finishedItems = [
      ...recentlyCompleted.map((t: any) => ({
        ...t,
        kind: t.parentTaskId && t.parentTask && !t.parentTask.isGroup ? ('subtask' as const) : ('task' as const),
        parent_title: t.parentTask && !t.parentTask.isGroup ? t.parentTask.title : null,
        parentTask: undefined,
        finished_at: (t.completedAt ?? t.updatedAt).toISOString(),
      })),
      ...finishedCalls.map((c) => ({
        id: c.id,
        kind: 'call' as const,
        title: c.customerName,
        parent_title: null,
        duration_minutes: c.durationMinutes,
        call_date: c.callDate.toISOString().slice(0, 10),
        finished_at: new Date(c.callDate.getTime() + 12 * 60 * 60 * 1000).toISOString(),
      })),
    ].sort((x, y) => (x.finished_at < y.finished_at ? 1 : -1));
    const finishedShown = finishedItems.slice(0, finishedItems.length >= 10 ? 6 : 3);

    // an hours-per-day task also counts planned hours without the clock (past days of work entered late)
    const planned = this.scorecards ? await this.scorecards.plannedHourTotals(openTasks) : new Map<string, number>();
    // on a group project the clock shown is the person's own
    const myClocks = new Map((await this.prisma.taskCollaborator.findMany({ where: { userId: user.sub, status: 'accepted', taskId: { in: openTasks.filter((t) => t.workMode === 'group').map((t) => t.id) } }, select: { taskId: true, timerStartedAt: true } })).map((r) => [r.taskId, r.timerStartedAt]));
    // the week calendar: when each open task was On Hold, and tasks finished lately (they ran on the past days it shows)
    const [history, holdStatuses, calendarDone] = await Promise.all([
      this.prisma.activityLogEntry.findMany({ where: { taskId: { in: openTasks.map((t) => t.id) }, action: 'status_changed' }, orderBy: { createdAt: 'asc' }, select: { taskId: true, createdAt: true, metadata: true } }),
      this.prisma.workflowStatus.findMany({ where: { requiresHoldReason: true }, select: { id: true } }),
      this.prisma.task.findMany({
        where: { ...base, status: { category: 'done' }, completedAt: { gte: new Date(today.getTime() - 60 * 86_400_000) } },
        select: { id: true, title: true, startDate: true, createdAt: true, completedAt: true, status: { select: { category: true } } },
      }),
    ]);
    const holdIds = new Set(holdStatuses.map((s) => s.id));
    const mappedOpenTasks = openTasks.map(({ timeLogs, subtasks, ...row }) => {
      const t = row.workMode === 'group' ? { ...row, timerStartedAt: myClocks.get(row.id) ?? null } : row;
      const sumMins = timeLogs.reduce((sum, l) => sum + l.minutes, 0) + (planned.get(t.id) ?? 0);
      return {
        ...t,
        // a subtask is part of its task, not a task of its own: show it as progress inside the task
        subtask_count: subtasks.filter((x) => x.status.category !== 'cancelled').length,
        subtask_done_count: subtasks.filter((x) => x.status.category === 'done').length,
        running_subtasks: subtasks.filter((x) => x.status.category === 'in_progress' && !x.status.requiresHoldReason && !x.status.isReviewStatus).map((x) => ({ id: x.id, title: x.title, workflow_id: x.workflowId })),
        running_subtask_count: subtasks.filter((x) => x.status.category === 'in_progress' && !x.status.requiresHoldReason && !x.status.isReviewStatus).length,
        timerStartedAt: t.timerStartedAt,
        timer_started_at: t.timerStartedAt ? t.timerStartedAt.toISOString() : null,
        totalLoggedMinutes: sumMins,
        total_logged_minutes: sumMins,
        held_spans: holdSpans(history.filter((h) => h.taskId === t.id), holdIds, t.onHoldSince, !!t.status.requiresHoldReason),
        effective_due_date: t.dueDate ? effectiveDueDate(t.dueDate, t.heldDays, getOrgHolidays()).toISOString() : null,
        estimate_minutes: estimateTotalMinutes({
          value: t.estimateValue,
          unit: t.estimateUnit,
          startDate: t.startDate,
          dueDate: t.dueDate,
        }),
      };
    });

    // Overdue and over-budget are independent metrics, never
    // merged — a task can appear in both counts.
    // Progress is counted in pieces of work: every task and every subtask is one piece (a task with subtasks is its subtasks and itself, so it is only
    // 100% when the task is finished too). Open pieces now against pieces finished this month (the organisation's month).
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    // (the month begins at midnight in India, and a finish just after midnight belongs to that day there)
    const monthBegins = new Date(monthStart.getTime() - 330 * 60_000);
    const indiaDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    const piece = { AND: [doingWhere(user.sub)], deletedAt: null as null, isGroup: false };
    const [openPieces, completed] = await Promise.all([
      this.prisma.task.count({ where: { ...piece, status: { category: { in: ['todo', 'in_progress'] } } } }),
      this.prisma.task.findMany({ where: { ...piece, status: { category: 'done' }, completedAt: { gte: monthBegins } }, select: { completedAt: true, dueDate: true, heldDays: true } }),
    ]);
    // a task completed this month whose end date was in an earlier month belongs to that month (as on the scorecard)
    const monthKey = monthStart.toISOString().slice(0, 7);
    const donePieces = completed.filter((t) => countedFinishDay(indiaDay(t.completedAt!), t.dueDate ? effectiveDueDate(t.dueDate, t.heldDays, getOrgHolidays()).toISOString().slice(0, 10) : null).slice(0, 7) >= monthKey).length;
    const progress = { open_pieces: openPieces, done_pieces: donePieces, percent: openPieces + donePieces > 0 ? Math.round((donePieces / (openPieces + donePieces)) * 100) : 0 };

    return {
      progress,
      open_tasks: mappedOpenTasks,
      overdue_count: stats.overdue_count,
      over_budget_count: stats.over_budget_count,
      due_this_week_count: dueThisWeek.filter((x) => x.dueDate && (() => { const e = effectiveDueDate(x.dueDate, x.heldDays, getOrgHolidays()).getTime(); return e >= today.getTime() && e <= weekEnd.getTime(); })()).length,
      recently_completed: finishedShown,
      calendar_done: calendarDone,
      to_review: toReview,
    };
  }

  /** Live department rollup (no stale cache): status mix, overdue / over-budget, per-assignee load. */
  @Get('department')
  @RequirePermission('task.view')
  async department(@CurrentUser() user: AccessTokenPayload, @Query('department_id') departmentId: string) {
    assertDepartmentScope(user, departmentId);

    const [byStatus, byAssignee, stats, recentlyCreated] = await Promise.all([
      this.prisma.task.groupBy({ by: ['statusId'], where: { departmentId, deletedAt: null, isGroup: false, AND: [NOT_A_SUBTASK] }, _count: true }),
      this.prisma.task.groupBy({
        by: ['assigneeId'],
        where: { departmentId, deletedAt: null, isGroup: false, AND: [NOT_A_SUBTASK], status: { category: { in: ['todo', 'in_progress'] } } },
        _count: true,
      }),
      this.stats.computeOpenTaskStats({ departmentId }),
      this.prisma.task.findMany({ where: { departmentId, deletedAt: null, isGroup: false, AND: [NOT_A_SUBTASK] }, orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);

    return {
      counts_by_status: byStatus.map((r) => ({ status_id: r.statusId, count: r._count })),
      overdue_count: stats.overdue_count,
      over_budget_count: stats.over_budget_count,
      workload_by_assignee: await this.withProjectMembers(departmentId, byAssignee.map((r) => ({ assignee_id: r.assigneeId, count: r._count }))),
      recently_created: recentlyCreated,
    };
  }

  /**
   * Role-adaptive team view — the same endpoint returns a
   * different shape depending on the caller's *active role*: a Manager sees only their explicit
   * direct reports, a Head sees their whole department broken down by Manager, and
   * Management/Admin see an org-wide summary (or one department's detail when `department_id`
   * is passed). The mobile app's Team tab consumes this.
   */
  @Get('team')
  @RequirePermission('task.view')
  async team(@CurrentUser() user: AccessTokenPayload, @Query('department_id') departmentId?: string) {
    const activeRole = await this.rbac.resolveActiveRoleName(user.sub);

    if (activeRole === 'Manager') {
      const reports = await this.prisma.user.findMany({
        where: { managerId: user.sub, isActive: true },
        select: { id: true, fullName: true },
      });
      return { scope: 'manager', members: reports, ...(await this.statusBreakdown(reports.map((r) => r.id))) };
    }

    if (activeRole === 'Head') {
      let department = await this.prisma.department.findFirst({ where: { headUserId: user.sub } });
      if (!department && user.departmentIds[0]) {
        department = await this.prisma.department.findUnique({ where: { id: user.departmentIds[0] } });
      }
      if (!department) return { scope: 'none' };
      return this.departmentBreakdown(department.id, department.name);
    }

    if (activeRole === 'Management' || activeRole === 'Admin' || activeRole === 'Viewer') {
      if (departmentId) {
        const department = await this.prisma.department.findUniqueOrThrow({ where: { id: departmentId } });
        return this.departmentBreakdown(department.id, department.name);
      }
      const departments = await this.prisma.department.findMany({ where: { isActive: true } });
      const summaries = await Promise.all(
        departments.map(async (dept) => {
          const members = await this.prisma.user.findMany({ where: { isActive: true, roles: { none: { role: { name: 'Viewer' } } }, ...AccessService.memberOf(dept.id) }, select: { id: true } });
          return { department_id: dept.id, department_name: dept.name, member_count: members.length, ...(await this.statusBreakdown(members.map((m) => m.id))) };
        }),
      );
      return { scope: 'org', departments: summaries };
    }

    // Employee (or no resolvable role) — no team to show.
    return { scope: 'none' };
  }

  private async departmentBreakdown(departmentId: string, departmentName: string) {
    const members = await this.prisma.user.findMany({
      where: { isActive: true, ...AccessService.memberOf(departmentId) },
      select: { id: true, fullName: true, managerId: true },
    });
    const deptStats = await this.statusBreakdown(members.map((m) => m.id));

    // "Filtered by managers" (§G1) — group the department's members under whichever of them is
    // referenced as someone else's managerId.
    const managerIds = [...new Set(members.map((m) => m.managerId).filter((id): id is string => !!id))];
    const byManager = await Promise.all(
      members
        .filter((m) => managerIds.includes(m.id))
        .map(async (manager) => {
          const reports = members.filter((m) => m.managerId === manager.id);
          return {
            manager_id: manager.id,
            manager_name: manager.fullName,
            member_count: reports.length,
            ...(await this.statusBreakdown(reports.map((r) => r.id))),
          };
        }),
    );

    return { scope: 'department', department_id: departmentId, department_name: departmentName, members, by_manager: byManager, ...deptStats };
  }

  /** Open-task status mix + overdue / over-budget for a set of assignees. */
  /** Each open group project also counts for the people on it besides its owner. */
  private async withProjectMembers(departmentId: string, rows: { assignee_id: string | null; count: number }[]) {
    const projects = await this.prisma.task.findMany({
      where: { departmentId, deletedAt: null, workMode: 'group', AND: [NOT_A_SUBTASK], status: { category: { in: ['todo', 'in_progress'] } } },
      select: { assigneeId: true, collaborators: { where: { status: 'accepted' }, select: { userId: true } } },
    });
    const out = new Map(rows.map((r) => [r.assignee_id, r.count]));
    for (const t of projects) for (const c of t.collaborators) if (c.userId !== t.assigneeId) out.set(c.userId, (out.get(c.userId) ?? 0) + 1);
    return [...out].map(([assignee_id, count]) => ({ assignee_id, count }));
  }

  private async statusBreakdown(assigneeIds: string[]) {
    if (assigneeIds.length === 0) {
      return { counts_by_status: [], overdue_count: 0, over_budget_count: 0, open_count: 0 };
    }
    const tasks = await this.prisma.task.findMany({
      where: { deletedAt: null, AND: [NOT_A_SUBTASK, doingWhere({ in: assigneeIds })], status: { category: { in: ['todo', 'in_progress'] } } },
      select: {
        onHoldSince: true,
        overdueWaived: true,
        heldDays: true,
        graceDays: true,
        subtaskChangeRequests: { where: { status: 'pending' }, select: { id: true }, take: 1 },
        dueDate: true,
        startDate: true,
        estimateValue: true,
        estimateUnit: true,
        status: { select: { id: true, label: true, color: true, isReviewStatus: true } },
        timeLogs: { select: { minutes: true, userId: true } },
        workMode: true,
        assignee: { select: { workCountry: true, workState: true } },
      },
    });

    const now = new Date();
    const holidayCache = new Map<string, ReadonlySet<string>>();
    const statusCounts = new Map<string, { label: string; color: string | null; count: number }>();
    let overdue = 0;
    let overBudget = 0;

    for (const task of tasks) {
      const entry = statusCounts.get(task.status.id) ?? { label: task.status.label, color: task.status.color, count: 0 };
      entry.count++;
      statusCounts.set(task.status.id, entry);

      const budget = estimateTotalMinutes({ value: task.estimateValue, unit: task.estimateUnit, startDate: task.startDate, dueDate: task.dueDate });
      if (budget !== null && minutesAgainstPlan(task) > budget) overBudget++;

      // waiting for review or for an answer to a request for more time is never the person's doing
      if (task.dueDate && task.assignee && !task.onHoldSince && !task.overdueWaived && !task.status.isReviewStatus && task.subtaskChangeRequests.length === 0) {
        const key = `${task.assignee.workCountry}::${task.assignee.workState}`;
        if (!holidayCache.has(key)) {
          holidayCache.set(key, await this.holidayCalendars.getHolidayDateKeys(task.assignee.workCountry, task.assignee.workState));
        }
        if (isOverdueOnBusinessDay(effectiveDueDate(task.dueDate, task.heldDays, holidayCache.get(key)!), now, holidayCache.get(key)!, task.graceDays)) overdue++;
      }
    }

    return {
      counts_by_status: [...statusCounts.entries()].map(([statusId, v]) => ({ status_id: statusId, ...v })),
      overdue_count: overdue,
      over_budget_count: overBudget,
      open_count: tasks.length,
    };
  }
}
