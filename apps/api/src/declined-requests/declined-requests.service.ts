import { indianDate } from '../notifications/messages';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TasksService } from '../tasks/tasks.service';
import { CallsService } from '../calls/calls.service';
import { can } from '../common/permissions.util';
import type { AccessTokenPayload } from '../auth/auth.service';

export type DeclinedKind = 'action' | 'time' | 'approval' | 'call_change' | 'marks' | 'subtask_change';

export interface DeclinedRequest {
  kind: DeclinedKind;
  id: string;
  /** What it was, in plain words: "Archive request", "Time request"... */
  label: string;
  title: string;
  requester: string | null;
  detail: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
  taskId: string | null;
}

/**
 * One place where an admin sees every request that a manager (or an admin) declined, and can still approve it. A declined request is
 * never final for an admin, however many times it was declined. An approved one is final: it does not come back here.
 */
@Injectable()
export class DeclinedRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly calls: CallsService,
  ) {}

  private assertAdmin(user: AccessTokenPayload) {
    if (!can(user, 'role.manage')) throw new ForbiddenException('Only an admin can look at declined requests.');
  }

  async list(user: AccessTokenPayload): Promise<DeclinedRequest[]> {
    this.assertAdmin(user);
    const take = 100;
    const out: DeclinedRequest[] = [];
    const iso = (d: Date | null) => (d ? d.toISOString() : null);

    const actions = await this.prisma.taskActionRequest.findMany({
      where: { status: 'rejected', task: { deletedAt: null } },
      include: { requester: { select: { fullName: true } }, reviewer: { select: { fullName: true } }, task: { select: { id: true, title: true } } },
      orderBy: { decidedAt: 'desc' }, take,
    });
    for (const r of actions) {
      out.push({ kind: 'action', id: r.id, label: `${r.actionType === 'convert_to_call' ? 'Convert to call' : r.actionType === 'finish_date' ? 'Finish date' : r.actionType === 'delete' ? 'Delete' : 'Archive'} request`, title: r.task.title, requester: r.requester?.fullName ?? null, detail: r.reason?.replace(/finished_on=(\d{4}-\d{2}-\d{2})/, (_, d: string) => `it really finished on ${indianDate(d)}`) ?? null, decidedBy: r.reviewer?.fullName ?? null, decidedAt: iso(r.decidedAt), reason: r.reviewerNote ?? null, taskId: r.task.id });
    }

    const times = await this.prisma.taskTimeRequest.findMany({
      where: { status: 'rejected', task: { deletedAt: null } },
      include: { requester: { select: { fullName: true } }, reviewer: { select: { fullName: true } }, task: { select: { id: true, title: true } } },
      orderBy: { decidedAt: 'desc' }, take,
    });
    for (const r of times) {
      const h = Math.floor(r.minutes / 60), m = r.minutes % 60;
      out.push({ kind: 'time', id: r.id, label: 'Time request', title: r.task.title, requester: r.requester?.fullName ?? null, detail: `${h ? `${h}h ` : ''}${m ? `${m}m` : ''}`.trim() + (r.note ? `: ${r.note}` : ''), decidedBy: r.reviewer?.fullName ?? null, decidedAt: iso(r.decidedAt), reason: r.reviewerNote ?? null, taskId: r.task.id });
    }

    const steps = await this.prisma.approvalStep.findMany({
      where: { status: 'rejected', task: { deletedAt: null } },
      include: { approver: { select: { fullName: true } }, task: { select: { id: true, title: true, statusId: true, assignee: { select: { fullName: true } } } }, transition: { select: { fromStatusId: true, toStatus: { select: { label: true } } } } },
      orderBy: { decidedAt: 'desc' }, take,
    });
    for (const r of steps) {
      // only while the task still sits where the change was asked from, otherwise it can no longer be applied
      if (r.task.statusId !== r.transition.fromStatusId) continue;
      out.push({ kind: 'approval', id: r.id, label: 'Approval', title: r.task.title, requester: r.task.assignee?.fullName ?? null, detail: `Move to "${r.transition.toStatus.label}"`, decidedBy: r.approver?.fullName ?? null, decidedAt: iso(r.decidedAt), reason: r.comment ?? null, taskId: r.task.id });
    }

    const changes = await this.prisma.callChangeRequest.findMany({
      where: { status: 'rejected', call: { deletedAt: null } },
      include: { requester: { select: { fullName: true } }, reviewer: { select: { fullName: true } }, call: { select: { customerName: true } } },
      orderBy: { decidedAt: 'desc' }, take,
    });
    for (const r of changes) {
      out.push({ kind: 'call_change', id: r.id, label: 'Call change', title: r.call.customerName, requester: r.requester?.fullName ?? null, detail: r.reason ?? null, decidedBy: r.reviewer?.fullName ?? null, decidedAt: iso(r.decidedAt), reason: r.reviewerNote ?? null, taskId: null });
    }


    const subChanges = await this.prisma.subtaskChangeRequest.findMany({ where: { status: 'rejected' }, orderBy: { decidedAt: 'desc' }, take });
    const subTasks = new Map((await this.prisma.task.findMany({ where: { id: { in: subChanges.map((c) => c.taskId) }, deletedAt: null }, select: { id: true, title: true } })).map((t) => [t.id, t.title]));
    const subNames = new Map((await this.prisma.user.findMany({ where: { id: { in: subChanges.flatMap((c) => [c.requesterId, c.reviewerId].filter((x): x is string => !!x)) } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    for (const r of subChanges) {
      if (!subTasks.has(r.taskId)) continue;
      out.push({ kind: 'subtask_change', id: r.id, label: 'Change request', title: subTasks.get(r.taskId)!, requester: subNames.get(r.requesterId) ?? null, detail: r.note, decidedBy: r.reviewerId ? subNames.get(r.reviewerId) ?? null : null, decidedAt: iso(r.decidedAt), reason: r.reviewerNote ?? null, taskId: r.taskId });
    }

    const marks = await this.prisma.task.findMany({
      where: { deletedAt: null, marksStatus: 'rejected' },
      select: { id: true, title: true, marksDecisionNote: true, marksDecidedAt: true, marksPendingReason: true, assignee: { select: { fullName: true } } },
      orderBy: { marksDecidedAt: 'desc' }, take,
    });
    const deciderIds = await this.prisma.task.findMany({ where: { id: { in: marks.map((m) => m.id) } }, select: { id: true, marksDecidedById: true } });
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: deciderIds.map((d) => d.marksDecidedById).filter((x): x is string => !!x) } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    const byTask = new Map(deciderIds.map((d) => [d.id, d.marksDecidedById]));
    for (const r of marks) {
      out.push({ kind: 'marks', id: r.id, label: 'Marks', title: r.title, requester: r.assignee?.fullName ?? null, detail: r.marksPendingReason === 'past_dates' ? 'Entered for past dates' : r.marksPendingReason === 'under_plan' ? 'Finished having used much less than planned' : 'Finished without recorded work', decidedBy: names.get(byTask.get(r.id) ?? '') ?? null, decidedAt: iso(r.marksDecidedAt), reason: r.marksDecisionNote ?? null, taskId: r.id });
    }

    return out.sort((a, b) => String(b.decidedAt ?? '').localeCompare(String(a.decidedAt ?? ''))).slice(0, 300);
  }

  /** Approves a declined request. Approving it a second time (or a request that was never declined) is refused. */
  async approve(user: AccessTokenPayload, kind: DeclinedKind, id: string, note?: string) {
    this.assertAdmin(user);
    switch (kind) {
      case 'action': return this.tasks.decideActionRequest(user, id, 'approved', note);
      case 'time': return this.tasks.decideTimeRequest(user, id, 'approved', note);
      case 'approval': return this.tasks.decideApprovalStep(user, id, 'approved', note);
      case 'call_change': return this.calls.decide(user, id, 'approved', note);
      case 'marks': return this.tasks.decideMarks(user, id, { decision: 'approved', note });
      case 'subtask_change': return this.tasks.decideChangeRequest(user, id, 'approved', note);
      default: throw new BadRequestException('Unknown kind of request.');
    }
  }
}
