import { indianDate } from '../notifications/messages';
import { marksForDay, type DayWork, overtimeMarks } from './daily-marks';
import { autoOffDays, overtimeDayCap, overtimeDayCredit, countedByItsDates, offDayMinutes, shareWholeHours } from './overtime-credit';
import { callReferenceMinutes, scoreCalls } from './call-credit';
import { getOrgHolidays, halfMarks, halfEdges, halvesText, hoursText, workMinutesOnDay, WORKDAY_MINUTES, countedFinishDay, markDay } from '@taskapp/shared-types';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AccessService } from '../common/access.service';
import { HolidayCalendarsService } from '../holiday-calendars/holiday-calendars.service';
import { countBusinessDaysBetween, effectiveDueDate, isBusinessDay, isOverdueOnBusinessDay, isHalfDay, inTaskWindow } from '../common/business-days.util';
import { computeRecognition } from '../recognition/recognition.util';
import { isShortOffPiece } from '../common/off-hours.util';
import { creditFor, type TeamCredit, type ViewContext } from './team-view';
import { peopleOf, staysOf } from '../common/team.util';
import { computeCredits, effortDaysOf, isOnTurn, isRecordedAfterwards, wasInProgressOn, workingCollaborators, type CreditTask, TaskCredit } from './task-credit';
import { DEFAULT_SCORECARD_WEIGHTS, DEFAULT_SCORECARD_SETTINGS, DEFAULT_SCORECARD_STYLES, DEFAULT_VARIABLE_SCORING, type VariableScoringSettings, styleForDepartment, type ScorecardStyle, type ScorecardMarkItem, type ScorecardTaskItem, type ScorecardStyleKey, type ScorecardSettings, type Scorecard, type ScorecardSubScores, type ScorecardWeights, type LeaderboardEntry, estimateTotalMinutes } from '@taskapp/shared-types';

import { teamScore, teamYardstick, type PersonMeasures, type TeamRules } from './variable-target';
import { endAsOf, monthState, type DateNote } from './month-share';

/** With at least this many people scoring, one extraordinary result may not flatten everyone else (see the scaling below). */
const OUTLIER_MIN_SCORERS = 4;
/** The most a single person may stretch the yardstick: this many times the median of the people who scored. */
const OUTLIER_MEDIAN_MULTIPLE = 2;

/**
 * A browser tab opened before 30 Nov 2026 runs the old score screen, which reads these figures and crashed when they stopped being sent
 * (found by System health on 1 Dec 2026). They carry the closest present values and are not used by the current screen. Remove them once
 * no tab can be that old.
 */
const forTabsOpenedEarlier = (fullMarks: number, workScore: number, fullCallMarks: number) => ({
  task_target: fullMarks, task_target_own: fullMarks, call_target: fullCallMarks, count_target: 0, finished_counted: 0,
  output_score: workScore, throughput_score: workScore, reliability_score: workScore, work_score: workScore,
  weights: { output: 100, throughput: 0, reliability: 0 }, baseline_used: false, ceiling_applied: false, progress_pct: 100,
});

/**
 * Computes employee scorecards LIVE for an arbitrary [start, end] range and department
 * — deliberately not built on ReportAggregateCache, which is a
 * fixed-daily-snapshot system that can't serve custom ranges. All six sub-metrics are computed
 * together per department so `volume` (which is scored relative to department peers) is
 * consistent between the single-user and leaderboard endpoints.
 */
@Injectable()
export class ScorecardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly holidayCalendars: HolidayCalendarsService,
  ) {}

  /**
   * The scoring rules in force. Stored weights from before customer calls existed have no `calls` entry:
   * give it its default share and scale the others down so everything still adds up to 1.
   */
  async getConfig(): Promise<{ id: string; weights: ScorecardWeights; settings: ScorecardSettings; updatedAt: Date }> {
    const existing = await this.prisma.scorecardConfig.findFirst();
    if (!existing) return { id: '', weights: DEFAULT_SCORECARD_WEIGHTS, settings: DEFAULT_SCORECARD_SETTINGS, updatedAt: new Date(0) };
    let weights = existing.weights as unknown as Partial<ScorecardWeights>;
    if (weights.calls === undefined) {
      const share = DEFAULT_SCORECARD_WEIGHTS.calls;
      const scaled = Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Math.round(Number(v) * (1 - share) * 1000) / 1000]));
      weights = { ...DEFAULT_SCORECARD_WEIGHTS, ...scaled, calls: share };
      // rounding can leave the total a hair off 1: put the difference on the biggest share
      const total = Object.values(weights).reduce((a, b) => a + Number(b), 0);
      weights.on_time_rate = Math.round((Number(weights.on_time_rate) + (1 - total)) * 1000) / 1000;
    }
    return {
      id: existing.id,
      weights: weights as ScorecardWeights,
      settings: { ...DEFAULT_SCORECARD_SETTINGS, ...((existing.settings as Partial<ScorecardSettings> | null) ?? {}) },
      updatedAt: existing.updatedAt,
    };
  }

  async updateConfig(weights: ScorecardWeights, settings?: ScorecardSettings) {
    const existing = await this.prisma.scorecardConfig.findFirst();
    const data = { weights, ...(settings ? { settings: JSON.parse(JSON.stringify(settings)) } : {}) };
    if (existing) {
      await this.prisma.scorecardConfig.update({ where: { id: existing.id }, data });
    } else {
      await this.prisma.scorecardConfig.create({ data });
    }
    return this.getConfig();
  }

  private workedCache = new Map<string, { at: number; value: Promise<Map<string, Map<string, Map<string, number>>>> }>();
  /** From the same run as workedHours: the minutes of hours-per-day tasks counted by the plan (task, person, day), kept with that answer. */
  private autoOfResult = new WeakMap<object, Map<string, Map<string, Map<string, number>>>>();

  /** The minutes hours-per-day tasks count by the plan (without the clock), for an answer from workedHours. */
  autoHoursOf(used: Map<string, Map<string, Map<string, number>>>): Map<string, Map<string, Map<string, number>>> {
    return this.autoOfResult.get(used) ?? new Map();
  }

  /**
   * Minutes to add to the clocked time of hours-per-day tasks: the past days of work entered late and the finishing day count their planned hours,
   * and approved overtime claims count the hours claimed.
   */
  async plannedHourTotals(items: { id: string; assigneeId: string | null; estimateUnit: string | null; startDate: Date | null; createdAt: Date; completedAt: Date | null }[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const hourly = items.filter((i) => i.estimateUnit === 'hours' && i.assigneeId);
    if (hourly.length === 0) return out;
    try {
      const claimed = new Set((await this.prisma.overtimeRequest.findMany({ where: { status: 'approved', taskId: { in: hourly.map((i) => i.id) } }, select: { taskId: true } })).map((x) => x.taskId));
      const wanted = hourly.filter((i) => claimed.has(i.id) || i.completedAt || (i.startDate && i.startDate.toISOString().slice(0, 10) < i.createdAt.toISOString().slice(0, 10)));
      if (wanted.length === 0) return out;
      const owners = await this.prisma.user.findMany({ where: { id: { in: [...new Set(wanted.map((i) => i.assigneeId!))] } }, select: { id: true, primaryDepartmentId: true } });
      const deptOf = new Map(owners.map((o) => [o.id, o.primaryDepartmentId]));
      const byDept = new Map<string, Map<string, Map<string, Map<string, number>>>>();
      for (const item of wanted) {
        const dept = deptOf.get(item.assigneeId!);
        if (!dept) continue;
        if (!byDept.has(dept)) byDept.set(dept, this.autoHoursOf(await this.workedHours(dept)));
        let total = 0;
        for (const days of byDept.get(dept)!.get(item.id)?.values() ?? []) for (const m of days.values()) total += m;
        if (total > 0) out.set(item.id, total);
      }
    } catch {
      /* the scorecard source is unavailable: the screens show the clocked time */
    }
    return out;
  }

  /**
   * The hours really used on every task of a department's people, in whole hours: task, then person, then day. This is the ONE source of "hours used":
   * the scorecard, the task page, the task list and the timesheets all read it, so they cannot disagree. It follows the same rules as the marks (a working
   * day is 8 hours shared between the tasks running that day, the finishing day is the whole day first, a main task gives its subtasks their hours) but is not
   * limited by what a task is worth. Many requests at the same moment share one answer, but nothing is kept afterwards: a change shows at once.
   */
  workedHours(departmentId: string): Promise<Map<string, Map<string, Map<string, number>>>> {
    const hit = this.workedCache.get(departmentId);
    if (hit && Date.now() - hit.at < 1_500) return hit.value; // (only while the same answer is already being worked out: it is never kept afterwards, so a change shows at once)
    const value = (async () => {
      const out = new Map<string, Map<string, Map<string, number>>>();
      const auto = new Map<string, Map<string, Map<string, number>>>();
      await this.computeDepartmentScorecards(departmentId, new Date('2000-01-01T00:00:00Z'), new Date(), {
        includeInactive: true,
        creditsOnly: true,
        // (a task whose marks wait for a manager, or that was given an exact amount, has no day by day credit: its hours are not known here)
        creditSink: (credits) => {
          for (const [id, c] of credits) {
            if (c.held || c.lump != null) continue;
            // an hours task a manager approved with nothing on the clock: the hours it was given are its hours on every screen
            if (c.task.estimateUnit === 'hours' && c.task.category === 'done' && c.task.marks?.state === 'approved') {
              for (const [person, days] of c.worked) {
                if (c.task.timeLogs.some((l) => l.userId === person)) continue;
                c.auto.set(person, new Map([...days].map(([day, h]) => [day, h * 60])));
              }
            }
            if (c.auto.size) auto.set(id, c.auto);
            // the hours used = the hours worked in working time + the overtime hours (whole hours, any overtime counting at least 1)
            const merged = new Map<string, Map<string, number>>();
            for (const [person, days] of c.worked) merged.set(person, new Map(days));
            for (const [person, days] of c.overtime) {
              const into = merged.get(person) ?? new Map<string, number>();
              for (const [day, minutes] of days) into.set(day, (into.get(day) ?? 0) + Math.max(1, Math.round(minutes / 60)));
              merged.set(person, into);
            }
            out.set(id, merged);
          }
        },
      });
      this.autoOfResult.set(out, auto);
      return out;
    })();
    this.workedCache.set(departmentId, { at: Date.now(), value });
    const forget = () => { if (this.workedCache.get(departmentId)?.value === value) this.workedCache.delete(departmentId); };
    value.then(forget, forget);
    return value;
  }

  /**
   * All scorecards for a department's members over [start, end], keyed by user id.
   *
   * Scoring is by marks, with no quotas and no minus marks. Calls logged with their details earn call marks. Task marks follow
   * the work that was really done (see task-credit.ts): a person can have many tasks in progress and each one earns its working days in parallel, each working day of real work on a
   * task earns its daily share of the task's value as it happens, and the rest is earned when the task (or subtask) is finished,
   * spread over the days it was worked. Quality only changes how much of the finishing marks is earned (on time, late, over
   * budget, reopened). A working-days department is then scored against what a fully busy person could earn in the period; the
   * other styles are compared with their peers.
   */
  async computeDepartmentScorecards(
    departmentId: string,
    start: Date,
    end: Date,
    opts: { /** Hands the per-task, per-day credits to a caller that wants to audit them (read only). */ creditSink?: (credits: ReturnType<typeof computeCredits>['credits']) => void; /** Stop right after the credits are worked out (used to read the hours used, nothing else). */ creditsOnly?: boolean; /** Also score people who are no longer active (their marks stay on the leaderboard and in their scorecard, marked deactivated). */ includeInactive?: boolean; /** Judge a part of a period as if the whole period (to this date) were the yardstick: used to show how a month grows. */ fullEnd?: Date } = {},
  ): Promise<Map<string, Scorecard>> {
    const config = await this.getConfig();
    const settings = config.settings;
    const dept = await this.prisma.department.findUnique({ where: { id: departmentId }, select: { name: true } });
    const styleKey = styleForDepartment(settings.department_styles, departmentId, dept?.name ?? '');
    // a department with no scoring rules yet: its people log tasks, nobody is scored
    if (styleKey === 'none') return new Map();
    const style: ScorecardStyle = { ...DEFAULT_SCORECARD_STYLES[styleKey], ...(settings.styles?.[styleKey] ?? {}) };
    const daysBasis = style.task_basis === 'days';
    // A task that a manager or higher gave to somebody with a high priority is worth more. Never for work people create or take for themselves.
    const priorityBoost = (x: { assignedByHigher?: boolean; priority?: { key: string; label: string } | null } | null | undefined): number => {
      if (!x?.assignedByHigher || !x.priority) return 0;
      const map = settings.priority_bonus_pct ?? {};
      return Math.max(0, map[x.priority.key.toLowerCase()] ?? map[x.priority.label.toLowerCase()] ?? 0) / 100;
    };
    const tolerance = 1 + settings.over_budget_tolerance_pct / 100;
    const progressShare = settings.daily_share_pct / 100;
    // Finishing on time no longer earns an extra bonus (removed 2026-11-20): the stored setting is ignored.
    const bonus = 0;
    // weekend, holiday and outside-hours work earns its normal marks and this share of them again as a bonus (owner, 30 Nov 2026)
    const outsidePct = settings.outside_hours_bonus_pct ?? 10;
    const lateCredit = settings.late_credit_pct / 100;
    const overBudgetCredit = settings.over_budget_credit_pct / 100;
    const reworkCredit = settings.rework_credit_pct / 100;

    const members = await this.prisma.user.findMany({
      // Only employees are scored, in the departments where they are employees. A manager or head of this department, and Management, are not
      // scored (someone who leads one department can still be scored as an employee in another); an admin is scored only if they also hold Employee.
      where: {
        ...(opts.includeInactive ? {} : { isActive: true }),
        ...AccessService.memberOf(departmentId),
        roles: {
          some: { role: { name: 'Employee' }, departmentOverride: departmentId },
          none: { OR: [{ role: { name: 'Management' } }, { role: { name: { in: ['Manager', 'Head'] } }, departmentOverride: departmentId }] },
        },
      },
      select: { id: true, fullName: true, workCountry: true, workState: true, createdAt: true },
    });
    const memberIds = members.map((m) => m.id);
    if (memberIds.length === 0) return new Map();
    // the hours used are worked out alongside everything else below (not one after the other), so the page is not slower for it
    const usedPromise = opts.creditsOnly ? null : this.workedHours(departmentId).catch(() => new Map<string, Map<string, Map<string, number>>>());

    // Dates are entered as calendar days in the organisation's time (IST), stored as that day's midnight.
    const IST_MS = 330 * 60_000;
    const dayKey = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const nowKey = dayKey(new Date());
    const rangeFromKey = dayKey(start);
    const rangeEndKey = dayKey(end);
    const asOf = new Date(Math.min(end.getTime(), Date.now()));
    const asOfKey = rangeEndKey < nowKey ? rangeEndKey : nowKey;

    const holidayCache = new Map<string, ReadonlySet<string>>();
    const holidaysByMember = new Map<string, ReadonlySet<string>>();
    for (const m of members) {
      const regionKey = `${m.workCountry}::${m.workState}`;
      if (!holidayCache.has(regionKey)) holidayCache.set(regionKey, await this.holidayCalendars.getHolidayDateKeys(m.workCountry, m.workState));
      holidaysByMember.set(m.id, holidayCache.get(regionKey)!);
    }
    const noHolidays: ReadonlySet<string> = new Set();
    const keysBetween = (fromKey: string, toKey: string, holidays: ReadonlySet<string>) => {
      let n = 0;
      const cursor = new Date(`${fromKey}T00:00:00Z`);
      const last = new Date(`${toKey}T00:00:00Z`);
      while (cursor <= last && n < 800) {
        if (isBusinessDay(cursor, holidays)) n++;
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
      return n;
    };

    // Tasks the members own or shared as accepted collaborators, plus tasks that were once handed over to or from them.
    const movedRows = await this.prisma.activityLogEntry.findMany({
      where: {
        action: 'reassigned',
        taskId: { not: null },
        OR: memberIds.flatMap((id) => [{ metadata: { path: ['from'], equals: id } }, { metadata: { path: ['to'], equals: id } }]),
      },
      select: { taskId: true },
    });
    const movedIds = [...new Set(movedRows.map((r) => r.taskId!).filter(Boolean))];
    const rows = await this.prisma.task.findMany({
      where: {
        // a task deleted by a higher role still counts when they chose to keep the marks for the work that was done
        OR: [{ deletedAt: null }, { deletedKeepsMarks: true }],
        isGroup: false,
        AND: [
          {
            OR: [
              { assigneeId: { in: memberIds } },
              { collaborators: { some: { userId: { in: memberIds }, status: { in: ['accepted', 'left'] } } } },
              ...(movedIds.length > 0 ? [{ id: { in: movedIds } }] : []),
            ],
          },
          // (a finished subtask is also read when its planned days reach into this period, because its bonus is split by month)
          { OR: [{ completedAt: { gte: start } }, { completedAt: null }, { marksCreditDate: { gte: new Date(`${rangeFromKey}T00:00:00Z`) } }, { parentTaskId: { not: null }, dueDate: { gte: new Date(start.toISOString().slice(0, 10)) } }] },
        ],
      },
      select: {
        id: true,
        title: true,
        assigneeId: true,
        dueDate: true,
        startDate: true,
        completedAt: true,
        createdAt: true,
        overdueWaived: true,
        assignedByHigher: true,
        priority: { select: { key: true, label: true } },
        heldDays: true,
        heldHalves: true,
        heldMinutes: true,
        subtaskBonusCap: true,
        graceDays: true,
        lastReviewSubmittedAt: true,
        // the end date as it stood at the close of each month (a task that runs on is paid month by month)
        dateNotes: { select: { kind: true, fromDate: true, toDate: true, days: true, createdAt: true } },
        marksStatus: true,
        marksPendingReason: true,
        marksRequestedAt: true,
        marksAwarded: true,
        marksCreditDate: true,
        marksDecisionNote: true,
        marksDecidedById: true,
        estimateValue: true,
        estimateUnit: true,
        onHoldSince: true,
        onHoldReason: { select: { label: true } },
        status: { select: { category: true, requiresHoldReason: true, isReviewStatus: true } },
        timeLogs: { select: { minutes: true, loggedAt: true, userId: true } },
        workMode: true,
        createdById: true,
        dayPortion: true,
        collaborators: { where: { status: { in: ['accepted', 'left'] } }, orderBy: { position: 'asc' }, select: { userId: true, status: true, startedAt: true, finishedAt: true, estimateUnit: true, joinedOn: true, leftOn: true, pastSpans: true, createdAt: true, plannedStart: true, plannedEnd: true, partEstimate: true } },
        subtasks: { where: { deletedAt: null, status: { category: { not: 'cancelled' } } }, select: { id: true, startDate: true, dueDate: true, createdAt: true } },
        parentTask: {
          select: {
            id: true,
            title: true,
            isGroup: true,
            assignedByHigher: true,
            priority: { select: { key: true, label: true } },
            startDate: true,
            dueDate: true,
            createdAt: true,
            estimateValue: true,
            estimateUnit: true,
            timeLogs: { select: { minutes: true } },
            subtasks: { where: { deletedAt: null, status: { category: { not: 'cancelled' } } }, select: { id: true, startDate: true, dueDate: true, createdAt: true } },
          },
        },
      },
    });

    // Tasks with a request for more time that nobody has answered yet: waiting for somebody above is never held against the person.
    const pendingRequests = new Set((await this.prisma.subtaskChangeRequest.findMany({ where: { status: 'pending', taskId: { in: rows.map((r) => r.id) } }, select: { taskId: true } })).map((x) => x.taskId));

    // What each status means for "is this person working on it right now": only a plain in-progress status does.
    const statuses = await this.prisma.workflowStatus.findMany({ select: { id: true, category: true, requiresHoldReason: true, isReviewStatus: true } });
    const pausedStatus = new Map(statuses.map((s) => [s.id, !!s.requiresHoldReason || !!s.isReviewStatus]));
    const activeStatus = new Map(statuses.map((s) => [s.id, s.category === 'in_progress' && !s.requiresHoldReason && !s.isReviewStatus]));
    const history = await this.prisma.activityLogEntry.findMany({
      where: { taskId: { in: rows.map((r) => r.id) }, action: { in: ['status_changed', 'reassigned'] } },
      select: { taskId: true, action: true, createdAt: true, metadata: true },
      orderBy: { createdAt: 'asc' },
    });
    const historyByTask = new Map<string, typeof history>();
    for (const h of history) historyByTask.set(h.taskId!, [...(historyByTask.get(h.taskId!) ?? []), h]);

    // Weekends, holidays and the hours before 9:30 AM or after 6:30 PM are not working time. A task finished then earns the same day's marks as any other and
    // no extra on its own. The extra (one flat 10% on the task, however many hours or days) is paid only for an overtime request that the manager approved
    // (the person says what they did and gives a proof).
    const OFFICE_START = 9 * 60 + 30;
    const OFFICE_END = 18 * 60 + 30;
    const minutesOfDay = (d: Date) => { const t = new Date(d.getTime() + IST_MS); return t.getUTCHours() * 60 + t.getUTCMinutes(); };
    const isOffMoment = (userId: string, d: Date) => {
      const day = dayKey(d);
      if (!isBusinessDay(new Date(`${day}T00:00:00Z`), holidaysByMember.get(userId) ?? noHolidays)) return true;
      const m = minutesOfDay(d);
      return m < OFFICE_START || m > OFFICE_END;
    };
    const overtimeRows = await this.prisma.overtimeRequest.findMany({
      where: { taskId: { in: rows.map((r) => r.id) }, userId: { in: memberIds }, status: { in: ['approved', 'pending'] } },
      select: { taskId: true, userId: true, day: true, endDay: true, minutes: true, status: true },
    });
    const approvedOff = new Map<string, Set<string>>();
    const pendingOvertime = new Map<string, Set<string>>();
    for (const o of overtimeRows) {
      if (o.status === 'approved') approvedOff.set(o.taskId, (approvedOff.get(o.taskId) ?? new Set()).add(`${o.userId}|${o.day}`));
      else pendingOvertime.set(o.taskId, (pendingOvertime.get(o.taskId) ?? new Set()).add(o.userId));
    }
    const offByTask = new Map<string, Set<string>>();
    const offOnlyByTask = new Map<string, Set<string>>();
    /** A task or subtask created (or moved to In Progress) and finished entirely outside working time earns its hours, with no request: the minutes it took. */
    const offPieceMinutes = new Map<string, { person: string; day: string; minutes: number }>();
    const hasSubtasksIds = new Set(rows.map((x) => x.parentTask?.id).filter((x): x is string => !!x));
    const offNoStart = new Set<string>();
    for (const r of rows) {
      const owner = r.assigneeId;
      if (!owner || !memberIds.includes(owner) || hasSubtasksIds.has(r.id) || !r.completedAt || r.workMode) continue;
      const firstActive = (historyByTask.get(r.id) ?? []).find((e) => e.action === 'status_changed' && (activeStatus.get((e.metadata as { to?: string }).to ?? '') ?? false));
      const byItsDates = (pieceDay: string) =>
        countedByItsDates(
          { startDate: r.startDate, dueDate: r.dueDate, estimateUnit: r.estimateUnit, category: r.status.category, hasSubtasks: r.subtasks.length > 0 },
          pieceDay,
          dayKey,
          (k) => !isBusinessDay(new Date(`${k}T00:00:00Z`), holidaysByMember.get(owner) ?? noHolidays),
          nowKey,
        );
      // moved to In Progress outside working time and finished before the next working time began (a weekend, a holiday, an evening), whenever it was created
      if (firstActive && !byItsDates(dayKey(firstActive.createdAt)) && isShortOffPiece(firstActive.createdAt, r.completedAt, holidaysByMember.get(owner) ?? noHolidays)) {
        const day = dayKey(firstActive.createdAt);
        offByTask.set(r.id, (offByTask.get(r.id) ?? new Set()).add(`${owner}|${day}`));
        offOnlyByTask.set(r.id, (offOnlyByTask.get(r.id) ?? new Set()).add(`${owner}|${day}`));
        offPieceMinutes.set(r.id, { person: owner, day, minutes: Math.max(1, (r.completedAt.getTime() - firstActive.createdAt.getTime()) / 60_000) });
        continue;
      }
      // never started, but created and finished entirely outside working time
      if (!firstActive && !byItsDates(dayKey(r.createdAt)) && isOffMoment(owner, r.createdAt) && isShortOffPiece(r.createdAt, r.completedAt, holidaysByMember.get(owner) ?? noHolidays)) {
        const day = dayKey(r.createdAt);
        offNoStart.add(r.id);
        offByTask.set(r.id, (offByTask.get(r.id) ?? new Set()).add(`${owner}|${day}`));
        offOnlyByTask.set(r.id, (offOnlyByTask.get(r.id) ?? new Set()).add(`${owner}|${day}`));
        offPieceMinutes.set(r.id, { person: owner, day, minutes: Math.max(1, (r.completedAt.getTime() - r.createdAt.getTime()) / 60_000) });
      }
    }

    // days on which someone on a group project was away on approved leave
    const projectPeople = [...new Set(rows.filter((r) => r.workMode === 'group').flatMap((r) => r.collaborators.map((c) => c.userId)))];
    const away = new Set<string>();
    if (projectPeople.length) {
      for (const l of await this.prisma.userLeave.findMany({ where: { userId: { in: projectPeople } }, select: { userId: true, fromDate: true, toDate: true } })) {
        for (const c = new Date(l.fromDate); c <= l.toDate && away.size < 20000; c.setUTCDate(c.getUTCDate() + 1)) away.add(`${l.userId}|${ymd(c)}`);
      }
    }
    const creditTasks: CreditTask[] = rows.map((r) => {
      const events = historyByTask.get(r.id) ?? [];
      const statusEvents = events.filter((e) => e.action === 'status_changed').map((e) => {
        const meta = e.metadata as { from?: string; to?: string };
        return { at: e.createdAt, toActive: activeStatus.get(meta.to ?? '') ?? false, paused: pausedStatus.get(meta.to ?? '') ?? false, from: meta.from };
      });
      const ownerEvents = events.filter((e) => e.action === 'reassigned').map((e) => {
        const meta = e.metadata as { from?: string | null; to?: string | null };
        return { at: e.createdAt, to: meta.to ?? null, from: meta.from ?? null };
      });
      const p = r.parentTask;
      return {
        id: r.id,
        title: r.title,
        assigneeId: r.assigneeId,
        // a group project is worked by everyone on it at once (team); otherwise collaborators work in turns
        collaboratorIds: r.workMode === 'group' ? [] : r.collaborators.filter((c) => c.status !== 'left').map((c) => c.userId),
        turns: r.workMode === 'group' ? undefined : r.collaborators.filter((c) => c.status !== 'left').map((c) => ({ userId: c.userId, from: c.startedAt, to: c.finishedAt, unit: (c.estimateUnit as 'hours' | 'days' | null) ?? null })),
        ...(r.workMode === 'group'
          ? { team: r.collaborators.map((c) => ({ userId: c.userId, stays: staysOf(c) })), teamShare: (settings.group_task_pct ?? 75) / 100, awayDays: away }
          : r.workMode === 'relay' && r.collaborators.some((c) => c.plannedStart && c.plannedEnd)
            ? { parts: r.collaborators.filter((c) => c.status !== 'left' && c.plannedStart && c.plannedEnd).map((c) => ({ userId: c.userId, from: c.startedAt, to: c.finishedAt, startDate: c.plannedStart!, dueDate: c.plannedEnd!, estimate: c.partEstimate })) }
            : {}),
        createdById: r.createdById,
        heldDays: r.heldDays,
        heldHalves: (r as unknown as { heldHalves?: number | null }).heldHalves ?? null,
        heldMinutes: (r as unknown as { heldMinutes?: number | null }).heldMinutes ?? null,
        subtaskBonusCap: r.subtaskBonusCap,
        graceDays: r.graceDays,
        offHoursDays: offByTask.get(r.id),
        offPiece: (() => {
          const piece = offPieceMinutes.get(r.id);
          if (!piece) return undefined;
          const logged = (r.timeLogs ?? []).reduce((a: number, l: { minutes: number }) => a + l.minutes, 0);
          const hours = r.estimateUnit === 'hours' && logged > 0 ? Math.min(8, logged / 60) : Math.min(8, Math.max(1, Math.ceil(piece.minutes / 60)));
          return { person: piece.person, day: piece.day, hours };
        })(),
        offOnlyDays: offOnlyByTask.get(r.id),
        offNoStart: offNoStart.has(r.id),
        approvedOffDays: approvedOff.get(r.id),
        pendingOvertime: pendingOvertime.get(r.id),
        reviewSubmittedAt: r.lastReviewSubmittedAt,
        pausedByOthers: r.status.isReviewStatus || pendingRequests.has(r.id),
        dueDate: r.dueDate,
        startDate: r.startDate,
        completedAt: r.completedAt,
        createdAt: r.createdAt,
        estimateValue: r.estimateValue,
        estimateUnit: r.estimateUnit,
        halfDay: isHalfDay(r),
        category: r.status.category as CreditTask['category'],
        activeNow: r.status.category === 'in_progress' && !r.status.requiresHoldReason && !r.status.isReviewStatus,
        timeLogs: r.timeLogs,
        statusEvents: statusEvents.map((e) => ({ at: e.at, toActive: e.toActive, paused: e.paused })),
        initialActive: statusEvents.length > 0 ? (activeStatus.get(statusEvents[0].from ?? '') ?? false) : false,
        ownerEvents: ownerEvents.map((e) => ({ at: e.at, to: e.to })),
        // (a task created for nobody and given to someone afterwards: the days before belong to that first owner, not to nobody)
        initialOwner: ownerEvents.length > 0 ? ownerEvents[0].from ?? ownerEvents[0].to : r.assigneeId,
        subtasks: r.subtasks,
        priorityBoost: priorityBoost(r),
        groupShare: p?.isGroup ? (settings.group_task_pct ?? 75) / 100 : undefined,
        parent: p && !p.isGroup && p.subtasks.length > 0 ? { ...p, priorityBoost: priorityBoost(p) } : null,
        marks: { state: (r.marksStatus as 'pending' | 'approved' | 'rejected' | null) ?? null, awarded: r.marksAwarded, creditDate: r.marksCreditDate },
      };
    });

    const creditById = new Map(creditTasks.map((x) => [x.id, x]));

    // ---- overtime by the hour: every hour somebody worked outside working time earns an eighth of a working day's marks for the task, on top of the days.
    //   - an overtime request that a manager approved (day-based work has no clock, so the person says how many hours and shows proof; an hours-based task may ask too),
    //   - clocked time of an hours-based task on a weekend or a holiday (the clock is the proof, no request),
    //   - a task or subtask created and finished entirely outside working time (its hours, with no request).
    // At most 4 hours a day count for one person (8 for a whole piece done outside working time). Each started hour of a piece counts as an hour.
    type Overtime = { target: string; user: string; day: string; minutes: number; piece: boolean; whole?: boolean; claim?: boolean };
    const rowById = new Map(rows.map((x) => [x.id, x]));
    const eachDay = (first: string, last: string) => {
      const out: string[] = [];
      const cur = new Date(`${first}T00:00:00Z`);
      const end = new Date(`${last}T00:00:00Z`);
      for (let n = 0; cur <= end && n < 60; n++) { out.push(cur.toISOString().slice(0, 10)); cur.setUTCDate(cur.getUTCDate() + 1); }
      return out.length ? out : [first];
    };
    const rawOvertime: Overtime[] = [];
    const requestedDays = new Set<string>();
    for (const o of overtimeRows) {
      if (o.status !== 'approved') continue;
      const days = eachDay(o.day, o.endDay ?? o.day);
      // a day-based task has no clock: a weekend or holiday that was claimed and approved counts as a whole day, whatever hours were typed
      const dayBased = (rowById.get(o.taskId)?.estimateUnit ?? creditById.get(o.taskId)?.estimateUnit) === 'days';
      for (const d of days) {
        const credit = overtimeDayCredit({ dayBased, offDay: !isBusinessDay(new Date(`${d}T00:00:00Z`), holidaysByMember.get(o.userId) ?? noHolidays), claimedMinutes: o.minutes, claimDays: days.length });
        rawOvertime.push({ target: o.taskId, user: o.userId, day: d, minutes: credit.minutes, piece: false, whole: credit.whole, claim: true });
        requestedDays.add(`${o.taskId}|${o.userId}|${d}`);
      }
    }
    // planned entirely on weekend or holiday days: overtime by itself, with no request (see autoOffDays)
    for (const ct of creditTasks) for (const who of ct.team ? ct.team.filter((m) => m.stays.some((x) => !x.to)).map((m) => m.userId) : ct.assigneeId ? [ct.assigneeId] : []) {
      if (!memberIds.includes(who)) continue;
      const hol = holidaysByMember.get(who) ?? noHolidays;
      const offDays = autoOffDays({ startDate: ct.startDate, dueDate: ct.dueDate, estimateUnit: ct.estimateUnit, category: ct.category, hasSubtasks: ct.subtasks.length > 0 }, dayKey, (k) => !isBusinessDay(new Date(`${k}T00:00:00Z`), hol), nowKey);
      for (const d of offDays) {
        if (requestedDays.has(`${ct.id}|${who}|${d}`)) continue;
        const minutes = Math.min(ct.halfDay ? 4 * 60 : 8 * 60, offDayMinutes(ct, d, new Date(), dayKey));
        if (minutes > 0) rawOvertime.push({ target: ct.id, user: who, day: d, minutes, piece: false, whole: true });
        requestedDays.add(`${ct.id}|${who}|${d}`);
      }
    }
    for (const ct of creditTasks) {
      if (ct.estimateUnit === 'hours' && !ct.offPiece) {
        for (const l of ct.timeLogs) {
          const d = dayKey(l.loggedAt);
          if (isBusinessDay(new Date(`${d}T00:00:00Z`), holidaysByMember.get(l.userId) ?? noHolidays) || requestedDays.has(`${ct.id}|${l.userId}|${d}`)) continue;
          // clocked after the end date with no approved overtime: the hours are shown, they earn no marks
          if (!inTaskWindow(d, dayKey(ct.startDate ?? ct.createdAt), ct.dueDate ? dayKey(effectiveDueDate(ct.dueDate, ct.heldDays ?? 0, holidaysByMember.get(l.userId) ?? noHolidays)) : null, ct.category === 'done' && ct.completedAt ? dayKey(ct.completedAt) : null)) continue;
          rawOvertime.push({ target: ct.id, user: l.userId, day: d, minutes: l.minutes, piece: false, whole: true });
        }
      }
      if (ct.offPiece && !requestedDays.has(`${ct.id}|${ct.offPiece.person}|${ct.offPiece.day}`)) rawOvertime.push({ target: ct.id, user: ct.offPiece.person, day: ct.offPiece.day, minutes: ct.offPiece.hours * 60, piece: true });
    }
    // the daily limit
    const overtimeEntries: Overtime[] = [];
    {
      const perDay = new Map<string, number>();
      const bucket = (e: Overtime) => `${e.user}|${e.day}|${e.piece || e.whole ? 'whole' : 'hours'}`;
      for (const e of rawOvertime) perDay.set(bucket(e), (perDay.get(bucket(e)) ?? 0) + e.minutes);
      const shared = new Map<Overtime, number>();
      for (const [key, total] of perDay) {
        const same = rawOvertime.filter((e) => bucket(e) === key);
        const cap = overtimeDayCap(!!same[0].whole, same[0].piece);
        if (total <= cap) continue;
        const parts = same[0].whole ? shareWholeHours(same.map((e) => e.minutes), cap) : same.map((e) => (e.minutes * cap) / total);
        same.forEach((e, i) => shared.set(e, parts[i]));
      }
      for (const e of rawOvertime) {
        const minutes = shared.get(e) ?? e.minutes;
        if (minutes > 0) overtimeEntries.push({ ...e, minutes });
      }
    }
    /** The overtime minutes a person has on one task, leaving out a piece finished off hours (its hours are already in the days worked): what is shown as overtime hours. */
    const overtimeMinutesExact = (user: string, target: string, inPeriod: boolean) =>
      overtimeEntries.filter((e) => !e.piece && !coveredByWork(e, creditsRef.get(e.target)?.worked) && e.user === user && e.target === target && (!inPeriod || (e.day >= rangeFromKey && e.day <= rangeEndKey && e.day <= nowKey))).reduce((a, e) => a + e.minutes, 0);
    /** The overtime minutes a person has on one task; only the days inside the period when a period is given. */
    const overtimeMinutes = (user: string, target: string, inPeriod: boolean) =>
      overtimeEntries.filter((e) => e.user === user && e.target === target && (!inPeriod || (e.day >= rangeFromKey && e.day <= rangeEndKey && e.day <= nowKey))).reduce((a, e) => a + e.minutes, 0);
    const { credits } = computeCredits(creditTasks, {
      memberIds: new Set(memberIds),
      holidaysOf: (id) => (id ? holidaysByMember.get(id) ?? noHolidays : noHolidays),
      dayKey,
      isBusinessDay,
      nowKey,
      nowAt: new Date(),
      points: style.task_points,
      basis: style.task_basis,
      // any real work at all earns the whole of a finished task (the rest of its planned effort is paid when it is completed)
      minEvidenceDays: 0.01,
      halfMarks: (key) => halfMarks(key),
      halfEdges: (key) => halfEdges(key),
      workMinutesOn: (key, from, to) => workMinutesOnDay(key, from, to),
      subtaskSharePct: settings.subtask_bonus_pct ?? 10,
    });
    // a weekend or holiday on which the task was already worked in full (a short piece finished off hours) is not counted a second time as overtime hours
    const creditsRef = credits;
    const isPieceDay = (target: string, user: string, day: string) => offPieceMinutes.get(target)?.person === user && offPieceMinutes.get(target)?.day === day;
    const coveredByWork = (e: Overtime, worked: Map<string, Map<string, number>> | undefined) =>
      isPieceDay(e.target, e.user, e.day) || !!worked?.get(e.user)?.has(e.day) && !isBusinessDay(new Date(`${e.day}T00:00:00Z`), holidaysByMember.get(e.user) ?? noHolidays);
    // A task whose only work was overtime (a weekend or holiday, claimed or planned entirely on off days) still belongs on the person's scorecard
    for (const e of overtimeEntries) {
      const c = credits.get(e.target);
      if (!c) continue;
      if (!c.people.has(e.user)) c.people.set(e.user, { days: new Map<string, number>(), total: 0 });
      // the hours of a task counted in days that were worked outside working time (a piece finished off hours is already in its worked hours)
      if (!e.piece && c.task.estimateUnit !== 'hours' && !coveredByWork(e, c.worked)) {
        const byDay = c.overtime.get(e.user) ?? new Map<string, number>();
        byDay.set(e.day, (byDay.get(e.day) ?? 0) + e.minutes);
        c.overtime.set(e.user, byDay);
      }
      // an approved claim on an hours task is paid on top of its clock: it is shown as hours too, wherever the plan counted hours are added
      if (e.claim && c.task.estimateUnit === 'hours' && !coveredByWork(e, c.worked)) {
        const offDay = !isBusinessDay(new Date(`${e.day}T00:00:00Z`), holidaysByMember.get(e.user) ?? noHolidays);
        const clocked = offDay ? (rowById.get(e.target)?.timeLogs ?? []).filter((l) => l.userId === e.user && dayKey(l.loggedAt) === e.day).reduce((a, l) => a + l.minutes, 0) : 0;
        if (e.minutes > clocked) {
          const byDay = c.auto.get(e.user) ?? new Map<string, number>();
          byDay.set(e.day, (byDay.get(e.day) ?? 0) + e.minutes - clocked);
          c.auto.set(e.user, byDay);
        }
      }
    }
    opts.creditSink?.(credits);
    if (opts.creditsOnly) return new Map();
    // the hours used come from one place (see workedHours), so the scorecard says the same as the task page and the timesheet
    const usedHours = (await usedPromise) ?? new Map<string, Map<string, Map<string, number>>>();
    /** What a working day of this task is worth. */
    const dayRateOf = (target: string): number => {
      const c = credits.get(target);
      if (!c) return 0;
      return c.rate;
    };
    const taskById = new Map(rows.map((r) => [r.id, r]));

    const waitingIds = rows.filter((r) => r.marksStatus === 'pending').map((r) => r.id);
    const reminderRows = waitingIds.length ? await this.prisma.requestReminder.findMany({ where: { kind: 'marks', targetId: { in: waitingIds } }, orderBy: { createdAt: 'asc' }, select: { targetId: true, createdAt: true } }) : [];
    const lastReminder = new Map(reminderRows.map((r) => [r.targetId, r.createdAt]));
    const deciderIds = [...new Set(rows.map((r) => r.marksDecidedById).filter((x): x is string => !!x))];
    const deciders = new Map((deciderIds.length ? await this.prisma.user.findMany({ where: { id: { in: deciderIds } }, select: { id: true, fullName: true } }) : []).map((u) => [u.id, u.fullName]));
    const monthOf = (dayKeyStr: string) => dayKeyStr.slice(0, 7);

    const reopenedBy = await this.computeReworkCounts(memberIds, start, end, settings.rework_grace_minutes);
    // what a typical call of this department lasts, from the 90 days before the period: calls are paid by their length against it
    const callReference = await this.callReference(departmentId, new Date(`${rangeFromKey}T00:00:00Z`));
    const callRows = await this.prisma.customerCall.findMany({
      // a call's date is a calendar day: it is matched against the period's days in the organisation's time (taking the date of the period's
      // first moment in universal time counted the last day of the month before again)
      where: { ownerId: { in: memberIds }, deletedAt: null, callDate: { gte: new Date(`${rangeFromKey}T00:00:00Z`), lte: new Date(`${rangeEndKey}T00:00:00Z`) } },
      select: { id: true, ownerId: true, detailsPending: true, customerName: true, callDate: true, durationMinutes: true, createdAt: true },
      orderBy: { callDate: 'asc' },
    });

    // A call earns the outside-hours tenth only when a manager approved the person's request for it: it is never automatic.
    const approvedCallOvertime = new Set((await this.prisma.callOvertimeRequest.findMany({ where: { status: 'approved', callId: { in: callRows.map((c) => c.id) } }, select: { callId: true } })).map((x) => x.callId));

    const loggedMinutes = (id: string) => (taskById.get(id)?.timeLogs ?? []).reduce((sum, l) => sum + l.minutes, 0);
    // Time worked on a weekend or a holiday is paid as overtime on its own, so it is never also counted against the planned time: only the working days' time is compared with the estimate.
    const workingLoggedMinutes = (id: string, only?: string) =>
      (taskById.get(id)?.timeLogs ?? []).filter((l) => (!only || l.userId === only) && isBusinessDay(new Date(`${dayKey(l.loggedAt)}T00:00:00Z`), holidaysByMember.get(l.userId) ?? noHolidays)).reduce((sum, l) => sum + l.minutes, 0);
    // (on a group project or a part of one's own, a person's clock is compared with their own plan, not everybody's with one person's)
    const isOverBudget = (id: string, own?: { userId: string; days?: number }) => {
      const r = taskById.get(id)!;
      const worked = workingLoggedMinutes(id, own?.userId);
      if (r.estimateUnit !== 'hours' || !r.estimateValue || worked === 0) return false;
      const est = own?.days != null ? own.days * WORKDAY_MINUTES : estimateTotalMinutes({ value: r.estimateValue, unit: r.estimateUnit, startDate: r.startDate, dueDate: r.dueDate }) ?? 0;
      return est > 0 && worked > est * tolerance;
    };

    const periodTotalDays = keysBetween(rangeFromKey, opts.fullEnd ? dayKey(opts.fullEnd) : rangeEndKey, [...holidayCache.values()][0] ?? noHolidays);
    const periodElapsedDays = rangeFromKey > asOfKey ? 0 : keysBetween(rangeFromKey, asOfKey, [...holidayCache.values()][0] ?? noHolidays);
    const provisional = periodTotalDays > 0 && periodElapsedDays < periodTotalDays * 0.5;

    // The day a person's part of a task ended: when it was completed, or (on a shared task) when they handed it over.
    const partEnd = (t: CreditTask, memberId: string, shared: boolean): Date | null => {
      const turn = t.turns?.find((x) => x.userId === memberId) ?? null;
      const done = t.category === 'done' ? t.completedAt : null;
      return shared ? (turn?.to ?? done) : done;
    };
    // Lateness is judged on the day the work was sent for review, not on the day somebody above approved it.
    const lateRefOf = (t: CreditTask, end: Date | null): Date | null =>
      end && t.reviewSubmittedAt && t.completedAt && t.reviewSubmittedAt <= t.completedAt && Math.abs(end.getTime() - t.completedAt.getTime()) < 120_000 ? t.reviewSubmittedAt : end;
    // A person who got the task after its end date had already passed is not blamed for the time before they had it.
    const gotItAfterItsEnd = (t: CreditTask, memberId: string, effDueKey: string, shared: boolean): boolean => {
      const turn = t.turns?.find((x) => x.userId === memberId) ?? null;
      let from: Date | null = null;
      if (shared) {
        if (!turn?.from || !t.turns!.some((x) => x.userId !== memberId && x.to && x.to <= turn.from!)) return false;
        from = turn.from;
      } else {
        for (const e of t.ownerEvents) if (e.to === memberId) from = e.at;
      }
      return !!from && dayKey(from) > effDueKey;
    };

    const variable = { ...DEFAULT_VARIABLE_SCORING, ...(settings.variable_scoring ?? {}) };
    const finishedMarks = variable.enabled ? variable.finished_task_marks : 0;
    const drafts = new Map<string, { member: (typeof members)[number]; target: number; measures: PersonMeasures; lift: number; card: Omit<Scorecard, 'overall_score'> }>();
    // Days a person told their team they would be away: scoring is paused for those working days (nothing is expected of them, nothing is held against them).
    const leaveRows = await this.prisma.userLeave.findMany({
      where: { userId: { in: memberIds }, fromDate: { lte: new Date(`${rangeEndKey}T00:00:00Z`) }, toDate: { gte: new Date(`${rangeFromKey}T00:00:00Z`) } },
      select: { userId: true, fromDate: true, toDate: true },
    });
    const leaveDaysOf = (memberId: string, holidays: ReadonlySet<string>, worked: ReadonlySet<string>): number => {
      const days = new Set<string>();
      for (const l of leaveRows) {
        if (l.userId !== memberId) continue;
        const from = ymd(l.fromDate) < rangeFromKey ? rangeFromKey : ymd(l.fromDate);
        const to = ymd(l.toDate) > asOfKey ? asOfKey : ymd(l.toDate);
        for (const c = new Date(`${from}T00:00:00Z`); ymd(c) <= to && days.size < 400; c.setUTCDate(c.getUTCDate() + 1)) if (isBusinessDay(c, holidays) && !worked.has(ymd(c))) days.add(ymd(c)); // a day of leave on which the person did work is not paused
      }
      return days.size;
    };

    /** Working time a task spent On Hold or In Review between two moments (used for one person's own part). */
    const waitedMinutes: ViewContext['waitedMinutes'] = (events, from, to) => {
      let total = 0;
      let since: Date | null = null;
      for (const e of [...events, { at: to, toActive: false, paused: false }]) {
        if (since) {
          const a = since > from ? since : from;
          const b = e.at < to ? e.at : to;
          if (b > a) {
            for (const c = new Date(`${dayKey(a)}T00:00:00Z`); ymd(c) <= dayKey(b) && total < 400_000; c.setUTCDate(c.getUTCDate() + 1)) if (isBusinessDay(c, noHolidays)) total += workMinutesOnDay(ymd(c), a, b);
          }
          since = null;
        }
        if (e.paused) since = e.at;
      }
      return total;
    };
    for (const member of members) {
      const holidays = holidaysByMember.get(member.id)!;
      // every task as this person sees it: a shared one is their own share or their own part (see team-view.ts)
      const viewContext: ViewContext = {
        nowKey,
        dayKey,
        endKeyOf: (due, held) => dayKey(effectiveDueDate(due, held, holidays)),
        isWorkingDay: (k) => isBusinessDay(new Date(`${k}T00:00:00Z`), holidays),
        waitedMinutes,
      };
      const views = new Map<string, TeamCredit>([...credits].map(([id, c]) => [id, creditFor(c, member.id, viewContext)]));
      const myCredits = [...views.values()].filter((c) => c.people.has(member.id));
      // Everything the person currently owns (for late open work and the manager's heads-up list), worked yet or not.
      const owned = [...views.values()].filter((c) => c.task.category !== 'done' && c.task.category !== 'cancelled' && (isOnTurn(c.task, member.id)));
      const myCalls = callRows.filter((c) => c.ownerId === member.id);
      const callsLogged = myCalls.filter((c) => !c.detailsPending && c.durationMinutes >= 1);
      const callsPending = myCalls.length - callsLogged.length;
      const reopened = reopenedBy.get(member.id) ?? new Set<string>();

      const items: ScorecardMarkItem[] = [];
      const taskItems: ScorecardTaskItem[] = [];
      let callsOutside = 0;
      const offPieces = new Set(overtimeEntries.filter((e) => e.user === member.id && e.day >= rangeFromKey && e.day <= rangeEndKey && e.day <= nowKey).map((e) => e.target)).size;
      // A call is paid by its length against a typical call of the department (like a task is paid by its effort); a call attended outside working
      // hours, once a manager approved it, earns the same as on a working day and a tenth more. At most 8 hours of calls a day count for one person.
      const scoredCalls = scoreCalls(callsLogged.map((c) => ({ id: c.id, person: member.id, day: ymd(c.callDate), minutes: c.durationMinutes, outside: approvedCallOvertime.has(c.id) })), style.call_points, callReference, outsidePct);
      // what the bonus alone added, so colleagues' targets are worked out without it
      const plainCalls = scoreCalls(callsLogged.map((c) => ({ id: c.id, person: member.id, day: ymd(c.callDate), minutes: c.durationMinutes, outside: false })), style.call_points, callReference, 0);
      const callBonusMarks = scoredCalls.reduce((a, s, n) => a + s.marks - plainCalls[n].marks, 0);
      let taskBonusMarks = 0;
      callsLogged.forEach((c, n) => {
        const offDay = approvedCallOvertime.has(c.id);
        if (offDay) callsOutside++;
        const s = scoredCalls[n];
        items.push({
          kind: 'call',
          title: c.customerName,
          date: ymd(c.callDate),
          detail: `${s.minutes} minute${s.minutes === 1 ? '' : 's'} of call (a typical call here is ${callReference} minutes, worth ${style.call_points} marks: paid for its length)${offDay ? `, +${outsidePct}% bonus because a manager approved it as outside working hours` : ''}${s.capped ? ', counted up to 8 hours of calls in a day' : ''}`,
          marks: s.marks,
        });
      });

      let onTime = 0, late = 0, overBudget = 0, reopenedCount = 0, sharedCount = 0, finishedCount = 0, recordedEarlier = 0;
      let baseTotal = 0, progressTotal = 0, completionTotal = 0;
      const delta = { on_time: 0, late: 0, over_budget: 0, reopened: 0 };
      const accuracy: number[] = [];
      let noTimeLogged = 0, noEvidence = 0, farUnderPlan = 0, handedOver = 0;

      for (const credit of myCredits) {
        const t = credit.task;
        const pc = credit.people.get(member.id)!;
        // marks never fall after the month of the end date (moved later for any wait): work done after it stays in that month
        const endDay = t.dueDate ? dayKey(effectiveDueDate(t.dueDate, t.heldDays ?? 0, holidays)) : null;
        let daysIn = 0;
        let lastDay = '';
        let movedIn = false;
        for (const [d, v] of pc.days) {
          const on = markDay(d, endDay);
          if (on >= rangeFromKey && on <= rangeEndKey) {
            daysIn += v;
            if (on > lastDay) lastDay = on;
            if (on !== d) movedIn = true;
          }
        }
        // the hours used. This period: the hours worked in this run (the days of this period are the same in every run). In all: the shared source
        // (which also holds the earlier months and the overtime), so the total says what the task page and the timesheet say.
        const usedHere = usedHours.get(t.id)?.get(member.id);
        const workedHere = credit.worked.get(member.id);
        let usedInPeriod = 0, usedAll = 0;
        if (workedHere) for (const [d, h] of workedHere) { if (d <= nowKey && d >= rangeFromKey && d <= rangeEndKey) usedInPeriod += h; }
        if (usedHere) for (const [d, h] of usedHere) { if (d <= nowKey) usedAll += h; }
        // a task counted in hours shows the time on the clock exactly as clocked (to a hundredth of an hour) plus its overtime, as the timesheet and the task page do
        const clock = credit.logged.get(member.id);
        if (clock) {
          let minsAll = 0, minsPeriod = 0;
          for (const [d, m] of clock) { if (d > nowKey) continue; minsAll += m; if (d >= rangeFromKey && d <= rangeEndKey) minsPeriod += m; }
          const otAll = overtimeMinutesExact(member.id, t.id, false);
          usedAll = Math.round(((minsAll + otAll) / 60) * 100) / 100;
          usedInPeriod = Math.round((minsPeriod / 60) * 100) / 100;
        } else if (t.estimateUnit === 'hours') {
          // nothing on the clock: an approved claim is still hours used
          const otAll = overtimeMinutesExact(member.id, t.id, false);
          usedAll += Math.round((otAll / 60) * 100) / 100;
        }
        // the small share of a main task that is earned while its subtasks are worked (see subtaskSharePct)
        let shareDays = 0;
        for (const [k, v] of credit.subtaskShare) {
          const [who, d] = k.split('|');
          const on = markDay(d, endDay);
          if (who === member.id && d <= nowKey && on >= rangeFromKey && on <= rangeEndKey) shareDays += v;
        }
        const sharedMarks = shareDays * progressShare * credit.rate;
        const progress = daysIn * progressShare * credit.rate + sharedMarks;
        // Overtime (work outside working hours) is paid by the hour below (an eighth of a working day for each hour); it used to be a flat 10% on
        // what the task earned in this period: the same 10% whether it was one hour, one day or five days.
        const outsideMinutes = overtimeMinutes(member.id, t.id, true);
        const parts: string[] = [];
        if (credit.isSubtask) parts.push(`a subtask of "${t.parent!.title}"`);
        if (movedIn) parts.push('some of this work was done after the month of its end date: those marks stay in the month of the end date');
        // (on a group project the days are shown as worked, each at the share of a day's marks it earned)
        const rawIn = credit.group ? [...credit.group.raw].reduce((a, [d, v]) => (markDay(d, endDay) >= rangeFromKey && markDay(d, endDay) <= rangeEndKey ? a + v : a), 0) : daysIn;
        if (daysIn > 0) parts.push(`${round1(rawIn)} working day${round1(rawIn) === 1 ? '' : 's'} worked in this period × ${round1((credit.rate * progressShare * daysIn) / Math.max(rawIn, 1e-9))} marks a day`);
        if (credit.group) {
          sharedCount++;
          parts.push(`group project: while two or more people are on it, each earns ${Math.round(credit.group.share * 100)}% of a day's marks`);
          if (credit.group.left) parts.push(`you are no longer on this project (since ${indianDate(credit.group.left)}): you keep the marks for your days`);
        }
        if (credit.part) parts.push(credit.part.waiting ? 'you are waiting for your turn: your part starts when the person before you hands it over' : `your own part of this task: ${round1(credit.part.days)} working day${round1(credit.part.days) === 1 ? '' : 's'}, ending ${indianDate(ymd(t.dueDate!))}`);
        if (t.collaboratorIds.length >= 2) {
          sharedCount++;
          parts.push(`shared by ${Math.max(1, workingCollaborators(t).length)} ${workingCollaborators(t).length === 1 ? 'person' : 'people'} who worked on it (someone waiting for their turn takes no share)`);
          const myTurn = (t.turns ?? []).find((x) => x.userId === member.id);
          if (myTurn && !myTurn.from) parts.push('you are waiting for your turn: it starts when the person before you finishes their part, and the marks begin then');
        } else if (credit.people.size > 1) {
          handedOver++;
          parts.push(`credit split between ${credit.people.size} people by the days each one had it`);
        }

        if (t.pendingOvertime?.has(member.id)) parts.push('an overtime request is waiting for your manager: it adds to this task only once it is approved');
        if (t.priorityBoost) parts.push(`given to you by a manager with a high priority: +${Math.round(t.priorityBoost * 100)}% marks, and a bigger deduction if it runs late`);
        // A task that runs past a month gives that month the finishing share of its days on the month's last working day, done or not.
        const record = taskById.get(t.id);
        const taskEnded = t.category === 'done' ? t.completedAt : t.category === 'cancelled' ? t.statusEvents[t.statusEvents.length - 1]?.at ?? null : null;
        const endedAt = (credit.shared ? (t.turns ?? []).find((x) => x.userId === member.id)?.to : null) ?? taskEnded;
        const monthContext = {
          nowKey,
          endedKey: endedAt ? dayKey(endedAt) : null,
          isWorkingDay: (k: string) => isBusinessDay(new Date(`${k}T00:00:00Z`), holidays),
          endMonthAsOf: (onDay: string) => {
            if (!t.dueDate) return null;
            const then = endAsOf(t.dueDate, t.heldDays ?? 0, (record as { dateNotes?: DateNote[] } | undefined)?.dateNotes ?? [], onDay, dayKey);
            return dayKey(effectiveDueDate(then.due, then.heldDays, holidays)).slice(0, 7);
          },
        };
        const states = new Map<string, ReturnType<typeof monthState>>();
        const stateOf = (month: string) => {
          if (!states.has(month)) states.set(month, monthState(month, monthContext));
          return states.get(month)!;
        };
        let givenDays = 0;
        for (const [d, v] of pc.days) {
          const on = markDay(d, endDay);
          if (d <= nowKey && on >= rangeFromKey && on <= rangeEndKey && stateOf(on.slice(0, 7)) === 'given') givenDays += v;
        }
        const givenMarks = givenDays * (1 - progressShare) * credit.rate;
        let completionBase = 0;
        let marks = 0;
        const adjustments: NonNullable<ScorecardTaskItem['adjustments']> = [];
        const adj = (kind: NonNullable<ScorecardTaskItem['adjustments']>[number]['kind'], label: string, m: number) => { if (Math.abs(m) >= 0.005) adjustments.push({ kind, label, marks: Math.round(m * 100) / 100 }); };
        if (t.category === 'cancelled') parts.push('the task was cancelled: the marks for the days worked are kept');
        if (sharedMarks >= 0.05) {
          adj('subtasks', `Its subtasks were being worked: a small share (${settings.subtask_bonus_pct ?? 10}%) of this main task's marks for those hours is still added`, sharedMarks);
          parts.push(`+${round1(sharedMarks)}: a small share while its subtasks were worked`);
        }
        // Work entered after its own end date finished on its end date, whatever day it was typed in or ticked off.
        const recordedLate = isRecordedAfterwards(t, dayKey);
        const personEnd = partEnd(t, member.id, !!credit.shared);
        const finishAt = recordedLate ? new Date(t.dueDate!.getTime() + 12 * 3600_000) : personEnd;
        const done = (t.category === 'done' || (!!credit.shared && !!personEnd)) && !!finishAt && finishAt >= start;
        const finishedInPeriod = done && finishAt! <= end;
        let counted = false;
        let earlierOnlyRow = false;
        if (done && credit.load > 0) {
          const f = pc.total > 0 ? pc.total / credit.load : 0;
          const windowShare = pc.total > 0 ? daysIn / pc.total : 0;
          // finishing early pays the unused planned days as those days pass: only the days inside this period (and already gone) count
          let earlyDays = 0;
          for (const [d, v] of credit.earlyDays) { const on = markDay(d, endDay); if (d <= nowKey && on >= rangeFromKey && on <= rangeEndKey) earlyDays += v; }
          const earlyPart = credit.rate * earlyDays * f * ((settings.early_finish_pay_pct ?? 100) / 100);
          // what the months already received at their own end is not paid again; a month that closed before the end date was moved past it
          // keeps what it had, and its share is paid with the completion instead
          const countedKey = countedFinishDay(dayKey(finishAt!), endDay);
          let restDays = daysIn - givenDays;
          for (const [d, v] of pc.days) {
            const on = markDay(d, endDay);
            const month = on.slice(0, 7);
            if (d > nowKey || month >= countedKey.slice(0, 7) || !endDay || endDay.slice(0, 7) <= month || stateOf(month) !== 'closed') continue;
            if (on >= rangeFromKey && on <= rangeEndKey) restDays -= v;
            if (countedKey >= rangeFromKey && countedKey <= rangeEndKey) restDays += v;
          }
          const workedPart = windowShare >= 0 && f >= 0 ? credit.rate * (1 - progressShare) * Math.max(0, restDays) : 0;
          completionBase = workedPart + earlyPart;
          marks = completionBase;
          // Finished in this period, but every day it was worked on is earlier (work recorded afterwards): its marks belong to that earlier period.
          const belongs = countedFinishDay(dayKey(finishAt!), endDay);
          const earlierOnly = finishedInPeriod && completionBase <= 1e-4 && credit.load > 0 && (pc.total <= 0 || belongs < rangeFromKey);
          if (earlierOnly) { recordedEarlier++; earlierOnlyRow = true; }
          counted = completionBase > 1e-4 || (finishedInPeriod && !earlierOnly);
          if (counted) {
            finishedCount++;
            if (windowShare < 1 && daysIn > 0) parts.push(`${Math.round(windowShare * 100)}% of the days it was worked fall in this period`);
            if (earlyPart > 0) {
              parts.push(`finished early: ${round1(earlyPart)} marks for the planned days it did not need`);
              adj('early', `Finished before its time: ${settings.early_finish_pay_pct ?? 100}% of the planned days it did not need are paid`, earlyPart);
            }
            if (credit.evidence !== 'calendar' && credit.budget >= 1 && !credit.group) {
              accuracy.push((100 * Math.min(credit.load, credit.budget)) / Math.max(credit.load, credit.budget));
              if (credit.load < credit.budget * 0.5) farUnderPlan++;
            }
            // A subtask added after its own end date is just recording work already done: it was never running late, so it is not marked down.
            if (recordedLate) {
              parts.push('entered after its end date, so it is counted on its own start and end dates and is not marked late');
            } else if (taskById.get(t.id)?.overdueWaived) {
              parts.push('recorded for past dates, so it is not counted as late');
            } else if (credit.noPenalty) {
              parts.push('you were not on it at its end date, so you are not marked late');
            } else if (t.dueDate) {
              const effDue = effectiveDueDate(t.dueDate, t.heldDays ?? 0, holidays);
              const lateRef = lateRefOf(t, personEnd) ?? finishAt!;
              if ((t.heldDays ?? 0) > 0) parts.push(`its end date counts ${t.heldDays} working day${t.heldDays === 1 ? '' : 's'} later because the task waited On Hold or In Review${(t as unknown as { heldMinutes?: number | null }).heldMinutes != null ? ` (${hoursText((t as unknown as { heldMinutes: number }).heldMinutes)} of working time, counted by the hour)` : ''}`);
              if (lateRef !== personEnd) parts.push('judged on the day it was sent for review, so the wait for approval is not held against you');
              if (gotItAfterItsEnd(t, member.id, dayKey(effDue), !!credit.shared)) {
                parts.push('the end date had already passed when this task was handed to you, so you are not marked late for the time before you had it');
              } else if (isOverdueOnBusinessDay(effDue, lateRef, holidays, t.graceDays ?? 1)) {
                late++;
                delta.late += marks * (lateCredit - 1);
                adj('late', `Finished after its end date: ${settings.late_credit_pct}% of the finishing marks earned`, marks * (lateCredit - 1));
                marks *= lateCredit;
                parts.push(lateCredit < 1 ? `finished late, ${settings.late_credit_pct}% of the finishing marks earned` : `finished late: ${settings.overdue_penalty_pct}% of what the task is worth is taken off`);
              } else if ((t.graceDays ?? 1) > 0 && countBusinessDaysBetween(effDue, lateRef, holidays) > 0) {
                // finished on the day of grace: not late, 
                parts.push('finished on the day of grace after the end date: not marked late');
              } else {
                onTime++;
                // when more than one person worked on it, the on-time bonus is shared equally between them (not by the days each worked)
                const people = credit.people.size;
                const bonusMarks = people > 1 ? (credit.rate * (1 - progressShare) * credit.budget * bonus) / people : marks * bonus;
                delta.on_time += bonusMarks;
                if (bonus > 0) adj('on_time', people > 1 ? `Finished on time: the ${settings.on_time_bonus_pct}% bonus is shared equally by the ${people} people who worked on it` : `Finished on time: +${settings.on_time_bonus_pct}%`, bonusMarks);
                marks += bonusMarks;
                parts.push(bonus > 0 ? (people > 1 ? `on time, +${round1(bonusMarks)} (the bonus is shared equally)` : `on time, +${settings.on_time_bonus_pct}%`) : 'on time');
              }
            }
            // asked for a lot more time than was used: a small deduction that says so (the work itself is still paid in full)
            const underPct = (settings.underuse_deduction_pct ?? 0) / 100;
            if (underPct > 0 && !credit.shared && !credit.group && credit.people.size <= 1 && credit.evidence !== 'calendar' && credit.budget >= 3 && credit.load < credit.budget * 0.4) {
              const cut = completionBase * underPct;
              adj('underuse', `Planned ${round1(credit.budget)} days but ${round1(credit.load)} were needed: a small deduction (${settings.underuse_deduction_pct}%) because more time was asked for than was used`, -cut);
              marks -= cut;
              parts.push(`asked for ${round1(credit.budget)} days and used ${round1(credit.load)}: -${settings.underuse_deduction_pct}% of the finishing marks`);
            }
            if (isOverBudget(t.id, credit.group || credit.part ? { userId: member.id, days: credit.part?.days } : undefined)) {
              overBudget++;
              delta.over_budget += marks * (overBudgetCredit - 1);
              adj('over_budget', `Over its time budget: ${settings.over_budget_credit_pct}% earned`, marks * (overBudgetCredit - 1));
              marks *= overBudgetCredit;
              parts.push(`over its time budget, ${settings.over_budget_credit_pct}% earned`);
            }
            if (reopened.has(t.id)) {
              reopenedCount++;
              delta.reopened += marks * (reworkCredit - 1);
              adj('reopened', `Reopened because the work was not satisfactory: ${settings.rework_credit_pct}% earned`, marks * (reworkCredit - 1));
              marks *= reworkCredit;
              parts.push(`reopened after finishing, ${settings.rework_credit_pct}% earned`);
            }
          } else {
            completionBase = 0;
            marks = 0;
          }
        }

        if (givenMarks > 0) {
          marks += givenMarks;
          parts.push(`+${round1(givenMarks)}: the finishing share for the days of a month that has closed, given on its last working day because the task runs on`);
        }

        // Work outside working hours: each hour earns the normal marks (an eighth of a working day), and a bonus on top of them
        const outsideWorth = credit.group
          ? overtimeEntries.filter((e) => e.user === member.id && e.target === t.id && e.day >= rangeFromKey && e.day <= rangeEndKey && e.day <= nowKey).reduce((a, e) => a + e.minutes * (credits.get(t.id)?.weigh?.(member.id, e.day) ?? 1), 0)
          : outsideMinutes;
        const dayRate = credit.group || credit.part ? credit.rate : dayRateOf(t.id);
        const outsidePay = outsideMinutes > 0 ? round1((outsideWorth / WORKDAY_MINUTES) * dayRate) : 0;
        const outsideExtra = outsideMinutes > 0 ? Math.round((outsideWorth / WORKDAY_MINUTES) * dayRate * outsidePct) / 100 : 0;
        const outsideBonus = outsidePay + outsideExtra;
        taskBonusMarks += outsideExtra;
        if (outsidePay > 0) parts.push(`${hoursText(outsideMinutes)} outside working hours: ${round1(outsidePay)} marks at the normal rate`);
        if (outsideExtra > 0) {
          adj('weekend', `Weekend or outside hours bonus: ${outsidePct}% on top of the ${round1(outsidePay)} marks for ${hoursText(outsideMinutes)}`, outsideExtra);
          parts.push(`bonus +${Math.round(outsideExtra * 100) / 100}`);
        }
        baseTotal += progress + completionBase;
        progressTotal += progress;
        completionTotal += marks + outsideBonus;
        const total = progress + marks + outsideBonus;
        if (total >= 0.05 || earlierOnlyRow) {
          const why = [...parts];
          if (earlierOnlyRow) why.push('marked Completed in this period, but it belongs to an earlier month (the month of its end date), where its marks count');
          if (!done && daysIn > 0 && t.category !== 'cancelled') why.push('not finished yet: it earns day by day now and the rest when it is finished');
          if (done && !finishedInPeriod && marks <= 0) why.push('finished after this period: only the days worked in this period count here');
          const months: { month: string; days: number; marks: number }[] = [];
          const byMonth = new Map<string, number>();
          for (const [d, v] of pc.days) if (d <= nowKey) byMonth.set(monthOf(markDay(d, endDay)), (byMonth.get(monthOf(markDay(d, endDay))) ?? 0) + v);
          const rawByMonth = new Map<string, number>();
          for (const [d, v] of credit.group?.raw ?? []) if (d <= nowKey) rawByMonth.set(monthOf(markDay(d, endDay)), (rawByMonth.get(monthOf(markDay(d, endDay))) ?? 0) + v);
          for (const [month, days] of [...byMonth].sort()) months.push({ month, days: round1(rawByMonth.get(month) ?? days), marks: round1(days * progressShare * credit.rate) });
          const bonusPart = 0;
          taskItems.push({
            task_id: t.id,
            parent_id: credit.isSubtask ? t.parent!.id : null,
            kind: credit.isSubtask ? 'subtask' : credit.hasSubtasks ? 'main' : 'task',
            subtask_bonus: bonusPart,
            priority_bonus_pct: Math.round((t.priorityBoost ?? 0) * 100),
            months,
            finish_month: finishedInPeriod && finishAt ? monthOf(dayKey(finishAt)) : null,
            marks_state: (taskById.get(t.id)?.marksStatus as 'approved' | null) ?? null,
            title: t.title,
            parent_title: credit.isSubtask ? t.parent!.title : null,
            status: earlierOnlyRow ? 'recorded_earlier' : (finishedInPeriod && counted) || (done && marks > 0) || (done && finishedInPeriod && outsideBonus > 0) ? 'finished' : t.category === 'cancelled' ? 'cancelled' : 'in_progress',
            date: finishedInPeriod ? dayKey(finishAt!) : lastDay || null,
            // whole hours only: a day is 8 hours and every credited hour is a whole one
            days_worked: workedHere || clock ? usedInPeriod / 8 : Math.round(daysIn * 8) / 8,
            hours_total: usedHere || clock || usedAll > 0 ? usedAll : Math.round(pc.total * 8),
            overtime_hours: Math.round(overtimeMinutesExact(member.id, t.id, true) / 60),
            from_days: round1(progress),
            from_finishing: round1(marks),
            marks: round1(total),
            why,
            adjustments: [...(t.priorityBoost ? [{ kind: 'priority' as const, label: `Given by a manager with a high priority: +${Math.round(t.priorityBoost * 100)}% on the marks`, marks: round1(credit.rate * credit.budget * (t.priorityBoost / (1 + t.priorityBoost))) }] : []), ...adjustments],
          });
        }
        if (total >= 0.05) {
          items.push({ kind: 'task', title: t.title, date: finishedInPeriod ? dayKey(finishAt!) : lastDay || rangeFromKey, detail: parts.join(', '), marks: round1(total) });
        }
      }

      // A task you own that has not earned anything yet (still in To-do, or just started) must still be listed, so a new task is never "missing".
      for (const credit of views.values()) {
        const t = credit.task;
        if (credit.held || credit.lump !== undefined || !isOnTurn(t, member.id)) continue;
        if (t.category !== 'todo' && t.category !== 'in_progress') continue;
        if (taskItems.some((i) => i.task_id === t.id)) continue;
        const dueKey = t.dueDate ? dayKey(t.dueDate) : null;
        if (dueKey && dueKey < rangeFromKey) continue;
        if (dayKey(t.startDate ?? t.createdAt) > rangeEndKey) continue;
        const worthDays = credit.budget > 0 ? `about ${round1(credit.rate * credit.budget)} marks in all` : 'its marks';
        taskItems.push({
          task_id: t.id,
          parent_id: credit.isSubtask ? t.parent!.id : null,
          kind: credit.isSubtask ? 'subtask' : credit.hasSubtasks ? 'main' : 'task',
          months: [],
          marks_state: null,
          title: t.title,
          parent_title: credit.isSubtask ? t.parent!.title : null,
          status: t.category === 'todo' ? 'not_started' : 'in_progress',
          date: dueKey,
          days_worked: 0,
          from_days: 0,
          from_finishing: 0,
          marks: 0,
          why: [credit.part?.waiting ? `waiting for your turn: your part starts when the person before you hands it over; it is worth ${worthDays}.` : t.category === 'todo' ? `not started yet: a task earns nothing while it is in To-do. Move it to In Progress when you start; it is worth ${worthDays}.` : `in progress, but no working day of it has been counted in this period yet. It is worth ${worthDays}.`],
        });
      }

      // Marks that wait for a manager (or were refused), and exact marks a manager gave.
      let waitingForApproval = 0;
      for (const credit of views.values()) {
        const t = credit.task;
        if (t.assigneeId !== member.id || (!credit.held && credit.lump === undefined)) continue;
        const row = taskById.get(t.id)!;
        const base = {
          task_id: t.id,
          parent_id: credit.isSubtask ? t.parent!.id : null,
          kind: (credit.isSubtask ? 'subtask' : credit.hasSubtasks ? 'main' : 'task') as 'subtask' | 'main' | 'task',
          title: t.title,
          parent_title: credit.isSubtask ? t.parent!.title : null,
          days_worked: 0,
          from_days: 0,
          months: [] as { month: string; days: number; marks: number }[],
          marks_state: (row.marksStatus as 'pending' | 'approved' | 'rejected') ?? null,
          pending_reason: (row.marksPendingReason as 'no_work' | 'past_dates' | 'under_plan' | null) ?? null,
          requested_at: row.marksRequestedAt ? row.marksRequestedAt.toISOString() : null,
          decided_by: row.marksDecidedById ? deciders.get(row.marksDecidedById) ?? null : null,
          decision_note: row.marksDecisionNote ?? null,
        };
        if (credit.held) {
          // it belongs to the month of the day it was finished (the end date when it was finished in a later month), and is listed there only
          const finishedKey = t.completedAt ? dayKey(t.completedAt) : null;
          const endKey = t.dueDate ? dayKey(effectiveDueDate(t.dueDate, t.heldDays ?? 0, holidays)) : null;
          const own = finishedKey ? countedFinishDay(finishedKey, endKey) : endKey ?? dayKey(t.createdAt);
          if (own < rangeFromKey || own > rangeEndKey) continue;
          const last = lastReminder.get(t.id) ?? null;
          const askedAt = row.marksRequestedAt ?? row.createdAt;
          const remindAt = new Date(Math.max(askedAt.getTime() + 86_400_000, last ? last.getTime() + 86_400_000 : 0));
          if (credit.held === 'pending') waitingForApproval++;
          taskItems.push({
            ...base,
            status: credit.held === 'pending' ? 'waiting_approval' : 'refused',
            date: t.completedAt ? dayKey(t.completedAt) : null,
            from_finishing: 0,
            marks: 0,
            last_reminded_at: last ? last.toISOString() : null,
            remind_at: credit.held === 'pending' ? remindAt.toISOString() : null,
            why: credit.held === 'pending'
              ? [row.marksPendingReason === 'past_dates'
                  ? 'Entered for past dates: it earns no marks until your manager approves it. You can remind them once a day.'
                  : row.marksPendingReason === 'under_plan'
                    ? 'Finished having used much less than the time it planned: your manager awards its marks or refuses them (by the end of the month). You can remind them once a day.'
                    : 'Finished without ever being moved to In Progress, so there is no recorded work: it earns no marks until your manager decides. You can remind them once a day.']
              : [`Your manager did not give marks for this${base.decision_note ? `: ${base.decision_note}` : '.'}`],
          });
        } else if (credit.lump !== undefined) {
          const creditDay = row.marksCreditDate ? ymd(row.marksCreditDate) : t.completedAt ? dayKey(t.completedAt) : null;
          if (!creditDay || creditDay < rangeFromKey || creditDay > rangeEndKey) continue;
          const given = round1(credit.lump);
          baseTotal += given;
          completionTotal += given;
          finishedCount++;
          taskItems.push({
            ...base,
            status: 'finished',
            date: creditDay,
            finish_month: monthOf(creditDay),
            awarded: given,
            from_finishing: given,
            marks: given,
            why: [`${base.decided_by ?? 'Your manager'} gave ${given} marks for this on ${creditDay.slice(8, 10)}-${creditDay.slice(5, 7)}-${creditDay.slice(0, 4)}, so they count in ${creditDay.slice(0, 7)}.${base.decision_note ? ` Note: ${base.decision_note}` : ''}`],
          });
          items.push({ kind: 'task', title: t.title, date: creditDay, detail: `marks given by ${base.decided_by ?? 'a manager'}`, marks: given });
        }
      }

      // The day a finished task is counted on: the day it was completed, or its end date when it was completed in a later month.
      const countedDayOf = (c: TaskCredit): string | null => {
        const t = c.task;
        const finish = partEnd(t, member.id, !!c.shared);
        if (!finish) return null;
        const endDay = t.dueDate ? dayKey(effectiveDueDate(t.dueDate, t.heldDays ?? 0, holidays)) : null;
        return countedFinishDay(dayKey(finish), endDay);
      };
      const finishedByThem = (c: TaskCredit) => c.task.category === 'done' || (!!c.shared && !!partEnd(c.task, member.id, true));
      const inRange = (key: string | null) => !!key && key >= rangeFromKey && key <= rangeEndKey;

      // A finished task that earned no marks in this period is still listed, so nothing finished is ever "missing".
      for (const c of views.values()) {
        const t = c.task;
        if (c.held || c.lump !== undefined || t.category !== 'done' || !isOnTurn(t, member.id)) continue;
        if (taskItems.some((i) => i.task_id === t.id) || !inRange(countedDayOf(c))) continue;
        taskItems.push({
          task_id: t.id,
          parent_id: c.isSubtask ? t.parent!.id : null,
          kind: c.isSubtask ? 'subtask' : c.hasSubtasks ? 'main' : 'task',
          months: [],
          marks_state: null,
          title: t.title,
          parent_title: c.isSubtask ? t.parent!.title : null,
          status: 'finished',
          date: countedDayOf(c),
          days_worked: 0,
          from_days: 0,
          from_finishing: 0,
          marks: 0,
          why: ['counted as finished in this period, with no marks of its own here: its working days fall in another month, or there is no counted working time behind it.'],
        });
      }

      // "Finished": tasks and subtasks counted by the month of their end date (see countedFinishDay), each once.
      for (const item of taskItems) {
        const c = item.task_id ? views.get(item.task_id) : undefined;
        if (!c || item.status === 'waiting_approval' || item.status === 'refused' || item.status === 'cancelled' || item.status === 'overdue' || item.status === 'not_started') continue;
        // marks a manager gave count in the month they were credited to
        if (c.lump !== undefined) item.counted_finished = true;
        else if (finishedByThem(c) && !c.group?.left) item.counted_finished = inRange(countedDayOf(c));
      }
      // Each task or subtask finished in the period, with work behind it, earns one more mark (so finishing more counts, not only the days).
      let finishedTotal = 0;
      for (const item of taskItems) {
        if (!item.counted_finished || item.marks <= 0 || finishedMarks <= 0) continue;
        item.marks = round1(item.marks + finishedMarks);
        item.adjustments = [...(item.adjustments ?? []), { kind: 'finished', label: `Finished: +${finishedMarks} mark${finishedMarks === 1 ? '' : 's'} for completing it`, marks: finishedMarks }];
        finishedTotal += finishedMarks;
      }

      // Finished work with no recorded work behind it earns nothing, so it never shows up above: look for it here.
      for (const c of views.values()) {
        const t = c.task;
        const mine = isOnTurn(t, member.id);
        if (!mine || t.category !== 'done' || !t.completedAt || t.completedAt < start || t.completedAt > end || c.load > 0 || c.budget <= 0 || c.held || c.lump !== undefined || overtimeMinutes(member.id, t.id, false) > 0) continue;
        if (t.estimateUnit === 'hours') noTimeLogged++;
        else noEvidence++;
      }

      // Late open work earns nothing extra yet; it is only listed. It counts once a full working day past its due date.
      const waiting = owned.filter((c) => {
        if (!c.task.dueDate || c.task.pausedByOthers || c.noPenalty) return false;
        const effDue = effectiveDueDate(c.task.dueDate, c.task.heldDays ?? 0, holidays);
        return isOverdueOnBusinessDay(effDue, asOf, holidays, c.task.graceDays ?? 1) && !gotItAfterItsEnd(c.task, member.id, dayKey(effDue), !!c.shared);
      });
      let waitingMarks = 0;
      for (const c of waiting) {
        const share = c.task.collaboratorIds.length >= 2 ? 1 / Math.max(1, workingCollaborators(c.task).length) : 1;
        const worth = round1(c.rate * (1 - progressShare) * c.budget * share);
        waitingMarks += worth;
        items.push({ kind: 'waiting', title: c.task.title, date: ymd(c.task.dueDate!), detail: `late and still open. Earns about ${worth} more marks once finished`, marks: 0 });
      }

      // The only thing that ever takes marks away: a task or subtask that ran past its end date. It is a small share of what that piece of
      // work is worth, taken once, in the period where the lateness began (the first working day after the end date). Work that was
      // recorded afterwards for dates already over is never overdue, unless a manager marked it so.
      const penaltyShare = (settings.overdue_penalty_pct ?? 0) / 100;
      let penaltyTotal = 0;
      let penalisedCount = 0;
      if (penaltyShare > 0) {
        for (const c of views.values()) {
          const t = c.task;
          if (c.noPenalty) continue;
          // a person whose part of a shared task is finished is no longer "on turn", but a late finish still counts against what they worked on
          if (!(isOnTurn(t, member.id) || c.people.has(member.id)) || !t.dueDate || c.budget <= 0 || t.category === 'cancelled') continue;
          if (taskById.get(t.id)?.overdueWaived) continue;
          const personEnd = partEnd(t, member.id, !!c.shared);
          const finished = !!personEnd;
          if (finished && isRecordedAfterwards(t, dayKey)) continue;
          // the end date it is judged against: moved later by the days it waited On Hold, and never held against somebody who got it late
          const effDue = effectiveDueDate(t.dueDate, t.heldDays ?? 0, holidays);
          if (gotItAfterItsEnd(t, member.id, dayKey(effDue), !!c.shared)) continue;
          const lateRef = lateRefOf(t, personEnd);
          const isLate = finished ? isOverdueOnBusinessDay(effDue, lateRef!, holidays, t.graceDays ?? 1) : !t.pausedByOthers && isOverdueOnBusinessDay(effDue, asOf, holidays, t.graceDays ?? 1);
          if (!isLate) continue;
          // the first working day after the end date is when it became overdue
          let since = dayKey(effDue);
          for (let n = 0; n < 14; n++) {
            const d = new Date(`${since}T00:00:00Z`);
            d.setUTCDate(d.getUTCDate() + 1);
            since = d.toISOString().slice(0, 10);
            if (isBusinessDay(new Date(`${since}T00:00:00Z`), holidays)) break;
          }
          if (since < rangeFromKey || since > rangeEndKey) continue;
          // on a shared task the deduction is a share of what this person worked on, not of the whole task
          const lateFactor = c.task.priorityBoost ? settings.priority_overdue_multiplier ?? 2 : 1; // a high-priority task given by a manager costs more when late
          const pen = round1((c.shared ? c.rate * (c.people.get(member.id)?.total ?? 0) : c.rate * c.budget) * penaltyShare * lateFactor);
          if (pen <= 0) continue;
          penaltyTotal += pen;
          penalisedCount++;
          const kindText = c.isSubtask ? `a subtask of "${t.parent!.title}"` : 'a task';
          const why = `${kindText} ${finished ? 'finished after' : 'still open after'} its end date (${ymd(effDue)}): ${settings.overdue_penalty_pct}% of what it is worth is taken off`;
          items.push({ kind: 'task', title: t.title, date: since, detail: why, marks: -pen });
          taskItems.push({
            task_id: t.id,
            parent_id: c.isSubtask ? t.parent!.id : null,
            kind: c.isSubtask ? 'subtask' : c.hasSubtasks ? 'main' : 'task',
            title: t.title,
            parent_title: c.isSubtask ? t.parent!.title : null,
            status: 'overdue',
            date: since,
            days_worked: 0,
            from_days: 0,
            from_finishing: 0,
            marks: -pen,
            why: [why],
            adjustments: [{ kind: 'overdue', label: why, marks: -pen }],
          });
        }
      }

      // ---- The daily rule (owner, 23 Dec 2026, counted from 1 Oct 2026): task marks come from the days worked, see daily-marks.ts. It replaces the
      // progress and finishing split, the +1 for finishing and the late, on-time, over-budget and rework changes. Marks a manager gave by hand stay.
      {
        const lastKey = rangeEndKey < nowKey ? rangeEndKey : nowKey;
        const days = new Map<string, DayWork[]>();
        for (const [taskId, cr] of credits) {
          if (cr.held || cr.lump != null) continue;
          const mine = new Map(usedHours.get(taskId)?.get(member.id) ?? []);
          for (const d of cr.active.get(member.id)?.keys() ?? []) if (!mine.has(d)) mine.set(d, 0);
          for (const e of overtimeEntries) if (e.user === member.id && e.target === taskId && !mine.has(e.day)) mine.set(e.day, 0);
          for (const [d, h] of mine) {
            if (d < rangeFromKey || d > lastKey) continue;
            const byHours = cr.task.estimateUnit === 'hours';
            const over = overtimeEntries.filter((e) => e.user === member.id && e.target === taskId && e.day === d && (e.piece || isPieceDay(taskId, member.id, d) || !coveredByWork(e, cr.worked))).reduce((a, e) => a + e.minutes, 0);
            // an hours-a-day task: the shared hours less the overtime hours they hold. A day-based task: the hours it was In Progress BEFORE the
            // 8 hour day was shared (every running task earns its own day; the 75% and the cap of the daily rule do the sharing)
            const overHours = over > 0 && byHours ? over / 60 : 0;
            // a piece begun and ended outside working hours is paid as overtime only
            const hours = isPieceDay(taskId, member.id, d) ? 0 : byHours ? Math.max(0, h - overHours) : cr.active.get(member.id)?.get(d) ?? 0;
            if (hours <= 0 && over <= 0) continue;
            (days.get(d) ?? days.set(d, []).get(d)!).push({ id: taskId, hours, byHours, parentId: cr.task.parent?.id ?? null, overtimeMinutes: over });
          }
        }
        const earned = new Map<string, number>();
        const lastDay = new Map<string, string>();
        // weekend, holiday and outside-hours work: the bonus on top of the normal marks of its hours
        const extra = new Map<string, { minutes: number; marks: number }>();
        for (const [d, list] of days) {
          for (const [id, m] of marksForDay(list)) {
            earned.set(id, (earned.get(id) ?? 0) + m);
            if (m > 0 && d > (lastDay.get(id) ?? '')) lastDay.set(id, d);
          }
          for (const w of list) {
            if (!w.overtimeMinutes) continue;
            const was = extra.get(w.id) ?? { minutes: 0, marks: 0 };
            const marks = (overtimeMarks(w.overtimeMinutes) * outsidePct) / 100;
            extra.set(w.id, { minutes: was.minutes + w.overtimeMinutes, marks: was.marks + marks });
            earned.set(w.id, (earned.get(w.id) ?? 0) + marks);
          }
        }
        const bonusRows = (id: string) => {
          const x = extra.get(id);
          return x && x.marks > 0 ? [{ kind: 'weekend' as const, label: `Weekend or outside hours bonus: ${outsidePct}% on top of the marks for ${hoursText(x.minutes)}`, marks: Math.round(x.marks * 100) / 100 }] : [];
        };
        const given = items.filter((i) => i.kind === 'task' && i.detail.startsWith('marks given by'));
        items.splice(0, items.length, ...items.filter((i) => i.kind !== 'task'), ...given);
        for (const [id, m] of earned) {
          const title = credits.get(id)?.task.title ?? '';
          if (m >= 0.05) items.push({ kind: 'task', title, date: lastDay.get(id) ?? rangeFromKey, detail: 'days worked in this period: 5 marks for a working day, 75% of each task when two or more run the same day, at most 20 a day, overtime on top', marks: round1(m) });
        }
        for (let n = taskItems.length - 1; n >= 0; n--) {
          const ti = taskItems[n];
          if (ti.status === 'overdue') { taskItems.splice(n, 1); continue; }
          if (given.some((g) => g.title === ti.title && g.date === ti.date)) continue; // a manager's own marks stay as they are
          const m = round1(earned.get(ti.task_id ?? '') ?? 0);
          ti.marks = m;
          ti.from_days = round1(m - (extra.get(ti.task_id ?? '')?.marks ?? 0));
          ti.from_finishing = 0;
          ti.adjustments = bonusRows(ti.task_id ?? '');
          // a row listed without marks still shows the hours used on it
          if (ti.hours_total == null) {
            const mine = [...(usedHours.get(ti.task_id ?? '')?.get(member.id) ?? [])].filter(([d, h]) => h > 0 && d <= nowKey);
            if (mine.length > 0) {
              ti.hours_total = mine.reduce((a, [, h]) => a + h, 0);
              ti.days_worked ||= mine.filter(([d]) => d >= rangeFromKey && d <= lastKey).reduce((a, [, h]) => a + h, 0) / 8;
              const t = credits.get(ti.task_id ?? '')?.task;
              const end = t?.dueDate ? dayKey(effectiveDueDate(t.dueDate, t.heldDays ?? 0, holidays)) : null;
              if (m <= 0 && end && mine.every(([d]) => d > end)) ti.why = ['These hours were used after the end date, so they are shown with no marks. Marks count from the start date to the end date.'];
            }
          }
          // an overtime-only task is never shown with 0 days
          if (!ti.days_worked && (ti.overtime_hours ?? 0) > 0) ti.days_worked = (ti.overtime_hours ?? 0) / 8;
          ti.why = m > 0 ? ['Marks from the days worked: 5 for a working day, 75% of each task when two or more run the same day, at most 20 a day, overtime on top.'] : ti.why?.length ? ti.why : ['No working days counted in this period.'];
        }
        // every task that earned marks has a row, so the rows always add up to the marks
        for (const [id, m] of earned) {
          if (m < 0.05 || taskItems.some((i) => i.task_id === id)) continue;
          const c = credits.get(id);
          if (!c) continue;
          taskItems.push({
            task_id: id,
            parent_id: c.isSubtask ? c.task.parent!.id : null,
            kind: c.isSubtask ? 'subtask' : c.hasSubtasks ? 'main' : 'task',
            months: [],
            marks_state: null,
            title: c.task.title,
            parent_title: c.isSubtask ? c.task.parent!.title : null,
            status: c.task.category === 'done' ? 'finished' : 'in_progress',
            date: lastDay.get(id) ?? rangeFromKey,
            days_worked: [...(usedHours.get(id)?.get(member.id) ?? [])].filter(([d]) => d >= rangeFromKey && d <= lastKey).reduce((acc, [, h]) => acc + h, 0) / 8,
            hours_total: [...(usedHours.get(id)?.get(member.id) ?? [])].filter(([d]) => d <= nowKey).reduce((acc, [, h]) => acc + h, 0),
            from_days: round1(m - (extra.get(id)?.marks ?? 0)),
            from_finishing: 0,
            marks: round1(m),
            adjustments: bonusRows(id),
            why: ['Marks from the days worked: 5 for a working day, 75% of each task when two or more run the same day, at most 20 a day, overtime on top.'],
          });
        }
        finishedTotal = 0;
        taskBonusMarks = [...extra].reduce((a, [id, x]) => a + ((earned.get(id) ?? 0) >= 0.05 ? x.marks : 0), 0);
        progressTotal = items.filter((i) => i.kind === 'task').reduce((a, i) => a + i.marks, 0) - taskBonusMarks;
        baseTotal = progressTotal;
        completionTotal = 0;
        onTime = 0; late = 0; overBudget = 0; reopenedCount = 0;
        penaltyTotal = 0; penalisedCount = 0;
        delta.on_time = 0; delta.late = 0; delta.over_budget = 0; delta.reopened = 0;
      }

      const callMarks = round1(items.filter((i) => i.kind === 'call').reduce((a, i) => a + i.marks, 0));
      const taskMarks = round1(items.filter((i) => i.kind === 'task').reduce((a, i) => a + i.marks, 0) + finishedTotal);
      const total = round1(callMarks + taskMarks);
      const judged = finishedCount + callsLogged.length + waiting.length + (progressTotal > 0 ? 1 : 0);
      const bestTask = [...items].filter((i) => i.kind === 'task').sort((a, b) => b.marks - a.marks)[0] ?? null;
      const bestCall = items.find((i) => i.kind === 'call') ?? null;

      // Things a manager may want to look at.
      const flags: { key: string; text: string }[] = [];
      const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
      // These two describe work that is open right now, so they only make sense for a period that includes today.
      const includesToday = rangeEndKey >= nowKey;
      const idle = includesToday ? owned.filter((c) => !c.part?.waiting && c.task.category === 'todo' && !c.isSubtask && c.task.startDate && dayKey(c.task.startDate) <= nowKey && keysBetween(dayKey(c.task.startDate), nowKey, holidays) > 3) : [];
      if (idle.length > 0) {
        flags.push({ key: 'idle', text: `${idle.length} ${plural(idle.length, 'task is', 'tasks are')} still in To Do even though the start date has passed (for example "${idle[0].task.title}"). A task earns nothing until you move it to In Progress.` });
      }
      const longHold = includesToday
        ? owned.filter((c) => {
            const r = taskById.get(c.task.id);
            return r?.status.requiresHoldReason && r.onHoldSince && keysBetween(dayKey(r.onHoldSince), nowKey, holidays) > 5;
          })
        : [];
      if (longHold.length > 0) {
        const first = taskById.get(longHold[0].task.id)!;
        flags.push({ key: 'long_hold', text: `${longHold.length} ${plural(longHold.length, 'task has', 'tasks have')} been on hold for more than 5 working days (for example "${first.title}"${first.onHoldReason ? `: ${first.onHoldReason.label}` : ''}). A task on hold earns nothing.` });
      }
      // (the 'planned too long' note is gone: marks follow the days worked, not the plan)
      if (noTimeLogged > 0) flags.push({ key: 'no_time', text: `${noTimeLogged} ${plural(noTimeLogged, 'task planned in hours was', 'tasks planned in hours were')} finished with no hours logged, so no marks could be earned. Ask your manager to add the real time.` });
      if (waitingForApproval > 0) flags.push({ key: 'marks_waiting', text: `${waitingForApproval} ${plural(waitingForApproval, 'task is', 'tasks are')} waiting for your manager to approve the marks. ${plural(waitingForApproval, 'It earns', 'They earn')} nothing until then; you can remind your manager once a day.` });
      if (noEvidence > 0) flags.push({ key: 'no_evidence', text: `${noEvidence} finished ${plural(noEvidence, 'task was', 'tasks were')} never moved to In Progress, so no work was recorded and no marks could be earned. Move a task to In Progress when you start it.` });
      if (handedOver > 0) flags.push({ key: 'handover', text: `${handedOver} ${plural(handedOver, 'task changed', 'tasks changed')} hands. Each person earns marks for the days they worked on it.` });
      if (provisional) flags.push({ key: 'provisional', text: `Only ${periodElapsedDays} of ${periodTotalDays} working days in this period have passed, so this score can change a lot.` });

      // What a fully busy person could earn here, and what counts as a full score.
      const workedDays = new Set<string>();
      for (const c of myCredits) for (const d of c.people.get(member.id)?.days.keys() ?? []) workedDays.add(d);
      const fullAvailable = rangeFromKey > asOfKey ? 0 : keysBetween(rangeFromKey, asOfKey, holidays);
      // someone who joined in the middle of the period is judged on the days since they joined, like a person on leave
      const joinedKey = member.createdAt ? dayKey(member.createdAt) : null;
      let beforeJoining = 0;
      if (joinedKey && joinedKey > rangeFromKey && fullAvailable > 0) {
        const lastBefore = new Date(`${joinedKey}T00:00:00Z`); lastBefore.setUTCDate(lastBefore.getUTCDate() - 1);
        const upTo = ymd(lastBefore) > asOfKey ? asOfKey : ymd(lastBefore);
        beforeJoining = keysBetween(rangeFromKey, upTo, holidays);
      }
      const onLeave = Math.min(fullAvailable, leaveDaysOf(member.id, holidays, workedDays) + beforeJoining);
      const available = Math.max(0, fullAvailable - onLeave);
      // a person who was away is judged on the days they were here: their numbers are lifted to what a whole period would look like
      const leaveFactor = onLeave > 0 && fullAvailable > 0 ? Math.min(2, fullAvailable / Math.max(1, available)) : 1;
      if (onLeave > 0) flags.push({ key: 'on_leave', text: `${onLeave} working ${plural(onLeave, 'day', 'days')} ${beforeJoining > 0 ? 'before you joined or on leave' : 'of leave'} in this period: scoring is paused for ${plural(onLeave, 'that day', 'those days')}, so nothing is expected of you and nothing is held against you.` });
      const target = daysBasis ? Math.max(round1(available * style.task_points * (settings.target_utilization_pct / 100)), style.task_points) : 0;

      // While the period still runs, work in progress that can still be finished inside it counts towards full marks (never towards the
      // person's own marks). Work not started, on hold, waiting for marks, or ending after the period is left out.
      let reachMarks = 0;
      if (rangeFromKey <= nowKey && rangeEndKey >= nowKey) {
        const daysLeft = keysBetween(nowKey, rangeEndKey, holidays);
        for (const c of owned) {
          const t = c.task;
          if (t.category !== 'in_progress' || c.hasSubtasks || c.held || c.lump !== undefined || !t.dueDate || taskById.get(t.id)?.status.requiresHoldReason) continue;
          const share = c.shared ? 1 / Math.max(1, workingCollaborators(t).length) : 1;
          const daysStill = Math.max(0, Math.min(c.budget - c.load, daysLeft));
          if (dayKey(effectiveDueDate(t.dueDate, t.heldDays ?? 0, holidays)) > rangeEndKey) {
            // runs past the period: the days still to come, and the finishing share this period's days receive on its last working day
            let daysInPeriod = 0;
            for (const [d, v] of c.people.get(member.id)?.days ?? []) if (d >= rangeFromKey && d <= nowKey) daysInPeriod += v;
            const monthEndPaid = nowKey >= rangeEndKey ? 0 : (1 - progressShare) * (daysInPeriod + daysStill);
            reachMarks += c.rate * (progressShare * daysStill + monthEndPaid) * share;
            continue;
          }
          reachMarks += c.rate * (c.budget * (1 - progressShare) + progressShare * daysStill) * share + finishedMarks;
        }
      }

      reachMarks = 0; // the daily rule has no 'finish it and earn the rest': nothing is still to come
      drafts.set(member.id, {
        member,
        target,
        lift: leaveFactor,
        measures: {
          taskMarks: taskMarks * leaveFactor,
          callMarks: callMarks * leaveFactor,
          taskBonus: taskBonusMarks * leaveFactor,
          callBonus: callBonusMarks * leaveFactor,
          reachMarks: reachMarks * leaveFactor,
        },
        card: {
          style: styleKey,
          marks: {
            total,
            bonus_marks: round1(taskBonusMarks + callBonusMarks),
            score: 0,
            top_marks: 0,
            calls: callMarks,
            tasks: taskMarks,
            tasks_before_quality: round1(baseTotal),
            waiting_marks: round1(waitingMarks),
            progress_marks: round1(progressTotal),
            completion_marks: round1(completionTotal),
            period: { elapsed_days: periodElapsedDays, total_days: periodTotalDays, provisional },
            target_marks: daysBasis ? round1(target) : undefined,
            target_days: daysBasis ? available : undefined,
            target_utilization_pct: daysBasis ? settings.target_utilization_pct : undefined,
            flags,
            split: null,
            adjustments: ([
              { key: 'on_time', count: onTime, marks: round1(delta.on_time) },
              { key: 'late', count: late, marks: round1(delta.late) },
              { key: 'over_budget', count: overBudget, marks: round1(delta.over_budget) },
              { key: 'reopened', count: reopenedCount, marks: round1(delta.reopened) },
              { key: 'overdue', count: penalisedCount, marks: -round1(penaltyTotal) },
            ] as const).filter((a) => a.count > 0).map((a) => ({ ...a })),
            stats: { calls: callsLogged.length, calls_pending: callsPending, calls_outside_hours: callsOutside, off_hours_pieces: offPieces, tasks: finishedCount, recorded_earlier: recordedEarlier, in_progress: taskItems.filter((i) => i.status === 'in_progress' && !i.counted_finished).length, not_started: taskItems.filter((i) => i.status === 'not_started').length, finished_tasks: taskItems.filter((i) => i.counted_finished && i.kind !== 'subtask').length, finished_subtasks: taskItems.filter((i) => i.counted_finished && i.kind === 'subtask').length, on_time: onTime, late, over_budget: overBudget, reopened: reopenedCount, shared: sharedCount, waiting: waiting.length },
            task_items: taskItems.map((i) => { const r = i.task_id ? taskById.get(i.task_id) : undefined; return r ? { ...i, created_date: dayKey(r.createdAt), start_date: r.startDate ? dayKey(r.startDate) : null, end_date: r.dueDate ? dayKey(r.dueDate) : null, finished_date: r.status.category === 'done' && r.completedAt ? dayKey(r.completedAt) : null } : i; }).sort((a, b) => Number(b.status === 'finished') - Number(a.status === 'finished') || b.marks - a.marks),
            example_task: bestTask,
            example_call: bestCall,
            rates: {
              call_points: style.call_points,
              call_reference_minutes: callReference,
              task_points: style.task_points,
              task_basis: style.task_basis,
              on_time_bonus_pct: 0,
              late_credit_pct: settings.late_credit_pct,
              overdue_penalty_pct: settings.overdue_penalty_pct,
              over_budget_credit_pct: settings.over_budget_credit_pct,
              rework_credit_pct: settings.rework_credit_pct,
              score_floor_marks: settings.score_floor_marks,
              daily_share_pct: settings.daily_share_pct,
              early_finish_pay_pct: settings.early_finish_pay_pct ?? 100,
              subtask_bonus_pct: settings.subtask_bonus_pct ?? 10,
              subtask_bonus_cap_pct: settings.subtask_bonus_cap_pct ?? 50,
            },
          },
          user_id: member.id,
          department_id: departmentId,
          range_start: start.toISOString(),
          range_end: end.toISOString(),
          sub_scores: {
            on_time_rate: onTime + late > 0 ? round1((100 * onTime) / (onTime + late)) : 0,
            estimate_accuracy: accuracy.length > 0 ? round1(accuracy.reduce((a, b) => a + b, 0) / accuracy.length) : 0,
            volume: 0,
            overdue: waiting.length === 0 ? (judged > 0 ? 100 : 0) : Math.max(0, 100 - 25 * waiting.length),
            over_budget: finishedCount > 0 ? round1(100 * (1 - overBudget / finishedCount)) : 0,
            rework: finishedCount > 0 ? round1(100 * (1 - reopenedCount / finishedCount)) : 0,
            calls: 0,
          },
          raw: {
            completed_count: finishedCount,
            on_time_count: onTime,
            overdue_count: waiting.length,
            over_budget_count: overBudget,
            reworked_count: reopenedCount,
            avg_estimate_error_pct: accuracy.length > 0 ? round1(100 - accuracy.reduce((a, b) => a + b, 0) / accuracy.length) : null,
            assessed_count: judged,
            calls_logged: callsLogged.length,
            calls_pending_details: callsPending,
          },
        },
      });
    }

    if (variable.enabled) {
      return this.scaleTeam({ drafts, style, settings, variable, daysBasis, periodTotalDays, running: rangeFromKey <= nowKey && rangeEndKey >= nowKey });
    }

    // ---- Scale to 100.
    // A working-days department is scored against what a fully busy person could earn in the period (so one person's big
    // month does not set the yardstick for everyone, and the same score means the same thing in every department). Departments
    // scored per task, and the calls side of a split, have no such yardstick and are compared with the best of their peers,
    // except that one extraordinary result may not stretch the yardstick beyond twice the median.
    const yardstick = (values: number[]): number => {
      const top = Math.max(0, ...values);
      const scored = values.filter((v) => v > 0).sort((a, b) => a - b);
      if (scored.length < OUTLIER_MIN_SCORERS) return top;
      const mid = Math.floor(scored.length / 2);
      const median = scored.length % 2 ? scored[mid] : (scored[mid - 1] + scored[mid]) / 2;
      return Math.min(top, median * OUTLIER_MEDIAN_MULTIPLE);
    };
    const all = [...drafts.values()];
    const topTotal = yardstick(all.map((d) => d.card.marks!.total));
    const topTasks = yardstick(all.map((d) => d.card.marks!.tasks));
    const topCalls = yardstick(all.map((d) => d.card.marks!.calls));
    const share = style.task_share_pct;
    const splitting = typeof share === 'number';
    let tasksPct = splitting ? share : 100;
    let callsPct = splitting ? 100 - share : 0;
    if (splitting && topCalls <= 0) { tasksPct = 100; callsPct = 0; }
    else if (splitting && topTasks <= 0 && !daysBasis) { tasksPct = 0; callsPct = 100; }
    const result = new Map<string, Scorecard>();
    for (const [id, d] of drafts) {
      const marks = d.card.marks!;
      let score: number;
      let callsScore = 0;
      let tasksScore = 0;
      const peerTaskScale = Math.max(topTasks, settings.score_floor_marks * (tasksPct / 100), 1);
      const taskScale = daysBasis ? Math.max(d.target, 1) : peerTaskScale;
      if (splitting) {
        const cScale = Math.max(topCalls, settings.score_floor_marks * (callsPct / 100), 1);
        tasksScore = Math.max(0, Math.min(100, (100 * marks.tasks) / taskScale));
        callsScore = Math.max(0, Math.min(100, (100 * marks.calls) / cScale));
        score = round1(Math.max(0, Math.min(100, (tasksScore * tasksPct + callsScore * callsPct) / 100)));
        marks.split = { tasks_pct: tasksPct, calls_pct: callsPct, tasks_score: round1(tasksScore), calls_score: round1(callsScore), top_task_marks: round1(daysBasis ? d.target : topTasks), top_call_marks: round1(topCalls) };
        marks.top_marks = round1(daysBasis ? d.target : topTotal);
      } else {
        const denominator = daysBasis ? Math.max(d.target, 1) : Math.max(topTotal, settings.score_floor_marks, 1);
        tasksScore = Math.max(0, Math.min(100, (100 * marks.total) / denominator));
        score = round1(tasksScore);
        marks.top_marks = round1(denominator);
      }
      marks.score = score;
      marks.rates.score_floor_marks = round1(daysBasis ? d.target : settings.score_floor_marks);
      d.card.sub_scores.volume = round1(tasksScore);
      d.card.sub_scores.calls = round1(callsScore);
      // medals are given to the top three of a department (see getLeaderboard); here only whether the score is still provisional
      const reward = {
        tier: null,
        next: null,
        provisional: !!d.card.marks?.period?.provisional,
      };
      result.set(id, { ...d.card, overall_score: score, reward });
    }
    return result;
  }

  private callReferenceCache = new Map<string, { at: number; v: number }>();

  /** The length of a typical call in a department (the middle of its calls in the 90 days before the period). */
  private async callReference(departmentId: string, before: Date): Promise<number> {
    const day = before.toISOString().slice(0, 10);
    const key = `${departmentId}|${day}`;
    const hit = this.callReferenceCache.get(key);
    if (hit && Date.now() - hit.at < 60 * 60_000) return hit.v;
    const from = new Date(before.getTime() - 90 * 86_400_000);
    // (if the lookup ever fails, a typical call is the standard 30 minutes rather than no score at all)
    let rows: { n: bigint; med: number | null }[] = [];
    try {
      rows = await this.prisma.$queryRaw<{ n: bigint; med: number | null }[]>`SELECT count(*) AS n, percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_minutes) AS med FROM customer_calls WHERE deleted_at IS NULL AND details_pending = false AND duration_minutes >= 5 AND department_id = ${departmentId} AND call_date >= ${from}::date AND call_date < ${day}::date`;
    } catch {
      /* the standard 30 minutes is used */
    }
    const v = callReferenceMinutes(Number(rows[0]?.n ?? 0), rows[0]?.med ?? null);
    this.callReferenceCache.set(key, { at: Date.now(), v });
    if (this.callReferenceCache.size > 200) this.callReferenceCache.clear();
    return v;
  }

  /** Scores everyone against the average of the better half of their team in this period (see variable-target.ts). */
  private scaleTeam(a: {
    drafts: Map<string, { target: number; measures: PersonMeasures; lift: number; card: Omit<Scorecard, 'overall_score'> }>;
    style: ScorecardStyle;
    settings: ScorecardSettings;
    variable: VariableScoringSettings;
    daysBasis: boolean;
    periodTotalDays: number;
    running: boolean;
  }): Map<string, Scorecard> {
    const { drafts, style, settings, variable, daysBasis } = a;
    const mode: TeamRules['mode'] = typeof style.call_bonus_pct === 'number' ? 'bonus' : typeof style.task_share_pct === 'number' ? 'balanced' : 'merged';
    const days = Math.max(1, a.periodTotalDays);
    const round1 = (v: number) => Math.round(v * 10) / 10;
    // a quiet period cannot hand out 100: full marks are never below a share of what a fully busy person could earn
    const capacity = daysBasis ? days * style.task_points * (settings.target_utilization_pct / 100) : 0;
    const rules: TeamRules = {
      mode,
      callBonusPct: style.call_bonus_pct,
      taskSharePct: style.task_share_pct,
      floorMarks: daysBasis ? Math.max(capacity * (variable.min_target_pct / 100), style.task_points) : settings.score_floor_marks,
      floorCallMarks: style.call_points * Math.max(2, days / 5),
    };
    const all = [...drafts.values()];
    const yard = teamYardstick(all.map((d) => d.measures), rules);
    const active = all.filter((d) => d.measures.taskMarks + yard.callRate * d.measures.callMarks + (d.measures.reachMarks ?? 0) > 0).length;

    const result = new Map<string, Scorecard>();
    for (const [id, d] of drafts) {
      const marks = d.card.marks!;
      const sc = teamScore(d.measures, yard, rules);
      marks.score = sc.score;
      marks.top_marks = round1(yard.fullMarks);
      marks.split = null;
      marks.variable = {
        ...forTabsOpenedEarlier(round1(yard.fullMarks), sc.workScore, mode === 'bonus' ? round1(yard.fullCallMarks) : 0),
        mode,
        full_marks: round1(yard.fullMarks),
        your_marks: sc.yourMarks,
        lift: d.lift,
        floor_applied: yard.floorApplied,
        better_half: Math.ceil(active / 2),
        open_counted: a.running,
        finished_task_marks: variable.finished_task_marks,
        call_full: mode === 'bonus' ? round1(yard.fullCallMarks) : undefined,
        call_rate: mode === 'balanced' ? Math.round(yard.callRate * 1000) / 1000 : undefined,
        call_fraction: sc.callFraction,
        call_bonus: sc.callBonus,
        call_bonus_pct: mode === 'bonus' ? style.call_bonus_pct : undefined,
      };
      marks.rates.score_floor_marks = round1(rules.floorMarks);
      d.card.sub_scores.volume = sc.workScore;
      d.card.sub_scores.calls = round1(sc.callFraction * 100);
      // medals are given to the top three of a department (see getLeaderboard); here only whether the score is still provisional
      const reward = { tier: null, next: null, provisional: !!marks.period?.provisional };
      result.set(id, { ...d.card, overall_score: sc.score, reward });
    }
    return result;
  }

  /**
   * A "reopen" has no dedicated workflow state — it's any status_changed activity entry whose `from` status was
   * done-category and whose `to` status isn't. Returns, per assignee, the ids of tasks that were reopened in the range
   * (an approximation: the assignee at the time isn't tracked). Reopening straight after finishing is a mis-click.
   */
  private async computeReworkCounts(userIds: string[], start: Date, end: Date, graceMinutes: number): Promise<Map<string, Set<string>>> {
    const statuses = await this.prisma.workflowStatus.findMany({ select: { id: true, category: true } });
    const categoryById = new Map(statuses.map((s) => [s.id, s.category]));

    const entries = await this.prisma.activityLogEntry.findMany({
      where: {
        action: 'status_changed',
        createdAt: { gte: new Date(start.getTime() - 7 * 86_400_000), lte: end },
        task: { deletedAt: null, OR: [{ assigneeId: { in: userIds } }, { workMode: 'group', collaborators: { some: { userId: { in: userIds }, status: 'accepted' } } }] },
      },
      select: { taskId: true, createdAt: true, metadata: true, task: { select: { assigneeId: true, workMode: true, collaborators: { where: { status: 'accepted' }, select: { userId: true } } } } },
      orderBy: { createdAt: 'asc' },
    });

    // From 6 Nov 2026 a finished task that is reopened counts as rework only when the manager says the work was not right.
    const REWORK_RULE_FROM = new Date('2026-11-06T00:00:00Z');
    const flagged = await this.prisma.activityLogEntry.findMany({
      where: { action: 'reopened', createdAt: { gte: REWORK_RULE_FROM, lte: new Date(end.getTime() + 3_600_000) } },
      select: { taskId: true, createdAt: true, metadata: true },
    });
    const reworkAt = new Map<string, number[]>();
    for (const e of flagged) {
      if (!e.taskId || (e.metadata as { rework?: boolean } | null)?.rework !== true) continue;
      reworkAt.set(e.taskId, [...(reworkAt.get(e.taskId) ?? []), e.createdAt.getTime()]);
    }

    const reopened = new Map<string, Set<string>>();
    const finishedAt = new Map<string, number>(); // taskId -> when it was last moved to done
    for (const entry of entries) {
      const meta = entry.metadata as { from?: string; to?: string };
      const assigneeId = entry.task?.assigneeId;
      if (!assigneeId || !meta?.to || !entry.taskId) continue;
      const toCategory = categoryById.get(meta.to);
      if (toCategory === 'done') {
        finishedAt.set(entry.taskId, entry.createdAt.getTime());
        continue;
      }
      if (meta.from && categoryById.get(meta.from) === 'done' && entry.createdAt >= start) {
        const finished = finishedAt.get(entry.taskId);
        const quickUndo = finished !== undefined && entry.createdAt.getTime() - finished < graceMinutes * 60_000;
        const notRework = entry.createdAt >= REWORK_RULE_FROM && !(reworkAt.get(entry.taskId) ?? []).some((at) => Math.abs(at - entry.createdAt.getTime()) < 120_000);
        if (!quickUndo && !notRework) {
          for (const person of peopleOf(entry.task!)) {
            const set = reopened.get(person) ?? new Set<string>();
            set.add(entry.taskId);
            reopened.set(person, set);
          }
        }
      }
    }
    return reopened;
  }

  /**
   * Work whose result cannot be scored properly, and why — so an admin can fix the record (usually with the task's
   * Adjust button). Read-only. A suggested finish date comes from the last day any work was logged.
   */
  /**
   * What a task is worth, in marks, for the person doing it, worked out from what is known before it even exists (so the create form can
   * say "worth up to X marks") and the same way while it runs. A task a manager gives with a high priority is worth more, and costs more
   * when it runs late; a task people create or take for themselves never gets that, whatever its priority.
   */
  async taskWorth(input: {
    departmentId: string;
    estimateUnit: string | null;
    estimateValue: number | null;
    startDate: Date | null;
    dueDate: Date | null;
    priority: { key: string; label: string } | null;
    assignedByHigher: boolean;
    /** True when this is one person's part of a group task: it is worth the group share (75%) of the same task given to one person. */
    group?: boolean;
    /** Working days the task has spent On Hold (or on leave): they earn no marks. */
    heldDays?: number;
    heldHalves?: number | null;
    heldMinutes?: number | null;
  }) {
    const config = await this.getConfig();
    const settings = config.settings;
    const dept = await this.prisma.department.findUnique({ where: { id: input.departmentId }, select: { name: true } });
    const styleKey = styleForDepartment(settings.department_styles, input.departmentId, dept?.name ?? '');
    if (styleKey === 'none') return null; // no scoring rules yet, so a task here is not worth marks
    const style: ScorecardStyle = { ...DEFAULT_SCORECARD_STYLES[styleKey], ...(settings.styles?.[styleKey] ?? {}) };
    const days = style.task_basis === 'days' ? effortDaysOf({ estimateValue: input.estimateValue, estimateUnit: input.estimateUnit, startDate: input.startDate, dueDate: input.dueDate, timeLogs: [] }) : 1;
    const groupShare = input.group ? (settings.group_task_pct ?? 75) / 100 : 1;
    const base = (style.task_basis === 'days' ? days * style.task_points : style.task_points) * groupShare;
    const map = settings.priority_bonus_pct ?? {};
    const bonusPct = input.assignedByHigher && input.priority ? Math.max(0, map[input.priority.key.toLowerCase()] ?? map[input.priority.label.toLowerCase()] ?? 0) : 0;
    const worth = base * (1 + bonusPct / 100);
    const lateFactor = bonusPct > 0 ? settings.priority_overdue_multiplier ?? 2 : 1;
    const round1 = (v: number) => Math.round(v * 10) / 10;
    const finishingExact = worth * (1 - settings.daily_share_pct / 100);
    return {
      /** Unrounded, so a caller can add things up without rounding errors. */
      worth_exact: worth,
      effort_days_exact: days,
      finishing_marks: round1(finishingExact),
      /** The on-time bonus is a share of the FINISHING marks (not of the whole worth). */
      on_time_bonus_marks: 0,
      worth: round1(worth),
      base_marks: round1(base),
      days: round1(days),
      marks_per_day: round1((worth / Math.max(days, 0.25)) * (settings.daily_share_pct / 100)),
      daily_share_pct: settings.daily_share_pct,
      priority_bonus_pct: bonusPct,
      priority_bonus_marks: round1(worth - base),
      late_deduction: round1(worth * ((settings.overdue_penalty_pct ?? 0) / 100) * lateFactor),
      late_deduction_pct: Math.round((settings.overdue_penalty_pct ?? 0) * lateFactor),
      subtask_bonus_each: round1((worth * (settings.subtask_bonus_pct ?? 10)) / 100),
      subtask_bonus_cap: round1((worth * (settings.subtask_bonus_cap_pct ?? 50)) / 100),
    };
  }

  /** A running (or finished) task: what it is worth and what has been earned on it so far, by each person who worked on it. */
  async taskTracker(task: {
    id: string; departmentId: string; assigneeId: string | null; createdAt: Date; startDate: Date | null; dueDate: Date | null; completedAt: Date | null;
    estimateUnit: string | null; estimateValue: number | null; assignedByHigher: boolean; priority: { key: string; label: string } | null; workMode?: string | null;
    collaborators: { userId: string; user: { fullName: string } }[]; assignee: { fullName: string } | null; marksStatus: string | null; parentTask?: { isGroup: boolean } | null; heldDays?: number; heldHalves?: number | null; heldMinutes?: number | null;
  }) {
    const single = await this.taskWorth({ departmentId: task.departmentId, estimateUnit: task.estimateUnit, estimateValue: task.estimateValue, startDate: task.startDate, dueDate: task.dueDate, priority: task.priority, assignedByHigher: task.assignedByHigher, group: !!task.parentTask?.isGroup, heldDays: task.heldDays });
    if (!single) return null;
    // a group project: each person on it earns the group share of what one person would; the task pays that to each of them
    const onProject = task.workMode === 'group' ? task.collaborators.length : 0;
    const share = onProject >= 2 ? ((await this.getConfig()).settings.group_task_pct ?? 75) / 100 : 1;
    const times = (v: number, by: number) => Math.round(v * by * 10) / 10;
    const worth = onProject >= 2
      ? { ...single, worth_exact: single.worth_exact * share * onProject, worth: times(single.worth, share * onProject), base_marks: times(single.base_marks, share * onProject), finishing_marks: times(single.finishing_marks, share * onProject), marks_per_day: times(single.marks_per_day, share), late_deduction: times((single as { late_deduction?: number }).late_deduction ?? 0, share), each_worth: times(single.worth, share), people_on_it: onProject }
      : single;
    const day = 86_400_000;
    const from = new Date(Math.min(task.startDate?.getTime() ?? Infinity, task.createdAt.getTime()) - day);
    const to = new Date(Math.max(task.dueDate?.getTime() ?? 0, task.completedAt?.getTime() ?? 0, Date.now()) + 2 * day);
    const cards = await this.computeDepartmentScorecards(task.departmentId, from, to);
    const people = new Map<string, string>();
    if (task.assigneeId && task.assignee) people.set(task.assigneeId, task.assignee.fullName);
    for (const c of task.collaborators) people.set(c.userId, c.user.fullName);
    const earnedBy: { user_id: string; name: string; marks: number }[] = [];
    for (const [uid, name] of people) {
      const items = (cards.get(uid)?.marks?.task_items ?? []).filter((i) => i.task_id === task.id);
      const marks = Math.round(items.reduce((a, i) => a + i.marks, 0) * 10) / 10;
      if (items.length > 0) earnedBy.push({ user_id: uid, name, marks });
    }
    const earned = Math.round(earnedBy.reduce((a, e) => a + e.marks, 0) * 10) / 10;
    // A finished task will earn nothing more. What it earned above or below its worth is explained: on time pays a little extra, being late,
    // over its time or reopened pays a little less.
    const finished = !!task.completedAt;
    const diff = Math.round((earned - worth.worth) * 10) / 10;
    const notes = new Set<string>();
    for (const [uid] of people) {
      for (const i of (cards.get(uid)?.marks?.task_items ?? []).filter((x) => x.task_id === task.id)) for (const w of i.why ?? []) if (/on time|late|over|reopen|budget|rework|taken off|handed|grace|asked for|weekend|cancelled|shared equally/i.test(w)) notes.add(w);
    }
    // a job that took longer than planned is credited for the extra time (a tenth more at most), which is why it can earn above its worth
    if (finished && task.estimateUnit === 'hours' && diff > 0) {
      const planned = estimateTotalMinutes({ value: task.estimateValue, unit: task.estimateUnit, startDate: task.startDate, dueDate: task.dueDate }) ?? 0;
      const logged = (await this.prisma.timeLog.aggregate({ where: { taskId: task.id }, _sum: { minutes: true } }))._sum.minutes ?? 0;
      if (planned > 0 && logged > planned) notes.add('it took more time than planned, so the extra time was credited (a tenth more at most, however long it took)');
    }
    for (const [uid] of people) {
      for (const i of (cards.get(uid)?.marks?.task_items ?? []).filter((x) => x.task_id === task.id)) {
        for (const x of i.adjustments ?? []) if (x.kind === 'finished') notes.add(`${x.marks} mark${x.marks === 1 ? '' : 's'} for completing it`);
      }
    }
    const pausedMinutes = task.heldMinutes ?? (task.heldHalves ?? (task.heldDays ?? 0) * 2) * 240;
    if (pausedMinutes > 0) notes.add(`${hoursText(pausedMinutes)} on hold, in review or on leave earn no marks (counted by the hour of the working day, 8 hours a day), even when the task is finished early; the hours on hold or in review gave the same number of extra days before its end date counts as late`);
    const settings = (await this.getConfig()).settings;
    return {
      ...worth,
      earned,
      earned_by: earnedBy,
      waiting_for_approval: task.marksStatus === 'pending',
      refused: task.marksStatus === 'rejected',
      finished,
      bonus: finished && diff > 0 ? diff : 0,
      reduced: finished && diff < 0 ? -diff : 0,
      notes: [...notes],
      on_time_bonus_pct: 0,
    };
  }

  async gaps() {
    const tasks = await this.prisma.task.findMany({
      where: { deletedAt: null, status: { category: { not: 'cancelled' } } },
      select: {
        id: true, title: true, dueDate: true, heldDays: true, completedAt: true, estimateUnit: true, estimateValue: true, assigneeId: true, parentTaskId: true, isGroup: true, marksStatus: true,
        status: { select: { category: true } },
        // (someone who is not scored, a manager for example, has nothing to put right)
        assignee: { select: { id: true, fullName: true, roles: { where: { role: { name: 'Employee' } }, select: { id: true } } } },
        timeLogs: { select: { minutes: true, loggedAt: true } },
      },
    });
    const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    const shown = indianDate;
    // a finish date the owner has already asked about (waiting, or declined by a manager) is not brought up again
    const asked = new Set((await this.prisma.taskActionRequest.findMany({ where: { actionType: 'finish_date', status: { in: ['pending', 'rejected'] } }, select: { taskId: true } })).map((r) => r.taskId));
    const items: { task_id: string; title: string; person: string; person_id: string | null; reason: string; kind: string; suggested_finish_date: string | null; fix: string }[] = [];
    for (const t of tasks) {
      if (t.isGroup || (t.assignee && t.assignee.roles && t.assignee.roles.length === 0)) continue;
      const person = t.assignee?.fullName ?? 'Nobody';
      const logged = t.timeLogs.reduce((a, l) => a + l.minutes, 0);
      const lastWork = t.timeLogs.filter((l) => l.minutes > 0).map((l) => l.loggedAt).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      // the end date it is judged against: moved by the days it waited on hold
      const due = day(t.dueDate ? effectiveDueDate(t.dueDate, t.heldDays ?? 0, getOrgHolidays()) : null);
      const done = day(t.completedAt);
      const push = (kind: string, reason: string, fix: string, suggested: string | null = null) =>
        items.push({ task_id: t.id, title: t.title, person, person_id: t.assigneeId, reason, kind, suggested_finish_date: suggested, fix });

      if (!t.assigneeId) push('no_owner', 'Nobody is assigned, so no one gets credit for it.', 'Assign the task to the person who did it.');
      // A subtask is just a start and end date inside its main task: it has no estimate, time or finish date to fill in.
      if (t.status.category === 'done' && !t.parentTaskId) {
        if (!due) push('no_due_date', 'Finished without a due date, so on-time cannot be judged.', 'Edit the dates on the task and set the due date.');
        // (marks a manager has already decided need no clock)
        if (t.estimateUnit === 'hours' && logged === 0 && !t.marksStatus) push('no_time_logged', 'Hour-based task finished with no time logged, so accuracy and budget cannot be judged.', 'Use Adjust to enter the real time spent.');
        if (!t.estimateUnit) push('no_estimate', 'No effort estimate, so accuracy and budget cannot be judged.', 'Add an estimate on the task.');
        if (due && done && done > due && !asked.has(t.id)) {
          const last = day(lastWork);
          if (last && last <= due) push('late_click', `Marked complete on ${shown(done)} but the last work was logged on ${shown(last)} (due ${shown(due)}), so it counts as late only because of the click.`, 'Open the task and ask for the finish date to be corrected.', last);
          else if (!last) push('late_unknown', `Finished on ${shown(done)}, after the due date ${shown(due)}, with no logged work to show when it was really done.`, 'Open the task and ask for the finish date to be corrected.');
        }
      }
    }
    const pending = await this.prisma.customerCall.findMany({ where: { deletedAt: null, detailsPending: true }, select: { id: true, customerName: true, ownerId: true, owner: { select: { fullName: true } } } });
    for (const c of pending) items.push({ task_id: '', title: c.customerName, person: c.owner.fullName, person_id: c.ownerId, kind: 'call_pending', reason: 'A call converted from a task still has no details, so it does not count towards the calls score.', suggested_finish_date: null, fix: 'The owner opens Calls and adds what happened and how long it went.' });
    items.sort((a, b) => a.person.localeCompare(b.person));
    return { total: items.length, items };
  }

  private deptCache = new Map<string, { at: number; value: Promise<Map<string, Scorecard>> }>();

  /** A department's scorecards for a period: a page that opens many people at the same moment (My team, a timesheet list) works it out once, not once per person. Nothing is kept afterwards. */
  private deptScorecards(departmentId: string, start: Date, end: Date): Promise<Map<string, Scorecard>> {
    const key = `${departmentId}|${start.getTime()}|${end.getTime()}`;
    const hit = this.deptCache.get(key);
    if (hit && Date.now() - hit.at < 1_500) return hit.value; // (only while the same answer is already being worked out: it is never kept afterwards, so a change shows at once)
    const value = this.computeDepartmentScorecards(departmentId, start, end, { includeInactive: true });
    this.deptCache.set(key, { at: Date.now(), value });
    const forget = () => { if (this.deptCache.get(key)?.value === value) this.deptCache.delete(key); };
    value.then(forget, forget);
    return value;
  }

  async getUserScorecard(userId: string, departmentId: string, start: Date, end: Date): Promise<Scorecard | null> {
    const all = await this.deptScorecards(departmentId, start, end);
    return all.get(userId) ?? null;
  }

  async getLeaderboard(departmentId: string, start: Date, end: Date): Promise<LeaderboardEntry[]> {
    const all = await this.deptScorecards(departmentId, start, end);
    const members = await this.prisma.user.findMany({
      where: { id: { in: [...all.keys()] } },
      select: { id: true, fullName: true, isActive: true },
    });
    const nameById = new Map(members.map((m) => [m.id, m.fullName]));
    const gone = new Set(members.filter((m) => !m.isActive).map((m) => m.id));
    // badges and appreciation, so the whole team can see them in the table (none of it changes marks)
    const recognition = await computeRecognition(this.prisma, [...all.keys()], { start, end });
    const periodKudos = await this.prisma.kudos.groupBy({ by: ['toId', 'byManager'], where: { toId: { in: [...all.keys()] }, createdAt: { gte: start, lte: end } }, _count: { _all: true } });

    const medals = [{ key: 'gold', label: 'Gold' }, { key: 'silver', label: 'Silver' }, { key: 'bronze', label: 'Bronze' }];
    const rows = [...all.values()]
      // someone who left is listed only for the periods in which they earned something: their marks stay, marked as deactivated
      .filter((s) => !gone.has(s.user_id) || s.raw.assessed_count > 0 || (s.marks?.total ?? 0) > 0)
      // people with something scored first (best score on top); people with nothing to score go last
      .sort((a, b) => Number(b.raw.assessed_count > 0) - Number(a.raw.assessed_count > 0) || b.overall_score - a.overall_score || (b.marks?.total ?? 0) - (a.marks?.total ?? 0))
      .map((s, index) => ({
        user_id: s.user_id,
        full_name: nameById.get(s.user_id) ?? 'Unknown',
        overall_score: s.overall_score,
        rank: index + 1,
        assessed_count: s.raw.assessed_count,
        reward_tier: null as { key: string; label: string } | null,
        marks: s.marks?.total ?? 0,
        outside_hours: (s.marks?.task_items ?? []).some((i) => (i.adjustments ?? []).some((a) => a.kind === 'weekend')) || ((s.marks?.stats?.calls_outside_hours ?? 0) + (s.marks?.stats?.off_hours_pieces ?? 0)) > 0,
        deactivated: gone.has(s.user_id),
        ...(() => {
          const r = recognition.get(s.user_id);
          const outside = (s.marks?.task_items ?? []).some((i) => (i.adjustments ?? []).some((a) => a.kind === 'weekend')) || ((s.marks?.stats?.calls_outside_hours ?? 0) + (s.marks?.stats?.off_hours_pieces ?? 0)) > 0;
          const mine = periodKudos.filter((k) => k.toId === s.user_id);
          const badges = [...(r?.badges ?? [])];
          if (outside) badges.unshift({ key: 'overtime', label: 'Worked outside hours', detail: 'Worked on a weekend, a holiday, or early or late in this period: thanked with extra marks on that work' });
          return {
            badges,
            on_time_streak: r?.streak ?? 0,
            appreciation: mine.reduce((a, k) => a + k._count._all, 0),
            leader_appreciation: mine.filter((k) => k.byManager).reduce((a, k) => a + k._count._all, 0),
          };
        })(),
      }));
    // Gold, Silver and Bronze: the top 3 scores of the department in this period (a tie shares the place). Someone with nothing scored, or who has left, gets none.
    const distinct: number[] = [];
    for (const r of rows) {
      if (r.deactivated || r.assessed_count <= 0 || r.overall_score <= 0) continue;
      if (!distinct.includes(r.overall_score)) distinct.push(r.overall_score);
      const place = distinct.indexOf(r.overall_score);
      if (place < 3) r.reward_tier = medals[place];
    }
    return rows;
  }
}

/** Thanks for working on a weekend or a holiday: this percentage more on the marks earned on those days. */



function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
