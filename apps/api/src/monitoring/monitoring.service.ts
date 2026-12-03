import { ForbiddenException, Injectable } from '@nestjs/common';
import { getOrgHolidays } from '@taskapp/shared-types';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { effectiveDueDate, isOverdueOnBusinessDay } from '../common/business-days.util';
import { grantScope } from '../common/access-grants.util';
import { can } from '../common/permissions.util';
import type { AccessTokenPayload } from '../auth/auth.service';
import { countPlannedDays } from '@taskapp/shared-types';
import { doingWhere } from '../common/team.util';

export type MonitorScope = { kind: 'org' | 'team' | 'self'; departmentIds: string[]; personIds: string[] | null };

export interface Finding {
  kind: string;
  severity: 'warn' | 'info';
  person: { id: string; name: string } | null;
  task: { id: string; title: string } | null;
  detail: string;
  /** Plain words on what to do, and who does it. */
  fix: string;
  fixed_by: 'owner' | 'manager';
}

const DAY = 86_400_000;
const hoursBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000;
const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
};

/**
 * What a person is allowed to watch. A manager or head sees the people of the departments they manage, an administrator (or anyone with an
 * organisation-wide role) sees everybody, and everyone else sees only their own work. Every list below goes through this, so nobody sees
 * somebody else's data they have no right to.
 */
@Injectable()
export class MonitoringService {
  constructor(private readonly prisma: PrismaService) {}

  async scopeOf(user: AccessTokenPayload): Promise<MonitorScope> {
    if (user.hasOrgWideRole) return { kind: 'org', departmentIds: [], personIds: null };
    const g = grantScope(user, 'monitor');
    if (g?.org) return { kind: 'org', departmentIds: [], personIds: null };
    const managed = [...new Set([...(user.departmentIds ?? []).filter((d) => can(user, 'task.delete', d)), ...(g?.departmentIds ?? [])])];
    if (managed.length > 0) {
      const people = await this.prisma.user.findMany({ where: { isActive: true, primaryDepartmentId: { in: managed } }, select: { id: true } });
      return { kind: 'team', departmentIds: managed, personIds: [...new Set([...people.map((p) => p.id), user.sub])] };
    }
    return { kind: 'self', departmentIds: [], personIds: [user.sub] };
  }

  private taskWhere(scope: MonitorScope): Prisma.TaskWhereInput {
    const base: Prisma.TaskWhereInput = { deletedAt: null, isGroup: false };
    if (scope.personIds) return { ...base, assigneeId: { in: scope.personIds } };
    return { ...base, assigneeId: { not: null } };
  }

  private async holidaysOf(assignee: { workCountry: string; workState: string } | null): Promise<ReadonlySet<string>> {
    void assignee;
    return getOrgHolidays();
  }

  // ── Needs attention ──────────────────────────────────────────────────────────

  async attention(user: AccessTokenPayload) {
    const scope = await this.scopeOf(user);
    const now = new Date();
    const holidays = getOrgHolidays();
    const link = (id: string) => `/tasks/${id}`;
    const sections: { key: string; title: string; tone: 'red' | 'amber' | 'blue'; count: number; hint: string; items: { label: string; detail: string; link: string | null }[] }[] = [];
    const add = (key: string, title: string, tone: 'red' | 'amber' | 'blue', hint: string, items: { label: string; detail: string; link: string | null }[], total?: number) => {
      if (items.length > 0 || (total ?? 0) > 0) sections.push({ key, title, tone, hint, count: total ?? items.length, items: items.slice(0, 200) });
    };
    const taskScope = this.taskWhere(scope);
    const deptTasks: Prisma.TaskWhereInput = scope.kind === 'org' ? { deletedAt: null } : scope.kind === 'team' ? { deletedAt: null, departmentId: { in: scope.departmentIds } } : { deletedAt: null, assigneeId: user.sub };

    if (scope.kind !== 'self') {
      // requests waiting for an answer (this person's to give)
      const [changes, times, actions, marks, overtime, callOvertime] = await Promise.all([
        this.prisma.subtaskChangeRequest.count({ where: { status: 'pending', task: deptTasks } }),
        this.prisma.taskTimeRequest.count({ where: { status: 'pending', task: deptTasks } }),
        this.prisma.taskActionRequest.count({ where: { status: 'pending', task: deptTasks } }),
        this.prisma.task.count({ where: { ...deptTasks, marksStatus: 'pending' } }),
        this.prisma.overtimeRequest.count({ where: { status: 'pending', task: deptTasks } }),
        this.prisma.callOvertimeRequest.count({ where: { status: 'pending', call: { deletedAt: null, ...(scope.kind === 'team' ? { departmentId: { in: scope.departmentIds } } : {}) } } }),
      ]);
      const waiting = [
        changes && { label: `${changes} change request${changes === 1 ? '' : 's'}`, detail: 'Dates, owner or type of a task', link: '/settings#requests' },
        times && { label: `${times} time request${times === 1 ? '' : 's'}`, detail: 'People asking you to add time', link: '/settings#requests' },
        actions && { label: `${actions} archive / delete request${actions === 1 ? '' : 's'}`, detail: 'Waiting for your answer', link: '/settings#requests' },
        marks && { label: `${marks} task${marks === 1 ? '' : 's'} waiting for marks`, detail: 'Give the marks or refuse them', link: '/settings#requests' },
        overtime + callOvertime > 0 && { label: `${overtime + callOvertime} overtime request${overtime + callOvertime === 1 ? '' : 's'}`, detail: 'Work done outside office hours', link: '/settings#requests' },
      ].filter(Boolean) as { label: string; detail: string; link: string }[];
      add('requests', 'Waiting for your answer', 'red', 'People cannot move on until you answer. Everything here has a Remind button on their side.', waiting, changes + times + actions + marks + overtime + callOvertime);

      // work waiting for a review for more than a day
      const inReview = await this.prisma.task.findMany({
        where: { ...taskScope, status: { isReviewStatus: true }, lastReviewSubmittedAt: { lt: new Date(now.getTime() - DAY) } },
        select: { id: true, title: true, lastReviewSubmittedAt: true, assignee: { select: { fullName: true } } },
        orderBy: { lastReviewSubmittedAt: 'asc' },
        take: 200,
      });
      add('review', 'Waiting for review for over a day', 'amber', 'The person is not blamed for the wait, but the work cannot move.', inReview.map((t) => ({ label: t.title, detail: `${t.assignee?.fullName ?? 'Someone'} · sent ${Math.round(hoursBetween(t.lastReviewSubmittedAt!, now) / 24)} day(s) ago`, link: link(t.id) })));

      // long holds
      const held = await this.prisma.task.findMany({
        where: { ...taskScope, onHoldSince: { lt: new Date(now.getTime() - 2 * DAY) } },
        select: { id: true, title: true, onHoldSince: true, onHoldWaitingOn: true, onHoldReason: { select: { label: true } }, assignee: { select: { fullName: true } } },
        orderBy: { onHoldSince: 'asc' },
        take: 200,
      });
      add('holds', 'On hold for more than two days', 'amber', 'Ask what is blocking it, and unblock it if you can.', held.map((t) => ({ label: t.title, detail: `${t.assignee?.fullName ?? 'Someone'} · ${Math.round(hoursBetween(t.onHoldSince!, now) / 24)} day(s)${t.onHoldReason ? ` · ${t.onHoldReason.label}` : ''}${t.onHoldWaitingOn ? ` · waiting on ${t.onHoldWaitingOn}` : ''}`, link: link(t.id) })));

      // shared tasks whose next person has had the turn for a day without starting
      const stalled = await this.prisma.task.findMany({
        where: { ...taskScope, collaborated: true, status: { category: 'todo' }, collaborators: { some: { part: 'active', status: 'accepted', startedAt: { lt: new Date(now.getTime() - DAY) } } } },
        select: { id: true, title: true, assignee: { select: { fullName: true } } },
        take: 200,
      });
      add('handovers', 'Handed over, but not started', 'amber', 'It is their turn on a shared task and nothing has happened for a day.', stalled.map((t) => ({ label: t.title, detail: `${t.assignee?.fullName ?? 'Someone'} has the turn`, link: link(t.id) })));
    }

    // late work: for a manager the team's, for a person their own
    const openTasks = await this.prisma.task.findMany({
      where: { ...taskScope, dueDate: { not: null }, overdueWaived: false, onHoldSince: null, status: { category: { in: ['todo', 'in_progress'] }, isReviewStatus: false }, subtaskChangeRequests: { none: { status: 'pending' } } },
      select: { id: true, title: true, dueDate: true, heldDays: true, graceDays: true, assignee: { select: { fullName: true } } },
      take: 400,
    });
    const late = openTasks.filter((t) => isOverdueOnBusinessDay(effectiveDueDate(t.dueDate!, t.heldDays, holidays), now, holidays, t.graceDays));
    add('overdue', scope.kind === 'self' ? 'Past their end date' : 'Late work', 'red', scope.kind === 'self' ? 'Ask for new dates if you need more time: nothing is taken off while a request waits for an answer.' : 'Work past the end date it is judged against.', late.map((t) => ({ label: t.title, detail: `${t.assignee?.fullName ?? 'Someone'} · end date ${t.dueDate!.toISOString().slice(0, 10).split('-').reverse().join('-')}`, link: link(t.id) })), late.length);

    // too many things In Progress at once
    const working = await this.prisma.task.groupBy({ by: ['assigneeId'], where: { ...taskScope, parentTaskId: null, status: { category: 'in_progress', requiresHoldReason: false, isReviewStatus: false } }, _count: { _all: true } });
    const heavy = working.filter((w) => w._count._all > 3 && w.assigneeId);
    if (heavy.length > 0) {
      const names = new Map((await this.prisma.user.findMany({ where: { id: { in: heavy.map((h) => h.assigneeId!) } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
      add('parallel', scope.kind === 'self' ? 'Many tasks In Progress at once' : 'Many tasks In Progress at once', 'blue', 'Every task In Progress earns, so check these are all really being worked on.', heavy.map((h) => ({ label: names.get(h.assigneeId!) ?? 'Someone', detail: `${h._count._all} tasks In Progress`, link: scope.kind === 'self' ? '/' : '/monitoring?tab=team' })));
    }

    if (scope.kind === 'self') {
      // what this person is waiting for
      const [mine1, mine2, mine3, marks] = await Promise.all([
        this.prisma.subtaskChangeRequest.count({ where: { requesterId: user.sub, status: 'pending' } }),
        this.prisma.taskTimeRequest.count({ where: { requesterId: user.sub, status: 'pending' } }),
        this.prisma.taskActionRequest.count({ where: { requesterId: user.sub, status: 'pending' } }),
        this.prisma.task.count({ where: { AND: [doingWhere(user.sub)], deletedAt: null, marksStatus: 'pending' } }),
      ]);
      const n = mine1 + mine2 + mine3 + marks;
      add('mine', 'You are waiting for an answer', 'blue', 'Each of these has a Remind button once it is a day old (Notifications, or on the task).', [
        mine1 && { label: `${mine1} change request${mine1 === 1 ? '' : 's'}`, detail: 'Waiting for your manager', link: '/notifications' },
        mine2 && { label: `${mine2} time request${mine2 === 1 ? '' : 's'}`, detail: 'Waiting for your manager', link: '/notifications' },
        mine3 && { label: `${mine3} archive / delete request${mine3 === 1 ? '' : 's'}`, detail: 'Waiting for your manager', link: '/notifications' },
        marks && { label: `${marks} task${marks === 1 ? '' : 's'} waiting for marks`, detail: 'Your manager decides', link: '/scorecard' },
      ].filter(Boolean) as { label: string; detail: string; link: string }[], n);
      const turn = await this.prisma.task.findMany({
        where: { assigneeId: user.sub, deletedAt: null, collaborated: true, OR: [{ workMode: null }, { workMode: { not: 'group' } }], status: { category: 'todo' } },
        select: { id: true, title: true },
        take: 100,
      });
      add('myturn', 'It is your turn on a shared task', 'amber', 'Start it, or ask for more time or a different type before you do.', turn.map((t) => ({ label: t.title, detail: 'Your turn', link: link(t.id) })));
    }

    // things to fix in the data (for a manager: the team's; for a person: their own)
    const findings = await this.findings(scope);
    if (findings.length > 0) add('quality', scope.kind === 'self' ? 'Things to fix on your tasks' : 'Data to fix', 'blue', 'See the Data quality tab for the reasons and what to do.', findings.slice(0, 200).map((f) => ({ label: f.task?.title ?? f.person?.name ?? '', detail: f.detail, link: f.task ? link(f.task.id) : '/monitoring?tab=quality' })), findings.length);

    const order = { red: 0, amber: 1, blue: 2 } as const;
    sections.sort((a, b) => order[a.tone] - order[b.tone]);
    return { scope: scope.kind, sections };
  }

  // ── Data quality ─────────────────────────────────────────────────────────────

  async dataQuality(user: AccessTokenPayload) {
    const scope = await this.scopeOf(user);
    const findings = await this.findings(scope);
    const counts: Record<string, number> = {};
    for (const f of findings) counts[f.kind] = (counts[f.kind] ?? 0) + 1;
    return { scope: scope.kind, total: findings.length, counts, findings: findings.slice(0, 300) };
  }

  /** Patterns that make marks unreliable or work hard to follow, each with a plain reason and who fixes it. */
  private async findings(scope: MonitorScope): Promise<Finding[]> {
    const now = new Date();
    const since = new Date(now.getTime() - 60 * DAY);
    const holidays = getOrgHolidays();
    const who = (a: { id: string; fullName: string } | null) => (a ? { id: a.id, name: a.fullName } : null);
    const rows = await this.prisma.task.findMany({
      where: {
        ...this.taskWhere(scope),
        OR: [{ completedAt: { gte: since } }, { completedAt: null, status: { category: { in: ['todo', 'in_progress'] } } }],
      },
      select: {
        id: true, title: true, parentTaskId: true, createdAt: true, completedAt: true, startDate: true, dueDate: true, estimateUnit: true, estimateValue: true,
        heldDays: true, graceDays: true, onHoldSince: true, overdueWaived: true, enteredForPastDates: true, marksStatus: true, marksPendingReason: true, marksRequestedAt: true, collaborated: true,
        status: { select: { category: true, isReviewStatus: true, requiresHoldReason: true } },
        assignee: { select: { id: true, fullName: true } },
        timeLogs: { where: { loggedAt: { gte: new Date(now.getTime() - 5 * DAY) } }, select: { minutes: true } },
        subtaskChangeRequests: { where: { status: 'pending' }, select: { id: true }, take: 1 },
      },
      take: 3000,
    });
    const out: Finding[] = [];
    const push = (f: Finding) => out.push(f);
    for (const t of rows) {
      const person = who(t.assignee);
      const task = { id: t.id, title: t.title };
      const done = t.status.category === 'done' && !!t.completedAt;
      // a subtask finished within minutes of being created: nothing was worked, yet it pays a bonus
      if (t.parentTaskId && done && t.completedAt!.getTime() - t.createdAt.getTime() < 5 * 60_000) {
        push({ kind: 'instant_subtask', severity: 'warn', person, task, detail: `Subtask finished ${Math.max(1, Math.round((t.completedAt!.getTime() - t.createdAt.getTime()) / 60_000))} minute(s) after it was created`, fix: 'Check the work was really done. Subtasks should be created when the work starts, and moved to In Progress.', fixed_by: 'manager' });
      }
      // finished without ever being worked
      if (done && t.marksPendingReason === 'no_work') {
        push({ kind: 'no_work', severity: 'warn', person, task, detail: 'Finished without ever being moved to In Progress, and no time was logged', fix: 'Move tasks to In Progress when you start them. Marks for this one needed a manager to decide.', fixed_by: 'owner' });
      }
      // hours-per-day task In Progress but nothing on the clock
      if (!done && t.estimateUnit === 'hours' && t.status.category === 'in_progress' && !t.status.isReviewStatus && !t.status.requiresHoldReason && t.timeLogs.reduce((a, l) => a + l.minutes, 0) === 0 && t.createdAt.getTime() < now.getTime() - 3 * DAY) {
        push({ kind: 'nothing_logged', severity: 'warn', person, task, detail: 'In Progress, but nothing has been on the work clock for days', fix: 'Clock in while you work on it, or put it on hold if you are not working on it. An hours-per-day task earns only for the time logged.', fixed_by: 'owner' });
      }
      // open, long past its end date, and nobody has asked for new dates
      if (!done && t.dueDate && !t.overdueWaived && !t.onHoldSince && !t.status.isReviewStatus && t.subtaskChangeRequests.length === 0) {
        const eff = effectiveDueDate(t.dueDate, t.heldDays, holidays);
        if (isOverdueOnBusinessDay(eff, new Date(now.getTime() - 5 * DAY), holidays, t.graceDays)) {
          push({ kind: 'stale_overdue', severity: 'warn', person, task, detail: `Open and more than a week past its end date (${eff.toISOString().slice(0, 10).split('-').reverse().join('-')})`, fix: 'Finish it, or ask for new dates: a request for more time stops the late marks while it waits.', fixed_by: 'owner' });
        }
      }
      // on hold for a long time
      if (t.onHoldSince && t.onHoldSince.getTime() < now.getTime() - 5 * DAY) {
        push({ kind: 'long_hold', severity: 'info', person, task, detail: `On hold for ${Math.round(hoursBetween(t.onHoldSince, now) / 24)} days`, fix: 'Say what it is waiting for, and ask your manager to unblock it.', fixed_by: 'manager' });
      }
      // waiting for marks for several days
      if (t.marksStatus === 'pending' && t.marksRequestedAt && t.marksRequestedAt.getTime() < now.getTime() - 2 * DAY) {
        push({ kind: 'marks_waiting', severity: 'info', person, task, detail: `Marks have been waiting ${Math.round(hoursBetween(t.marksRequestedAt, now) / 24)} days for a decision`, fix: 'The manager gives the marks or refuses them. The person can press Remind.', fixed_by: 'manager' });
      }
      // entered for old dates
      if (t.enteredForPastDates && t.createdAt.getTime() > now.getTime() - 30 * DAY) {
        push({ kind: 'backdated', severity: 'info', person, task, detail: 'Entered for dates that were already past', fix: 'Fine when it was forgotten. Check the dates are right: they decide which month the marks go to.', fixed_by: 'manager' });
      }
    }
    // a shared task that is finished but somebody was never given a turn
    const finishedShared = await this.prisma.taskCollaborator.findMany({
      where: { part: 'waiting', status: 'accepted', task: { ...this.taskWhere(scope), status: { category: 'done' }, completedAt: { gte: since } } },
      select: { task: { select: { id: true, title: true } }, user: { select: { id: true, fullName: true } } },
      take: 50,
    });
    for (const c of finishedShared) push({ kind: 'turn_skipped', severity: 'warn', person: { id: c.user.id, name: c.user.fullName }, task: c.task, detail: 'The task was completed before this person got their turn', fix: 'A shared task is passed on with "Hand over". Check the work they were to do.', fixed_by: 'manager' });
    // too many things at once, per person
    const working = rows.filter((t) => t.status.category === 'in_progress' && !t.status.requiresHoldReason && !t.status.isReviewStatus && !t.parentTaskId);
    const perPerson = new Map<string, { name: string; n: number }>();
    for (const t of working) if (t.assignee) perPerson.set(t.assignee.id, { name: t.assignee.fullName, n: (perPerson.get(t.assignee.id)?.n ?? 0) + 1 });
    for (const [id, v] of perPerson) if (v.n > 3) push({ kind: 'too_many_at_once', severity: 'info', person: { id, name: v.name }, task: null, detail: `${v.n} tasks are In Progress at the same time`, fix: 'Every task In Progress earns. Move the ones not being worked on to On Hold or To Do.', fixed_by: 'owner' });
    return out;
  }

  // ── Team health (managers and above) ────────────────────────────────────────

  async team(user: AccessTokenPayload) {
    const scope = await this.scopeOf(user);
    if (scope.kind === 'self') throw new ForbiddenException('Only a manager or an administrator can see how the team is doing.');
    const now = new Date();
    const holidays = getOrgHolidays();
    const people = await this.prisma.user.findMany({ where: { isActive: true, roles: { none: { role: { name: 'Viewer' } } }, ...(scope.personIds ? { id: { in: scope.personIds } } : {}) }, select: { id: true, fullName: true } });
    const nameOf = new Map(people.map((p) => [p.id, p.fullName]));

    // 1. how many things each person has In Progress
    const working = await this.prisma.task.groupBy({ by: ['assigneeId'], where: { ...this.taskWhere(scope), parentTaskId: null, status: { category: 'in_progress', requiresHoldReason: false, isReviewStatus: false } }, _count: { _all: true } });
    // a group project In Progress is also in progress for the others on it
    const perPerson = new Map(working.filter((w) => w.assigneeId).map((w) => [w.assigneeId!, w._count._all]));
    const projects = await this.prisma.task.findMany({
      where: { AND: [this.taskWhere(scope), { workMode: 'group', parentTaskId: null, status: { category: 'in_progress', requiresHoldReason: false, isReviewStatus: false } }] },
      select: { assigneeId: true, collaborators: { where: { status: 'accepted' }, select: { userId: true } } },
    });
    for (const t of projects) for (const c of t.collaborators) if (c.userId !== t.assigneeId) perPerson.set(c.userId, (perPerson.get(c.userId) ?? 0) + 1);
    const load = [...perPerson].map(([id, n]) => ({ person_id: id, name: nameOf.get(id) ?? 'Someone', in_progress: n, heavy: n > 3 })).sort((a, b) => b.in_progress - a.in_progress);

    // 2. how closely the plan matched what happened (tasks finished in the last 90 days)
    const finished = await this.prisma.task.findMany({
      where: { ...this.taskWhere(scope), parentTaskId: null, collaborated: false, status: { category: 'done' }, completedAt: { gte: new Date(now.getTime() - 90 * DAY) }, startDate: { not: null }, dueDate: { not: null } },
      select: { assigneeId: true, startDate: true, dueDate: true, heldDays: true, graceDays: true, completedAt: true, lastReviewSubmittedAt: true },
      take: 3000,
    });
    const acc = new Map<string, { n: number; onTime: number; sum: number }>();
    for (const t of finished) {
      const planned = countPlannedDays(t.startDate!, t.dueDate!);
      const end = t.lastReviewSubmittedAt && t.lastReviewSubmittedAt <= t.completedAt! ? t.lastReviewSubmittedAt : t.completedAt!;
      const actual = countPlannedDays(t.startDate!, end);
      const a = acc.get(t.assigneeId!) ?? { n: 0, onTime: 0, sum: 0 };
      a.n++;
      a.sum += Math.min(planned, actual) / Math.max(planned, actual);
      if (!isOverdueOnBusinessDay(effectiveDueDate(t.dueDate!, t.heldDays, holidays), end, holidays, t.graceDays)) a.onTime++;
      acc.set(t.assigneeId!, a);
    }
    const accuracy = [...acc].map(([id, a]) => ({ person_id: id, name: nameOf.get(id) ?? 'Someone', finished: a.n, on_time_pct: Math.round((a.onTime / a.n) * 100), plan_accuracy_pct: Math.round((a.sum / a.n) * 100) })).sort((a, b) => a.plan_accuracy_pct - b.plan_accuracy_pct);

    // 3. how fast the people who decide answer (last 30 days)
    const from = new Date(now.getTime() - 30 * DAY);
    const deptTasks: Prisma.TaskWhereInput = scope.kind === 'org' ? { deletedAt: null } : { deletedAt: null, departmentId: { in: scope.departmentIds } };
    const [times, actions, changes, marks] = await Promise.all([
      this.prisma.taskTimeRequest.findMany({ where: { decidedAt: { gte: from }, reviewerId: { not: null }, task: deptTasks }, select: { createdAt: true, decidedAt: true, reviewerId: true } }),
      this.prisma.taskActionRequest.findMany({ where: { decidedAt: { gte: from }, reviewerId: { not: null }, task: deptTasks }, select: { createdAt: true, decidedAt: true, reviewerId: true } }),
      this.prisma.subtaskChangeRequest.findMany({ where: { decidedAt: { gte: from }, reviewerId: { not: null }, task: deptTasks }, select: { createdAt: true, decidedAt: true, reviewerId: true } }),
      this.prisma.task.findMany({ where: { ...deptTasks, marksDecidedAt: { gte: from }, marksDecidedById: { not: null }, marksRequestedAt: { not: null } }, select: { marksRequestedAt: true, marksDecidedAt: true, marksDecidedById: true } }),
    ]);
    const byDecider = new Map<string, number[]>();
    const take = (id: string | null, a: Date | null, b: Date | null) => { if (id && a && b) byDecider.set(id, [...(byDecider.get(id) ?? []), hoursBetween(a, b)]); };
    for (const r of [...times, ...actions, ...changes]) take(r.reviewerId, r.createdAt, r.decidedAt);
    for (const r of marks) take(r.marksDecidedById, r.marksRequestedAt, r.marksDecidedAt);
    const deciderNames = new Map((await this.prisma.user.findMany({ where: { id: { in: [...byDecider.keys()] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    const responses = [...byDecider].map(([id, hrs]) => ({ person_id: id, name: deciderNames.get(id) ?? 'Someone', answered: hrs.length, median_hours: median(hrs), slowest_hours: Math.round(Math.max(...hrs) * 10) / 10 })).sort((a, b) => (b.median_hours ?? 0) - (a.median_hours ?? 0));

    // Everybody who can answer is listed, also those who have not answered anything yet (they show with no answers), so nobody is missing from the table.
    const approvers = await this.prisma.user.findMany({
      where: {
        isActive: true,
        roles: { some: { role: { name: { in: ['Admin', 'Head', 'Manager'] } } } },
        ...(scope.kind === 'org' ? {} : { OR: [{ primaryDepartmentId: { in: scope.departmentIds } }, { departments: { some: { departmentId: { in: scope.departmentIds } } } }] }),
      },
      select: { id: true, fullName: true },
    });
    for (const a of approvers) {
      if (!responses.some((r) => r.person_id === a.id)) responses.push({ person_id: a.id, name: a.fullName, answered: 0, median_hours: null as unknown as number, slowest_hours: null as unknown as number });
    }

    return { scope: scope.kind, parallel_load: load, plan_accuracy: accuracy, response_times: responses };
  }
}
