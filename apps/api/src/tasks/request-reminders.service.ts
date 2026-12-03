import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AccessTokenPayload } from '../auth/auth.service';
import { REMIND_GAP_MS, TasksService, hoursAgoText, inText } from './tasks.service';
import { doingWhere, isDoer } from '../common/team.util';

export type RequestKind = 'task_action' | 'time' | 'call_change' | 'marks' | 'review' | 'subtask_change';
export const REQUEST_KINDS: RequestKind[] = ['task_action', 'time', 'call_change', 'marks', 'review', 'subtask_change'];

export interface MyRequest {
  kind: RequestKind;
  id: string;
  task_id: string | null;
  title: string;
  what: string;
  requested_at: string;
  last_reminded_at: string | null;
  /** The moment the Remind button turns on: a day after the request, and a day after the last reminder. */
  remind_at: string;
  can_remind: boolean;
}

/**
 * "Remind them" for every kind of request that waits on a higher role. A reminder can be sent once the request is a day old, and then
 * once every 24 hours; it reaches the same people the request went to, in the app and as a desktop alert (never by email).
 */
@Injectable()
export class RequestRemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly tasks: TasksService,
  ) {}

  private async lastReminded(kind: RequestKind, ids: string[]): Promise<Map<string, Date>> {
    const out = new Map<string, Date>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.requestReminder.findMany({ where: { kind, targetId: { in: ids } }, orderBy: { createdAt: 'asc' }, select: { targetId: true, createdAt: true } });
    for (const r of rows) out.set(r.targetId, r.createdAt);
    return out;
  }

  private row(kind: RequestKind, id: string, taskId: string | null, title: string, what: string, requestedAt: Date, last: Date | undefined): MyRequest {
    const remindAt = new Date(Math.max(requestedAt.getTime() + REMIND_GAP_MS, last ? last.getTime() + REMIND_GAP_MS : 0));
    return {
      kind, id, task_id: taskId, title, what,
      requested_at: requestedAt.toISOString(),
      last_reminded_at: last?.toISOString() ?? null,
      remind_at: remindAt.toISOString(),
      can_remind: remindAt.getTime() <= Date.now(),
    };
  }

  /** Everything this person has asked for that is still waiting for an answer. */
  async mine(user: AccessTokenPayload): Promise<MyRequest[]> {
    const out: MyRequest[] = [];
    const actions = await this.prisma.taskActionRequest.findMany({ where: { requesterId: user.sub, status: 'pending', task: { deletedAt: null } }, include: { task: { select: { id: true, title: true } } } });
    const lastA = await this.lastReminded('task_action', actions.map((a) => a.id));
    for (const a of actions) {
      const verb = a.actionType === 'convert_to_call' ? 'convert it to a call' : a.actionType === 'finish_date' ? 'correct the finish date of' : a.actionType;
      out.push(this.row('task_action', a.id, a.task.id, a.task.title, `Request to ${verb} this task`, a.createdAt, lastA.get(a.id)));
    }
    const times = await this.prisma.taskTimeRequest.findMany({ where: { requesterId: user.sub, status: 'pending', task: { deletedAt: null } }, include: { task: { select: { id: true, title: true } } } });
    const lastT = await this.lastReminded('time', times.map((a) => a.id));
    for (const a of times) out.push(this.row('time', a.id, a.task.id, a.task.title, `Request to add ${Math.round(a.minutes / 6) / 10} h of time`, a.createdAt, lastT.get(a.id)));
    const calls = await this.prisma.callChangeRequest.findMany({ where: { requesterId: user.sub, status: 'pending', call: { deletedAt: null } }, include: { call: { select: { customerName: true } } } });
    const lastC = await this.lastReminded('call_change', calls.map((a) => a.id));
    for (const a of calls) out.push(this.row('call_change', a.id, null, a.call.customerName, 'Request to change a call', a.createdAt, lastC.get(a.id)));
    const changes = await this.prisma.subtaskChangeRequest.findMany({ where: { requesterId: user.sub, status: 'pending' } });
    const changeTasks = new Map((await this.prisma.task.findMany({ where: { id: { in: changes.map((c) => c.taskId) }, deletedAt: null }, select: { id: true, title: true } })).map((t) => [t.id, t.title]));
    const lastS = await this.lastReminded('subtask_change', changes.map((a) => a.id));
    for (const a of changes) if (changeTasks.has(a.taskId)) out.push(this.row('subtask_change', a.id, a.taskId, changeTasks.get(a.taskId)!, 'Request to change the dates or owner', a.createdAt, lastS.get(a.id)));
    const marks = await this.prisma.task.findMany({ where: { AND: [doingWhere(user.sub)], deletedAt: null, marksStatus: 'pending' }, select: { id: true, title: true, marksRequestedAt: true, marksPendingReason: true, createdAt: true } });
    const lastM = await this.lastReminded('marks', marks.map((a) => a.id));
    for (const a of marks) out.push(this.row('marks', a.id, a.id, a.title, a.marksPendingReason === 'past_dates' ? 'Marks for work entered for past dates' : a.marksPendingReason === 'under_plan' ? 'Marks for a task finished having used much less than planned' : 'Marks for a task finished without recorded work', a.marksRequestedAt ?? a.createdAt, lastM.get(a.id)));
    const inReview = await this.prisma.task.findMany({
      where: { AND: [doingWhere(user.sub)], deletedAt: null, status: { isReviewStatus: true } },
      select: { id: true, title: true, statusId: true, status: { select: { isReviewStatus: true, key: true, label: true } } },
    });
    const lastR = await this.lastReminded('review', inReview.map((a) => a.id));
    for (const a of inReview) {
      const since = await this.tasks.waitingSince(a as never);
      if (since) out.push(this.row('review', a.id, a.id, a.title, 'Waiting for review', since, lastR.get(a.id)));
    }
    return out.sort((x, y) => x.requested_at.localeCompare(y.requested_at));
  }

  /** Who a reminder goes to: the same people the request went to. */
  private async recipients(kind: RequestKind, requesterId: string, ref: { task?: { createdById: string; assigneeId: string | null; departmentId: string } | null; departmentId?: string | null; callOwnerId?: string | null; callDepartmentId?: string | null }): Promise<string[]> {
    if (ref.task) return this.tasks.reviewersOf(ref.task, requesterId);
    const out = new Set<string>();
    if (kind === 'call_change') {
      const who = await this.prisma.user.findUnique({ where: { id: requesterId }, select: { managerId: true, primaryDepartment: { select: { headUserId: true } } } });
      if (who?.managerId) out.add(who.managerId);
      if (who?.primaryDepartment?.headUserId) out.add(who.primaryDepartment.headUserId);
    }
    out.delete(requesterId);
    return [...out];
  }

  async remind(user: AccessTokenPayload, kind: RequestKind, id: string) {
    if (!REQUEST_KINDS.includes(kind)) throw new BadRequestException('Unknown kind of request.');
    if (kind === 'review') {
      // a task waiting in review: the task's own reminder does the checks and the sending
      const result = await this.tasks.nudgeReviewers(user, id);
      await this.prisma.requestReminder.create({ data: { kind, targetId: id, userId: user.sub } });
      return { reminded: result.reminded };
    }

    let requestedAt: Date;
    let title: string;
    let what: string;
    let taskId: string | null = null;
    let task: { createdById: string; assigneeId: string | null; departmentId: string } | null = null;
    if (kind === 'task_action') {
      const r = await this.prisma.taskActionRequest.findUnique({ where: { id }, include: { task: true } });
      if (!r) throw new NotFoundException('Request not found');
      if (r.requesterId !== user.sub) throw new ForbiddenException('You can only remind about your own requests.');
      if (r.status !== 'pending') throw new BadRequestException('This request has already been answered.');
      requestedAt = r.createdAt; title = r.task.title; what = `a request to ${r.actionType === 'convert_to_call' ? 'convert this task to a call' : r.actionType === 'finish_date' ? 'correct the finish date of' : r.actionType} this task`; taskId = r.taskId; task = r.task;
    } else if (kind === 'time') {
      const r = await this.prisma.taskTimeRequest.findUnique({ where: { id }, include: { task: true } });
      if (!r) throw new NotFoundException('Request not found');
      if (r.requesterId !== user.sub) throw new ForbiddenException('You can only remind about your own requests.');
      if (r.status !== 'pending') throw new BadRequestException('This request has already been answered.');
      requestedAt = r.createdAt; title = r.task.title; what = 'a request to add time'; taskId = r.taskId; task = r.task;
    } else if (kind === 'subtask_change') {
      const r = await this.prisma.subtaskChangeRequest.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Request not found');
      if (r.requesterId !== user.sub) throw new ForbiddenException('You can only remind about your own requests.');
      if (r.status !== 'pending') throw new BadRequestException('This request has already been answered.');
      const t = await this.prisma.task.findFirst({ where: { id: r.taskId, deletedAt: null } });
      if (!t) throw new NotFoundException('Task not found');
      requestedAt = r.createdAt; title = t.title; what = 'a request to change the dates or owner'; taskId = t.id; task = t;
    } else if (kind === 'marks') {
      const r = await this.prisma.task.findFirst({ where: { id, deletedAt: null } });
      if (!r) throw new NotFoundException('Task not found');
      if (!(await isDoer(this.prisma, r, user.sub))) throw new ForbiddenException('You can only remind about your own work.');
      if (r.marksStatus !== 'pending') throw new BadRequestException('The marks for this task are not waiting for a decision.');
      requestedAt = r.marksRequestedAt ?? r.createdAt; title = r.title; what = 'the marks for this task'; taskId = r.id; task = r;
    } else {
      const r = await this.prisma.callChangeRequest.findUnique({ where: { id }, include: { call: { select: { customerName: true, deletedAt: true } } } });
      if (!r || r.call.deletedAt) throw new NotFoundException('Request not found');
      if (r.requesterId !== user.sub) throw new ForbiddenException('You can only remind about your own requests.');
      if (r.status !== 'pending') throw new BadRequestException('This request has already been answered.');
      requestedAt = r.createdAt; title = r.call.customerName; what = 'a request to change a call';
    }

    const last = (await this.lastReminded(kind, [id])).get(id);
    if (last && Date.now() - last.getTime() < REMIND_GAP_MS) {
      throw new BadRequestException(`They were reminded ${hoursAgoText(last)}. You can remind them again ${inText(new Date(last.getTime() + REMIND_GAP_MS))}.`);
    }
    if (Date.now() - requestedAt.getTime() < REMIND_GAP_MS) {
      throw new BadRequestException(`You can remind them once the request is a day old, ${inText(new Date(requestedAt.getTime() + REMIND_GAP_MS))}.`);
    }
    const to = await this.recipients(kind, user.sub, { task });
    if (to.length === 0) throw new BadRequestException('There is nobody to remind: you have no manager or department head.');
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    for (const uid of to) {
      await this.notifications.notify(uid, 'request_reminder', { taskId, taskTitle: title, requesterName: me?.fullName ?? user.email, waitingFor: what, kind }, ['in_app']);
    }
    await this.prisma.requestReminder.create({ data: { kind, targetId: id, userId: user.sub } });
    return { reminded: to.length };
  }
}
