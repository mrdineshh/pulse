import { effectiveDueDate } from '../common/business-days.util';
import { getOrgHolidays } from '@taskapp/shared-types';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload } from '../auth/auth.service';
import { can, seesEveryone } from '../common/permissions.util';
import { grantCoversPerson } from '../common/access-grants.util';
import { HolidayCalendarsService } from '../holiday-calendars/holiday-calendars.service';
import { ScorecardsService } from '../scorecards/scorecards.service';
import { isBusinessDay, isHalfDay } from '../common/business-days.util';
import { getOrgTimezone, WORKING_HOURS_TEXT } from '../common/time.util';
import { WORK_DAY_MINUTES, estimateTotalMinutes, hoursText } from '@taskapp/shared-types';
import { workedMinutesByDay } from '../tasks/worked-time';
import { isGroupProject, stayCovers, staysOf } from '../common/team.util';
import { countedFinishDay } from '@taskapp/shared-types';

const MAX_DAYS = 400;

type Source = 'clock' | 'status' | 'planned';

export interface DayTask {
  task_id: string;
  title: string;
  parent_id: string | null;
  parent_title: string | null;
  status_label: string;
  status_category: string;
  unit: 'hours' | 'days' | null;
  minutes: number;
  sessions: { id: string; minutes: number; note: string | null; logged_at: string }[];
  source: Source;
  note: string | null;
  /** How much of the day the task was In Progress: 0.5 for one half (morning or afternoon), 1 for the whole day. */
  fraction?: number;
}

/**
 * One person's timesheet, day by day: which tasks they worked on each day, the hours on the clock, the calls they took,
 * and the score those earn. A task planned in days has no clock, so the days it was in progress are shown instead
 * (taken from its status history), which is why "no time logged" no longer hides the work of day-based tasks.
 */
@Injectable()
export class TimesheetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly holidays: HolidayCalendarsService,
    private readonly scorecards: ScorecardsService,
  ) {}

  /**
   * For a list of people: the hours they work on a task in a day, and in a day in all, on average over the days of the period they worked (today, a part-day, is left out unless it is the only day).
   * Taken from the same day by day hours as the scorecard (ScorecardsService.workedHours); calls are not part of it. People the asker may not
   * open are left out.
   */
  async averages(actor: AccessTokenPayload, userIds: string[], fromKey: string, toKey: string) {
    const key = /^\d{4}-\d{2}-\d{2}$/;
    const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: await getOrgTimezone(this.prisma), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const to = key.test(toKey) && toKey < todayKey ? toKey : todayKey;
    const from = key.test(fromKey) ? fromKey : '2000-01-01';
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds.slice(0, 200) } },
      select: { id: true, primaryDepartmentId: true, roles: { select: { role: { select: { name: true } } } }, primaryDepartment: { select: { headUserId: true } } },
    });
    const actorIsSenior = can(actor, 'role.manage') || actor.hasOrgWideRole || (await this.prisma.department.count({ where: { headUserId: actor.sub } })) > 0;
    const allowed: typeof users = [];
    for (const u of users) {
      if (actor.sub !== u.id) {
        if (!can(actor, 'task.delete', u.primaryDepartmentId) && !seesEveryone(actor) && !(await grantCoversPerson(this.prisma, actor, 'timesheet', u.id))) continue;
        const names = new Set(u.roles.map((r) => r.role.name));
        const senior = names.has('Head') || names.has('Admin') || names.has('Management') || u.primaryDepartment?.headUserId === u.id;
        if (senior && !actorIsSenior) continue;
      }
      allowed.push(u);
    }
    const byDept = new Map<string, Awaited<ReturnType<ScorecardsService['workedHours']>>>();
    const out: { user_id: string; per_task_day_minutes: number; per_day_minutes: number; days_worked: number }[] = [];
    for (const u of allowed) {
      const dept = u.primaryDepartmentId;
      if (!dept) continue;
      if (!byDept.has(dept)) byDept.set(dept, await this.scorecards.workedHours(dept));
      const perDay = new Map<string, { hours: number; tasks: number }>();
      for (const people of byDept.get(dept)!.values()) {
        for (const [day, h] of people.get(u.id) ?? []) {
          if (day < from || day > to || h <= 0) continue;
          const cur = perDay.get(day) ?? { hours: 0, tasks: 0 };
          cur.hours += h;
          cur.tasks += 1;
          perDay.set(day, cur);
        }
      }
      // today is only part of a day: it is left out of the averages unless it is the only day (the Timesheet page does the same)
      const all = [...perDay.entries()];
      const full = all.filter(([day]) => day !== todayKey);
      const basis = full.length ? full : all;
      const hours = basis.reduce((s, [, v]) => s + v.hours, 0);
      const taskDays = basis.reduce((s, [, v]) => s + v.tasks, 0);
      out.push({ user_id: u.id, per_task_day_minutes: taskDays ? Math.round((hours * 60) / taskDays) : 0, per_day_minutes: basis.length ? Math.round((hours * 60) / basis.length) : 0, days_worked: basis.length });
    }
    return out;
  }

  /**
   * The team page: for each person asked about, the hours on tasks and on calls and both together, the days worked, the hours a day, and
   * the tasks that took the most and the least time. Every figure is taken from the same work-out as that person's own timesheet (forUser), so the
   * two pages can never disagree; the department's day by day hours are worked out once, not once per person. People the asker may not open are
   * left out. An open-ended period ("all time") is the last 400 days.
   */
  async team(actor: AccessTokenPayload, userIds: string[], fromKey: string, toKey: string) {
    const key = /^\d{4}-\d{2}-\d{2}$/;
    const tz = await getOrgTimezone(this.prisma);
    const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    const todayKey = dayOf(new Date());
    const to = key.test(toKey) ? toKey : todayKey;
    const earliest = dayOf(new Date(Date.now() - (MAX_DAYS - 1) * 86_400_000));
    const from = key.test(fromKey) && fromKey >= earliest ? fromKey : earliest;
    if (from > to) return { from, to, today: todayKey, people: [] };

    const ids = [...new Set(userIds)].slice(0, 200);
    const owners = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, primaryDepartmentId: true } });
    const usedByDept = new Map<string, ReturnType<ScorecardsService['workedHours']>>();
    for (const d of new Set(owners.map((o) => o.primaryDepartmentId).filter((x): x is string => !!x))) usedByDept.set(d, this.scorecards.workedHours(d));
    const usedOf = (dept: string) => usedByDept.get(dept) ?? this.scorecards.workedHours(dept);

    const people: {
      user_id: string; name: string; email: string; department_name: string | null;
      task_minutes: number; call_minutes: number; calls: number; total_minutes: number;
      days_worked: number; per_day_minutes: number; per_day_days: number; per_day_counts_today: boolean;
      busiest_day: { date: string; minutes: number } | null;
      tasks: { task_id: string; title: string; parent_title: string | null; status_label: string; minutes: number; days: number; marks_month: string | null; marks_elsewhere: boolean }[];
    }[] = [];

    const work = ids.filter((id) => owners.some((o) => o.id === id));
    let next = 0;
    const runOne = async () => {
      while (next < work.length) {
        const id = work[next++];
        try {
          const t = await this.forUser(actor, id, from, to, { skipScore: true, usedOf });
          const worked = t.days.filter((d) => d.logged_minutes > 0);
          // today is only part of a day: it is left out of the average unless it is the only day
          const full = worked.filter((d) => d.date !== todayKey);
          const basis = full.length ? full : worked;
          const perDay = basis.length ? Math.round(basis.reduce((s, d) => s + d.logged_minutes, 0) / basis.length) : 0;
          const busiest = [...worked].sort((a, b) => b.logged_minutes - a.logged_minutes || a.date.localeCompare(b.date))[0];
          const tasks = t.tasks.filter((x) => x.minutes > 0).map((x) => {
            // the marks of a task belong to the month it finishes (or is due to finish): when that is outside the period, say so
            const endKey = (x.effective_due_date ?? x.due_date) ? new Date((x.effective_due_date ?? x.due_date) as Date).toISOString().slice(0, 10) : null;
            const marksDay = x.status_category === 'done' && x.completed_at ? countedFinishDay(dayOf(new Date(x.completed_at)), endKey) : endKey;
            return {
              task_id: x.task_id, title: x.title, parent_title: x.parent_title, status_label: x.status_label, minutes: x.minutes, days: Math.round(x.days_worked * 10) / 10,
              marks_month: marksDay ? marksDay.slice(0, 7) : null,
              marks_elsewhere: !!marksDay && (marksDay.slice(0, 7) < from.slice(0, 7) || marksDay.slice(0, 7) > to.slice(0, 7)),
            };
          }).sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title));
          people.push({
            user_id: t.user.id, name: t.user.name, email: t.user.email, department_name: t.user.department_name,
            task_minutes: t.totals.logged_minutes, call_minutes: t.totals.call_minutes, calls: t.totals.calls, total_minutes: t.totals.logged_minutes + t.totals.call_minutes,
            days_worked: worked.length, per_day_minutes: perDay, per_day_days: basis.length, per_day_counts_today: !full.length && worked.length > 0,
            busiest_day: busiest ? { date: busiest.date, minutes: busiest.logged_minutes } : null,
            tasks,
          });
        } catch {
          /* a person the asker may not open, or one whose figures could not be worked out, is left out */
        }
      }
    };
    await Promise.all([runOne(), runOne(), runOne()]);
    return { from, to, today: todayKey, people };
  }

  async forUser(actor: AccessTokenPayload, userId: string, fromKey: string, toKey: string, opts: { skipScore?: boolean; usedOf?: (departmentId: string) => ReturnType<ScorecardsService['workedHours']> } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromKey) || !/^\d{4}-\d{2}-\d{2}$/.test(toKey)) throw new BadRequestException('from and to must be dates (YYYY-MM-DD).');
    if (fromKey > toKey) throw new BadRequestException('from must not be after to.');
    const span = (Date.parse(toKey) - Date.parse(fromKey)) / 86_400_000 + 1;
    if (span > MAX_DAYS) throw new BadRequestException(`Choose a period of at most ${MAX_DAYS} days.`);

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, fullName: true, email: true, primaryDepartmentId: true, workCountry: true, workState: true, primaryDepartment: { select: { name: true } } },
    });
    if (!user) throw new NotFoundException('User not found');
    // everyone can open their own timesheet; managers and above can open the people in their scope
    if (actor.sub !== user.id && !can(actor, 'task.delete', user.primaryDepartmentId) && !seesEveryone(actor) && !(await grantCoversPerson(this.prisma, actor, 'timesheet', user.id))) {
      throw new ForbiddenException('You can only view your own timesheet.');
    }
    // A Head has more access than a Manager: a Manager (or an employee with the timesheet shared) cannot open the timesheet of a Head, an admin or
    // Management. Only a Head of that department, an admin or Management can.
    if (actor.sub !== user.id) {
      const target = await this.prisma.user.findUnique({ where: { id: user.id }, select: { roles: { select: { role: { select: { name: true } } } }, primaryDepartment: { select: { headUserId: true } } } });
      const names = new Set((target?.roles ?? []).map((r) => r.role.name));
      const targetIsSenior = names.has('Head') || names.has('Admin') || names.has('Management') || target?.primaryDepartment?.headUserId === user.id;
      const actorIsSenior = can(actor, 'role.manage') || actor.hasOrgWideRole || (await this.prisma.department.count({ where: { headUserId: actor.sub } })) > 0;
      if (targetIsSenior && !actorIsSenior) throw new ForbiddenException('Only a Head of department, an admin or Management can open this timesheet.');
    }
    const canEdit = can(actor, 'task.delete', user.primaryDepartmentId);
    const isAdmin = can(actor, 'role.manage');

    const tz = await getOrgTimezone(this.prisma);
    const dayKeyOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    const holidays = await this.holidays.getHolidayDateKeys(user.workCountry, user.workState);
    const todayKey = dayKeyOf(new Date());
    const lastKey = toKey < todayKey ? toKey : todayKey;

    // every calendar day of the period
    const dayKeys: string[] = [];
    for (let c = new Date(`${fromKey}T00:00:00Z`); c.toISOString().slice(0, 10) <= toKey; c.setUTCDate(c.getUTCDate() + 1)) dayKeys.push(c.toISOString().slice(0, 10));

    const rangeStart = new Date(`${fromKey}T00:00:00Z`);
    const rangeEnd = new Date(`${toKey}T23:59:59.999Z`);
    // time logs are stamped with real instants; widen by a day each side and bucket by the organisation's calendar day
    const logFrom = new Date(rangeStart.getTime() - 86_400_000);
    const logTo = new Date(rangeEnd.getTime() + 86_400_000);

    // the hours used and the score are worked out while the tasks are read below (not one after the other)
    const usedByPromise = user.primaryDepartmentId ? (opts.usedOf ?? ((d: string) => this.scorecards.workedHours(d)))(user.primaryDepartmentId).catch(() => null) : Promise.resolve(null);
    // the score is asked for the same calendar days, as moments in India time (the end of the last day in universal time is already the next day here)
    const cardPromise = user.primaryDepartmentId && !opts.skipScore ? this.scorecards.getUserScorecard(user.id, user.primaryDepartmentId, new Date(`${fromKey}T00:00:00+05:30`), new Date(`${toKey}T23:59:59.999+05:30`)).catch(() => null) : Promise.resolve(null);

    const tasks = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        isGroup: false,
        OR: [
          { assigneeId: userId },
          { collaborators: { some: { userId, status: { in: ['accepted', 'left'] } } } },
          { timeLogs: { some: { userId, loggedAt: { gte: logFrom, lte: logTo } } } },
        ],
        // anything that could have been worked in the period: not finished before it began, not started after it ended
        // (a task can be entered after the days it covers: its start date counts as well as the day it was entered)
        AND: [{ OR: [{ completedAt: null }, { completedAt: { gte: logFrom } }] }, { OR: [{ createdAt: { lte: logTo } }, { startDate: { lte: rangeEnd } }] }],
      },
      select: {
        id: true,
        title: true,
        assigneeId: true,
        startDate: true,
        dueDate: true,
        heldDays: true,
        completedAt: true,
        createdAt: true,
        parentTaskId: true,
        estimateValue: true,
        estimateUnit: true,
        timerStartedAt: true,
        workMode: true,
        dayPortion: true,
        status: { select: { label: true, category: true, requiresHoldReason: true, isReviewStatus: true } },
        parentTask: { select: { title: true, isGroup: true } },
        collaborators: { where: { status: { in: ['accepted', 'left'] } }, select: { userId: true, startedAt: true, finishedAt: true, joinedOn: true, leftOn: true, pastSpans: true, timerStartedAt: true, createdAt: true } },
        timeLogs: { where: { userId }, select: { id: true, minutes: true, note: true, loggedAt: true } },
      },
      take: 1500,
    });

    // status history decides which days a task was really being worked
    const statuses = await this.prisma.workflowStatus.findMany({ select: { id: true, category: true, requiresHoldReason: true, isReviewStatus: true } });
    const activeStatus = new Map(statuses.map((s) => [s.id, s.category === 'in_progress' && !s.requiresHoldReason && !s.isReviewStatus]));
    const pausedStatus = new Map(statuses.map((s) => [s.id, !!s.requiresHoldReason || !!s.isReviewStatus]));
    const history = await this.prisma.activityLogEntry.findMany({
      where: { taskId: { in: tasks.map((t) => t.id) }, action: { in: ['status_changed', 'reassigned'] } },
      select: { taskId: true, action: true, createdAt: true, metadata: true },
      orderBy: { createdAt: 'asc' },
    });
    const eventsByTask = new Map<string, typeof history>();
    for (const h of history) eventsByTask.set(h.taskId!, [...(eventsByTask.get(h.taskId!) ?? []), h]);

    // the hours used by this person on the tasks counted in days: the one shared source the scorecard and the task page read too
    const usedBy = await usedByPromise;

    // an hours-per-day task also counts planned hours without the clock (past days of work entered late, the finishing day)
    const autoHours = usedBy ? this.scorecards.autoHoursOf(usedBy) : new Map<string, Map<string, Map<string, number>>>();

    const byDay = new Map<string, Map<string, DayTask>>();
    const dayTask = (key: string, t: (typeof tasks)[number]): DayTask => {
      const m = byDay.get(key) ?? new Map<string, DayTask>();
      byDay.set(key, m);
      let e = m.get(t.id);
      if (!e) {
        e = {
          task_id: t.id,
          title: t.title,
          parent_id: t.parentTask && !t.parentTask.isGroup ? t.parentTaskId : null,
          parent_title: t.parentTask && !t.parentTask.isGroup ? t.parentTask.title : null,
          status_label: t.status.label,
          status_category: t.status.category,
          unit: t.estimateUnit === 'hours' ? 'hours' : t.estimateUnit === 'days' ? 'days' : null,
          minutes: 0,
          sessions: [],
          source: 'status',
          note: null,
        };
        m.set(t.id, e);
      }
      return e;
    };

    for (const t of tasks) {
      // 1) the clock: hours logged on a day
      for (const l of t.timeLogs) {
        const key = dayKeyOf(l.loggedAt);
        if (key < fromKey || key > toKey) continue;
        const e = dayTask(key, t);
        // (a day task whose hours come from the shared source is not counted from its clock: the scorecard does not either)
        if (!(usedBy && t.estimateUnit !== 'hours' && usedBy.has(t.id))) e.minutes += l.minutes;
        e.source = 'clock';
        e.sessions.push({ id: l.id, minutes: l.minutes, note: l.note, logged_at: l.loggedAt.toISOString() });
      }

      for (const [key, mins] of autoHours.get(t.id)?.get(userId) ?? []) {
        if (key < fromKey || key > toKey || key > lastKey) continue;
        const e = dayTask(key, t);
        e.minutes += mins;
        e.fraction = Math.min(1, e.minutes / WORK_DAY_MINUTES);
        if (e.sessions.length === 0) e.source = 'planned';
        e.note = `${hoursText(mins)} counted without the clock (approved overtime, work entered late, or the day it was finished)`;
      }

      // 2) the days it was being worked on (status history), for tasks owned or shared by this person
      const turn = t.collaborators.find((c) => c.userId === userId);
      const owns = t.assigneeId === userId || !!turn;
      if (!owns) continue;
      const events = (eventsByTask.get(t.id) ?? []).filter((e) => e.action === 'status_changed').map((e) => {
        const meta = e.metadata as { from?: string; to?: string };
        return { at: e.createdAt, from: activeStatus.get(meta.from ?? '') ?? false, to: activeStatus.get(meta.to ?? '') ?? false, paused: pausedStatus.get(meta.to ?? '') ?? false };
      });
      // the hours of each day the task was worked: one rule for every screen (see tasks/worked-time.ts). A task counted in days shows whole hours,
      // every started hour counting; an entry with an earlier start date counts those earlier working days in full.
      const shared = usedBy && t.estimateUnit !== 'hours' ? usedBy.get(t.id) : undefined;
      const perDay = shared
        ? new Map<string, number>([...(shared.get(userId) ?? new Map<string, number>())].map(([k, h]) => [k, h * 60]))
        : workedMinutesByDay(
        { createdAt: t.createdAt, startDate: t.startDate, dueDate: t.dueDate, heldDays: t.heldDays, completedAt: t.completedAt, category: t.status.category, requiresHoldReason: t.status.requiresHoldReason, isReviewStatus: t.status.isReviewStatus, halfDay: isHalfDay(t) },
        events,
        { holidays, tz, now: new Date() },
        { roundUp: t.estimateUnit !== 'hours' },
      );
      const basis: Source = events.length === 0 && t.status.category === 'done' ? 'planned' : 'status';
      // on a group project only the days this person was on it are theirs
      const stays = isGroupProject(t) && turn ? staysOf(turn) : null;
      for (const [key, mins] of perDay) {
        if (stays && !shared && !stayCovers(stays, key)) continue;
        if (key < fromKey || key > toKey || key > lastKey) continue;
        // (a day an hours task already counts by the plan keeps its own note and hours)
        if (t.estimateUnit === 'hours' && autoHours.get(t.id)?.get(userId)?.has(key)) continue;
        // a collaborator only works while it is their turn
        if (turn && !t.assigneeId) continue;
        // (hours from the shared source already follow whose turn it was, back-dated days included)
        if (!shared && turn?.startedAt && key < dayKeyOf(turn.startedAt)) continue;
        if (!shared && turn?.finishedAt && key > dayKeyOf(turn.finishedAt)) continue;
        const e = dayTask(key, t);
        const fraction = Math.min(1, (e.fraction ?? 0) + mins / WORK_DAY_MINUTES);
        e.fraction = fraction;
        // hours from the shared source are already whole hours after the day was shared between the tasks: they are not shared again below
        if (shared) e.minutes = Math.round(mins);
        if (e.sessions.length === 0) {
          e.source = basis;
          const when = fraction >= 0.999 ? 'the whole day' : `${hoursText(Math.round(fraction * WORK_DAY_MINUTES))} of the day`;
          e.note = t.estimateUnit === 'hours' ? `In Progress for ${when}, with no time on the clock` : `No clock: counted for being In Progress ${when}`;
        }
      }
    }

    // A subtask and its main task are the same piece of work. On a day the person worked a subtask, the day is shown once, as that subtask
    // ("subtask of <main task>"), not again as the main task. The main task still shows when it has time on the clock of its own.
    for (const rows of byDay.values()) {
      const parentsWorked = new Set<string>();
      for (const r of rows.values()) if (r.parent_id) parentsWorked.add(r.parent_id);
      for (const [id, r] of rows) {
        if (parentsWorked.has(r.task_id) && r.minutes === 0) rows.delete(id);
      }
    }

    // A day-based task has no clock, but a day is 8 hours everywhere: the hours it shows are its share of the day (a half day is 4 hours). When several
    // day tasks run on the same day, the 8 hours are split between them.
    for (const rows of byDay.values()) {
      const dayRows = [...rows.values()].filter((r) => r.unit === 'days' && r.minutes === 0 && (r.fraction ?? 0) > 0);
      const total = dayRows.reduce((sum, r) => sum + (r.fraction ?? 0), 0);
      // the day's hours are those of the longest task (a half day is 4 hours), shared between the tasks in proportion to their part of the day
      const dayMinutes = Math.max(0, ...dayRows.map((r) => r.fraction ?? 0)) * WORK_DAY_MINUTES;
      for (const r of dayRows) {
        r.minutes = total > 0 ? Math.round((dayMinutes * (r.fraction ?? 0)) / total) : 0;
        if (dayRows.length > 1) r.note = [r.note, `the day is shared by ${dayRows.length} day tasks`].filter(Boolean).join('; ');
      }
    }

    // calls
    const calls = await this.prisma.customerCall.findMany({
      where: { ownerId: userId, deletedAt: null, callDate: { gte: rangeStart, lte: new Date(`${toKey}T00:00:00Z`) } },
      select: { id: true, customerName: true, callDate: true, durationMinutes: true, description: true, detailsPending: true },
      orderBy: { callDate: 'asc' },
    });
    const callsByDay = new Map<string, typeof calls>();
    for (const c of calls) {
      const key = c.callDate.toISOString().slice(0, 10);
      callsByDay.set(key, [...(callsByDay.get(key) ?? []), c]);
    }

    const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const days = dayKeys.map((key) => {
      const date = new Date(`${key}T00:00:00Z`);
      const working = isBusinessDay(date, holidays);
      const taskRows = [...(byDay.get(key)?.values() ?? [])].sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title));
      const dayCalls = callsByDay.get(key) ?? [];
      return {
        date: key,
        weekday: WEEKDAYS[date.getUTCDay()],
        is_working_day: working,
        is_holiday: !working && date.getUTCDay() !== 0 && date.getUTCDay() !== 6,
        is_future: key > todayKey,
        logged_minutes: taskRows.reduce((s, r) => s + r.minutes, 0),
        tasks: taskRows,
        calls: dayCalls.map((c) => ({ id: c.id, customer_name: c.customerName, duration_minutes: c.durationMinutes, description: c.description, details_pending: c.detailsPending })),
        call_minutes: dayCalls.reduce((s, c) => s + c.durationMinutes, 0),
      };
    });

    // per-task summary for the period
    const summary = new Map<string, { task_id: string; title: string; parent_title: string | null; status_label: string; status_category: string; unit: 'hours' | 'days' | null; estimate_minutes: number | null; start_date: Date | null; due_date: Date | null; effective_due_date: Date | null; completed_at: Date | null; days_worked: number; minutes: number; logged_total_minutes: number }>();
    for (const d of days) {
      for (const r of d.tasks) {
        const t = tasks.find((x) => x.id === r.task_id)!;
        const e = summary.get(r.task_id) ?? {
          task_id: r.task_id,
          title: r.title,
          parent_title: r.parent_title,
          status_label: r.status_label,
          status_category: r.status_category,
          unit: r.unit,
          estimate_minutes: estimateTotalMinutes({ value: t.estimateValue, unit: t.estimateUnit, startDate: t.startDate, dueDate: t.dueDate }) ?? null,
          start_date: t.startDate,
          due_date: t.dueDate,
          effective_due_date: t.dueDate ? effectiveDueDate(t.dueDate, t.heldDays, getOrgHolidays()) : null,
          completed_at: t.completedAt,
          days_worked: 0,
          minutes: 0,
          logged_total_minutes: t.timeLogs.reduce((s, l) => s + l.minutes, 0) + [...(autoHours.get(t.id)?.get(userId)?.values() ?? [])].reduce((s, m) => s + m, 0),
        };
        e.days_worked += d.tasks.find((x) => x.task_id === r.task_id)?.fraction ?? 1;
        e.minutes += r.minutes;
        summary.set(r.task_id, e);
      }
    }

    // the score for the same period
    let score: unknown = null;
    try {
      const card = await cardPromise;
      if (card?.marks) {
        score = {
          overall_score: card.overall_score,
          marks_total: card.marks.total,
          task_marks: card.marks.tasks,
          call_marks: card.marks.calls,
          progress_marks: card.marks.progress_marks ?? null,
          completion_marks: card.marks.completion_marks ?? null,
          waiting_marks: card.marks.waiting_marks,
          provisional: card.marks.period?.provisional ?? false,
          flags: card.marks.flags ?? [],
        };
      }
    } catch {
      score = null;
    }

    const workingDays = days.filter((d) => d.is_working_day && !d.is_future).length;
    const daysWithWork = days.filter((d) => d.tasks.length > 0 || d.calls.length > 0).length;
    // the clock running now: on their own task, or their own clock on a group project
    const running = tasks
      .map((t) => ({ id: t.id, title: t.title, since: isGroupProject(t) ? t.collaborators.find((c) => c.userId === userId)?.timerStartedAt ?? null : t.assigneeId === userId ? t.timerStartedAt : null }))
      .find((t) => t.since);

    return {
      user: { id: user.id, name: user.fullName, email: user.email, department_id: user.primaryDepartmentId, department_name: user.primaryDepartment?.name ?? null },
      range: { from: fromKey, to: toKey },
      working_hours: WORKING_HOURS_TEXT,
      can_edit: canEdit,
      is_admin: isAdmin,
      totals: {
        logged_minutes: days.reduce((s, d) => s + d.logged_minutes, 0),
        tasks_worked: summary.size,
        hours_tasks: [...summary.values()].filter((s) => s.unit === 'hours').length,
        day_tasks: [...summary.values()].filter((s) => s.unit === 'days').length,
        calls: calls.length,
        call_minutes: calls.reduce((s, c) => s + c.durationMinutes, 0),
        working_days: workingDays,
        days_with_work: daysWithWork,
        days_without_work: Math.max(0, workingDays - days.filter((d) => d.is_working_day && !d.is_future && (d.tasks.length > 0 || d.calls.length > 0)).length),
      },
      running_timer: running ? { task_id: running.id, title: running.title, started_at: running.since!.toISOString() } : null,
      score,
      days,
      tasks: [...summary.values()].sort((a, b) => b.days_worked - a.days_worked || b.minutes - a.minutes),
    };
  }
}
