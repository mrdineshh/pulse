import { ForbiddenException, Injectable } from '@nestjs/common';
import { getOrgHolidays } from '@taskapp/shared-types';
import type { LeadershipRow } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { ScorecardsService } from './scorecards.service';
import { effectiveDueDate, isOverdueOnBusinessDay } from '../common/business-days.util';
import { doingWhere } from '../common/team.util';

/**
 * The leadership scorecard: managers and heads of department are not scored like employees. They are judged on how they look after the
 * people and the requests that reach them, out of 100, on five measures. A measure with nothing to judge in the month (no request came in,
 * nothing was sent for review) is left out and the rest are weighed by their weights, so doing nothing never earns full marks:
 *   - 35  answering requests (marks, time, dates, archive/delete, past entries): answered by them within two days, against all they answered
 *         plus those still waiting past two days
 *   - 20  reviewing work that was sent for review, within two days
 *   - 20  how the team they lead is doing: the average score of a manager's direct reports, or of everyone in a head's departments
 *   - 15  how much of that team's open work is not overdue (requests the leader made themselves are never held against them)
 *   - 10  being active in Pulse on working days (always judged)
 * Their own tasks are shown as an extra and do not change the score.
 */
const WITHIN_HOURS = 48;
const WAIT_LIMIT_DAYS = 2;
const DAY = 86_400_000;

const WEIGHTS = { answering: 35, reviewing: 20, team: 20, overdue: 15, activity: 10 } as const;

@Injectable()
export class LeadershipService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scorecards: ScorecardsService,
  ) {}

  /** Who the caller may see: admin/Management see every manager and head, a head sees the managers of their departments (and themselves), a manager sees themselves. */
  private async visibleScope(callerId: string): Promise<{ all: boolean; departmentIds: Set<string> }> {
    const roles = await this.prisma.userRole.findMany({ where: { userId: callerId }, select: { departmentOverride: true, role: { select: { name: true } } } });
    const names = new Set(roles.map((r) => r.role.name));
    if (names.has('Admin') || names.has('Management') || names.has('Viewer')) return { all: true, departmentIds: new Set() };
    const headOf = new Set(roles.filter((r) => r.role.name === 'Head' && r.departmentOverride).map((r) => r.departmentOverride!));
    if (headOf.size) return { all: false, departmentIds: headOf };
    if (names.has('Manager')) return { all: false, departmentIds: new Set() };
    throw new ForbiddenException('The leadership scorecard is for managers, heads of department and Management.');
  }

  async list(callerId: string, start: Date, end: Date): Promise<LeadershipRow[]> {
    const scope = await this.visibleScope(callerId);
    const leaderRoles = await this.prisma.userRole.findMany({
      where: { role: { name: { in: ['Manager', 'Head'] } }, user: { isActive: true } },
      select: { userId: true, departmentOverride: true, role: { select: { name: true } }, user: { select: { fullName: true } } },
    });
    const byUser = new Map<string, { name: string; head: boolean; depts: Set<string> }>();
    for (const r of leaderRoles) {
      const e = byUser.get(r.userId) ?? { name: r.user.fullName, head: false, depts: new Set<string>() };
      if (r.role.name === 'Head') e.head = true;
      if (r.departmentOverride) e.depts.add(r.departmentOverride);
      byUser.set(r.userId, e);
    }
    const shown = [...byUser.entries()].filter(([id, v]) => {
      if (scope.all || id === callerId) return true;
      return [...v.depts].some((d) => scope.departmentIds.has(d)) && !v.head;
    });
    const departments = new Map((await this.prisma.department.findMany({ select: { id: true, name: true } })).map((d) => [d.id, d.name]));
    const now = new Date();
    const upTo = new Date(Math.min(end.getTime(), now.getTime()));
    const statuses = await this.prisma.workflowStatus.findMany({ select: { id: true, isReviewStatus: true } });
    const reviewStatusIds = statuses.filter((s) => s.isReviewStatus).map((s) => s.id);
    const holidays = getOrgHolidays();
    const hoursBetween = (a: Date, b: Date) => Math.max(0, (b.getTime() - a.getTime()) / 3_600_000);

    const deptCards = new Map<string, Awaited<ReturnType<ScorecardsService['computeDepartmentScorecards']>>>();
    const cardsOf = async (deptId: string) => {
      if (!deptCards.has(deptId)) deptCards.set(deptId, await this.scorecards.computeDepartmentScorecards(deptId, start, end));
      return deptCards.get(deptId)!;
    };
    // a manager is judged on the people who report to them; a head on everyone in the departments they lead
    const reports = await this.prisma.user.findMany({ where: { isActive: true, managerId: { not: null } }, select: { id: true, managerId: true, primaryDepartmentId: true } });

    const rows: LeadershipRow[] = [];
    for (const [userId, v] of shown) {
      const deptIds = [...v.depts];
      const inDepts = deptIds.length ? deptIds : ['-'];

      // ── 1. requests that reached the departments in this period, and what this person did with them
      const [actions, times, backdates, subtasks, marks] = await Promise.all([
        this.prisma.taskActionRequest.findMany({ where: { task: { departmentId: { in: inDepts } }, OR: [{ createdAt: { gte: start, lte: upTo } }, { reviewerId: userId, decidedAt: { gte: start, lte: upTo } }] }, select: { createdAt: true, decidedAt: true, status: true, reviewerId: true, requesterId: true } }),
        this.prisma.taskTimeRequest.findMany({ where: { task: { departmentId: { in: inDepts } }, OR: [{ createdAt: { gte: start, lte: upTo } }, { reviewerId: userId, decidedAt: { gte: start, lte: upTo } }] }, select: { createdAt: true, decidedAt: true, status: true, reviewerId: true, requesterId: true } }),
        this.prisma.backdateRequest.findMany({ where: { departmentId: { in: inDepts }, OR: [{ createdAt: { gte: start, lte: upTo } }, { reviewerId: userId, decidedAt: { gte: start, lte: upTo } }] }, select: { createdAt: true, decidedAt: true, status: true, reviewerId: true, requesterId: true } }),
        this.prisma.subtaskChangeRequest.findMany({ where: { task: { departmentId: { in: inDepts } }, OR: [{ createdAt: { gte: start, lte: upTo } }, { reviewerId: userId, decidedAt: { gte: start, lte: upTo } }] }, select: { createdAt: true, decidedAt: true, status: true, reviewerId: true, requesterId: true } }),
        this.prisma.task.findMany({ where: { departmentId: { in: inDepts }, marksRequestedAt: { gte: start, lte: upTo } }, select: { marksRequestedAt: true, marksDecidedAt: true, marksStatus: true, marksDecidedById: true } }),
      ]);
      type Req = { asked: Date; decided: Date | null; pending: boolean; by: string | null };
      const reqs: Req[] = [
        ...[...actions, ...times, ...backdates, ...subtasks].filter((x) => x.requesterId !== userId).map((x) => ({ asked: x.createdAt, decided: x.decidedAt, pending: x.status === 'pending', by: x.reviewerId })),
        ...marks.map((x) => ({ asked: x.marksRequestedAt!, decided: x.marksDecidedAt, pending: x.marksStatus === 'pending', by: x.marksDecidedById })),
      ].filter((r) => r.asked >= start && r.asked <= upTo);
      const mine = reqs.filter((r) => !r.pending && r.by === userId && r.decided);
      const mineInTime = mine.filter((r) => hoursBetween(r.asked, r.decided!) <= WITHIN_HOURS);
      const others = reqs.filter((r) => !r.pending && r.by && r.by !== userId).length;
      const waiting = reqs.filter((r) => r.pending);
      const waitingLong = waiting.filter((r) => (now.getTime() - r.asked.getTime()) / DAY > WAIT_LIMIT_DAYS);
      const avgHours = mine.length ? mine.reduce((s, r) => s + hoursBetween(r.asked, r.decided!), 0) / mine.length : null;
      const answeringConsidered = mine.length + waitingLong.length;
      const answeringRatio = answeringConsidered ? mineInTime.length / answeringConsidered : null;

      // ── 2. work sent for review
      let reviewedMine = 0, reviewedInTime = 0;
      if (reviewStatusIds.length) {
        const decisions = await this.prisma.taskReview.findMany({ where: { reviewerId: userId, createdAt: { gte: start, lte: upTo }, task: { departmentId: { in: inDepts } } }, select: { taskId: true, createdAt: true } });
        if (decisions.length) {
          const subs = await this.prisma.activityLogEntry.findMany({ where: { taskId: { in: decisions.map((d) => d.taskId) }, action: 'status_changed' }, select: { taskId: true, createdAt: true, metadata: true }, orderBy: { createdAt: 'asc' } });
          for (const d of decisions) {
            const sent = subs.filter((s) => s.taskId === d.taskId && reviewStatusIds.includes((s.metadata as { to?: string } | null)?.to ?? '') && s.createdAt <= d.createdAt).pop();
            reviewedMine++;
            if (sent && hoursBetween(sent.createdAt, d.createdAt) <= WITHIN_HOURS) reviewedInTime++;
            else if (!sent) reviewedInTime++; // no record of when it was sent: not held against them
          }
        }
      }
      const staleInReview = deptIds.length
        ? await this.prisma.task.count({ where: { departmentId: { in: deptIds }, deletedAt: null, status: { isReviewStatus: true }, lastReviewSubmittedAt: { lt: new Date(now.getTime() - WAIT_LIMIT_DAYS * DAY) } } })
        : 0;
      const reviewingConsidered = reviewedMine + staleInReview;
      const reviewingRatio = reviewingConsidered ? reviewedInTime / reviewingConsidered : null;

      // ── 3. the team they lead
      // the team: a head's departments, or a manager's direct reports (each person counted once)
      const team = new Map<string, number | null>();
      if (v.head) {
        for (const d of deptIds) for (const [pid, c] of await cardsOf(d)) if (pid !== userId && !team.has(pid)) team.set(pid, c.raw.assessed_count > 0 ? c.overall_score : null);
      } else {
        for (const r of reports.filter((x) => x.managerId === userId)) {
          const c = r.primaryDepartmentId ? (await cardsOf(r.primaryDepartmentId)).get(r.id) : undefined;
          team.set(r.id, c && c.raw.assessed_count > 0 ? c.overall_score : null);
        }
      }
      const teamScores = [...team.values()].filter((x): x is number => x != null);
      const teamSize = team.size;
      const teamScored = teamScores.length;
      const teamAvg = teamScored ? teamScores.reduce((a, b) => a + b, 0) / teamScored : null;
      const teamIds = [...team.keys()];
      const teamRatio = teamAvg == null ? null : Math.min(1, teamAvg / 100);

      // ── 4. how much of the team's open work is not overdue
      let open = 0, overdue = 0;
      if (teamIds.length) {
        const openTasks = await this.prisma.task.findMany({
          where: { assigneeId: { in: teamIds }, deletedAt: null, isGroup: false, parentTaskId: null, dueDate: { not: null }, overdueWaived: false, onHoldSince: null, assignee: { isActive: true }, status: { category: { in: ['todo', 'in_progress'] }, isReviewStatus: false } },
          select: { dueDate: true, heldDays: true, graceDays: true },
        });
        open = openTasks.length;
        overdue = openTasks.filter((t) => isOverdueOnBusinessDay(effectiveDueDate(t.dueDate!, t.heldDays, holidays), now, holidays, t.graceDays)).length;
      }
      const overdueRatio = open ? 1 - overdue / open : null;

      // ── 5. activity on working days
      const activeRows = await this.prisma.$queryRaw<{ d: string }[]>`
        select distinct to_char((occurred_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') d
        from user_activity where user_id = ${userId} and occurred_at >= ${start} and occurred_at <= ${upTo}`;
      // weekends and holidays are not working days
      const isWork = (ymd: string) => { const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay(); return dow !== 0 && dow !== 6 && !holidays.has(ymd); };
      const activeDays = activeRows.filter((r) => isWork(r.d)).length;
      let workingDays = 0;
      for (const c = new Date(start.getTime() + 330 * 60_000); c <= new Date(upTo.getTime() + 330 * 60_000) && workingDays < 400; c.setUTCDate(c.getUTCDate() + 1)) {
        if (isWork(c.toISOString().slice(0, 10))) workingDays++;
      }
      const activityRatio = workingDays ? Math.min(1, activeDays / workingDays) : null;

      const own = await this.prisma.task.count({ where: { AND: [doingWhere(userId)], deletedAt: null, status: { category: 'done' }, completedAt: { gte: start, lte: upTo } } });
      const ownOpen = await this.prisma.task.count({ where: { AND: [doingWhere(userId)], deletedAt: null, status: { category: { notIn: ['done', 'cancelled'] } } } });

      const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
      const parts: LeadershipRow['parts'] = ([
        {
          key: 'answering', label: 'Answering requests', weight: WEIGHTS.answering, ratio: answeringRatio,
          detail: answeringConsidered
            ? `${mineInTime.length} of ${answeringConsidered} answered within 2 days${mine.length ? ` (${mine.length} answered by you${avgHours != null ? `, on average after ${Math.round(avgHours * 10) / 10} hours` : ''})` : ''}${waitingLong.length ? `; ${waitingLong.length} still waiting for more than 2 days` : ''}.`
            : `${reqs.length} ${plural(reqs.length, 'request', 'requests')} reached the department${others ? `, ${others} answered by someone else` : ''}${waiting.length ? `, ${waiting.length} waiting (not yet 2 days old)` : ''}. Nothing to judge for you yet.`,
          meaning: 'Requests are asks for marks, time, new dates, archiving or deleting, and past entries. Answering one within 2 days counts for you; one that waits more than 2 days counts against you.',
        },
        {
          key: 'reviewing', label: 'Reviewing sent work', weight: WEIGHTS.reviewing, ratio: reviewingRatio,
          detail: reviewingConsidered
            ? `${reviewedInTime} of ${reviewingConsidered} reviewed within 2 days (${reviewedMine} reviewed by you${staleInReview ? `; ${staleInReview} in the department waiting for review for more than 2 days` : ''}).`
            : 'No work was reviewed by you and none is waiting too long. Nothing to judge yet.',
          meaning: 'When someone sends work for review, approving it or sending it back within 2 days counts for you. Work that sits in review for more than 2 days counts against you.',
        },
        {
          key: 'team', label: 'How the team is doing', weight: WEIGHTS.team, ratio: teamRatio,
          detail: teamAvg == null ? `Nobody in the team (${teamSize} ${plural(teamSize, 'person', 'people')}) has anything scored yet.` : `The ${teamScored} scored ${plural(teamScored, 'person', 'people')} in the team average ${Math.round(teamAvg * 10) / 10} out of 100.`,
          meaning: 'The average score of the employees in the department(s) you lead. A team doing well shows good leadership; the score is the average out of 100.',
        },
        {
          key: 'overdue', label: 'Team work not overdue', weight: WEIGHTS.overdue, ratio: overdueRatio,
          detail: open ? `${open - overdue} of ${open} open tasks in the team are not overdue (${overdue} ${plural(overdue, 'is', 'are')} overdue now).` : 'The team has no open task with an end date, so nothing to judge.',
          meaning: 'Of the open tasks of the people you lead, how many are still within their end date. Tasks on hold or waiting for review are not counted as late.',
        },
        {
          key: 'activity', label: 'Active in Pulse', weight: WEIGHTS.activity, ratio: activityRatio,
          detail: `Used Pulse on ${activeDays} of ${workingDays} working days in this period.`,
          meaning: 'The share of working days on which you opened and used Pulse (clicking, deciding, assigning, logging).',
        },
      ] as Omit<LeadershipRow['parts'][number], 'points'>[]).map((p) => ({ ...p, points: p.ratio == null ? null : Math.round(p.ratio * p.weight * 10) / 10 }));

      const judged = parts.filter((p) => p.ratio != null);
      const judgedWeight = judged.reduce((s, p) => s + p.weight, 0);
      // only activity to go on is not enough to give a score
      const enough = judged.some((p) => p.key !== 'activity');
      const score = enough && judgedWeight > 0 ? Math.round((judged.reduce((s, p) => s + (p.ratio as number) * p.weight, 0) / judgedWeight) * 1000) / 10 : null;
      const notes: string[] = [];
      if (!enough) notes.push('Nothing came up this month that can be judged yet (no request to answer, no work to review, no scored team), so there is no score.');
      else if (judged.length < parts.length) notes.push(`Scored on ${judged.length} of ${parts.length} measures. A measure with nothing to judge is left out and does not earn or lose anything.`);

      rows.push({
        user_id: userId,
        full_name: v.name,
        role: v.head ? 'Head' : 'Manager',
        departments: deptIds.map((id) => ({ id, name: departments.get(id) ?? 'Department' })),
        score,
        judged_measures: judged.length,
        total_measures: parts.length,
        parts,
        facts: { own_tasks_done: own, own_tasks_open: ownOpen, requests_arrived: reqs.length, requests_waiting: waiting.length, team_size: teamSize },
        notes,
      });
    }
    return rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.full_name.localeCompare(b.full_name));
  }
}
