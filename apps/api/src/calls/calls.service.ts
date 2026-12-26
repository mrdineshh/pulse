import { indianDate } from '../notifications/messages';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AccessTokenPayload } from '../auth/auth.service';
import { grantCovers, grantScope } from '../common/access-grants.util';
import { CALL_DAY_MAX_MINUTES, PAST_ENTRY_WINDOW_DAYS, hoursText } from '@taskapp/shared-types';
import { isBeyondBackdateWindow } from '../tasks/past-entry.util';
import { can } from '../common/permissions.util';
import { orgTodayUtcMidnight } from '../common/time.util';
import type { CallChangeRequestDto, CreateCallDto, UpdateCallDto } from './dto/call.dto';
import { convertTaskToCall } from './convert-task.util';

const DAY_MS = 86_400_000;
/** How far back an employee may log a call themselves; older ones go through an admin. */
const EMPLOYEE_BACKLOG_DAYS = PAST_ENTRY_WINDOW_DAYS;

const callInclude = {
  owner: { select: { id: true, fullName: true, email: true, avatarUrl: true } },
  department: { select: { id: true, name: true } },
  changeRequests: {
    where: { status: 'pending' as const },
    select: { id: true, requesterId: true, proposed: true, reason: true, createdAt: true },
    orderBy: { createdAt: 'desc' as const },
  },
} satisfies Prisma.CustomerCallInclude;

type CallRow = Prisma.CustomerCallGetPayload<{ include: typeof callInclude }>;

const toDate = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const toYmd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Customer calls — a log of calls with customers, deliberately separate from tasks.
 *
 * Who can do what:
 *  - Anyone signed in logs their own calls (date, how long, what happened). Employees can't log a
 *    future date or one older than 2 working days; an Admin can log any date for anyone.
 *  - A saved call is locked. The owner changes it by sending a change request, which a manager of
 *    that department (or an Admin) approves or rejects. An Admin can also edit directly.
 *  - Calls converted from tasks (Admin only) start with "details pending": only the owner fills
 *    those in, directly, until they have saved real details once. After that they are locked too.
 */
@Injectable()
export class CallsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── who is who ────────────────────────────────────────────────────────────

  private isAdmin(user: AccessTokenPayload) {
    return can(user, 'role.manage');
  }

  /** Manager / Head / Admin in this department (Management is read-only and never counts). */
  private isManagerIn(user: AccessTokenPayload, departmentId: string) {
    return can(user, 'task.delete', departmentId);
  }

  private canSee(user: AccessTokenPayload, call: { ownerId: string; departmentId: string }) {
    if (user.hasOrgWideRole) return true;
    if (call.ownerId === user.sub) return true;
    if (grantCovers(user, 'calls', { userId: call.ownerId, departmentId: call.departmentId })) return true;
    return user.departmentIds.includes(call.departmentId) && this.isManagerIn(user, call.departmentId);
  }

  private scopeWhere(user: AccessTokenPayload): Prisma.CustomerCallWhereInput {
    if (user.hasOrgWideRole) return {};
    const g = grantScope(user, 'calls');
    if (g?.org) return {};
    const managed = user.departmentIds.filter((d) => this.isManagerIn(user, d));
    return {
      OR: [
        { ownerId: user.sub },
        ...(managed.length ? [{ departmentId: { in: managed } }] : []),
        ...(g?.departmentIds.length ? [{ departmentId: { in: g.departmentIds } }] : []),
        ...(g?.personIds.length ? [{ ownerId: { in: g.personIds } }] : []),
      ],
    };
  }

  private dto(c: CallRow, user: AccessTokenPayload) {
    const mine = c.ownerId === user.sub;
    const admin = this.isAdmin(user);
    const pendingRequest = c.changeRequests[0] ?? null;
    return {
      id: c.id,
      customerName: c.customerName,
      callDate: toYmd(c.callDate),
      durationMinutes: c.durationMinutes,
      description: c.description,
      departmentId: c.departmentId,
      department: c.department,
      ownerId: c.ownerId,
      owner: c.owner,
      detailsPending: c.detailsPending,
      convertedFromTaskTitle: c.convertedFromTaskTitle,
      convertedAt: c.convertedAt,
      createdAt: c.createdAt,
      // what this person may do with the call right now
      canFillDetails: mine && c.detailsPending,
      // a call made from a task stays editable by its owner for ever: any information, any past date, any length
      canEditDirectly: admin || (mine && !!c.convertedFromTaskId),
      canRequestChange: mine && !c.detailsPending && !pendingRequest && !c.convertedFromTaskId,
      canDelete: admin || this.isManagerIn(user, c.departmentId),
      pendingChange: pendingRequest
        ? { id: pendingRequest.id, proposed: pendingRequest.proposed, reason: pendingRequest.reason, createdAt: pendingRequest.createdAt }
        : null,
    };
  }

  /** A person's calls on one day cannot add up to more than a working day. */
  private async assertCallDayRoom(ownerId: string, ymd: string, minutes: number, exceptId?: string) {
    const others = await this.prisma.customerCall.findMany({ where: { ownerId, callDate: toDate(ymd), deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { durationMinutes: true } });
    const already = others.reduce((sum, c) => sum + c.durationMinutes, 0);
    if (already + minutes > CALL_DAY_MAX_MINUTES) {
      throw new BadRequestException(`Calls on one day cannot be more than 8 hours in all. ${indianDate(ymd)} already has ${hoursText(already)}.`);
    }
  }

  // ── reading ───────────────────────────────────────────────────────────────

  async list(
    user: AccessTokenPayload,
    q: { department_id?: string; owner_id?: string; from?: string; to?: string; pending_details?: string; q?: string },
  ) {
    const where: Prisma.CustomerCallWhereInput = {
      deletedAt: null,
      AND: [
        this.scopeWhere(user),
        q.department_id ? { departmentId: q.department_id } : {},
        q.owner_id ? { ownerId: q.owner_id } : {},
        q.pending_details === 'true' ? { detailsPending: true } : {},
        q.from || q.to ? { callDate: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) } } : {},
        q.q ? { OR: [{ customerName: { contains: q.q, mode: 'insensitive' } }, { description: { contains: q.q, mode: 'insensitive' } }] } : {},
      ],
    };
    const rows = await this.prisma.customerCall.findMany({
      where,
      include: callInclude,
      orderBy: [{ callDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    return rows.map((r) => this.dto(r, user));
  }

  /**
   * Calls counted for the timesheet and timeline: per person (count, minutes, how many still wait for details) and per day, for the same people the
   * person may see in the calls list. Call time is shown beside task hours and is never added into them.
   */
  async summary(user: AccessTokenPayload, q: { department_id?: string; owner_id?: string; from?: string; to?: string; team?: boolean }) {
    // the Timeline's team view: also the primary department's totals, without which customers were called
    const me = q.team && !user.hasOrgWideRole ? await this.prisma.user.findUnique({ where: { id: user.sub }, select: { primaryDepartmentId: true } }) : null;
    const scope: Prisma.CustomerCallWhereInput = me?.primaryDepartmentId ? { OR: [this.scopeWhere(user), { departmentId: me.primaryDepartmentId }] } : this.scopeWhere(user);
    const rows = await this.prisma.customerCall.findMany({
      where: {
        deletedAt: null,
        AND: [
          scope,
          q.department_id ? { departmentId: q.department_id } : {},
          q.owner_id ? { ownerId: q.owner_id } : {},
          q.from || q.to ? { callDate: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) } } : {},
        ],
      },
      select: { ownerId: true, callDate: true, durationMinutes: true, detailsPending: true, customerName: true, owner: { select: { fullName: true, email: true, primaryDepartment: { select: { name: true } } } } },
      take: 20000,
    });
    const people = new Map<string, { owner_id: string; owner_name: string; owner_email: string; department_name: string; calls: number; minutes: number; pending_details: number }>();
    const days = new Map<string, { date: string; calls: number; minutes: number; customers: string[] }>();
    for (const r of rows) {
      const p = people.get(r.ownerId) ?? { owner_id: r.ownerId, owner_name: r.owner.fullName, owner_email: r.owner.email, department_name: r.owner.primaryDepartment?.name ?? '', calls: 0, minutes: 0, pending_details: 0 };
      p.calls++; p.minutes += r.durationMinutes; if (r.detailsPending) p.pending_details++;
      people.set(r.ownerId, p);
      const key = r.callDate.toISOString().slice(0, 10);
      const d = days.get(key) ?? { date: key, calls: 0, minutes: 0, customers: [] };
      d.calls++; d.minutes += r.durationMinutes; if (d.customers.length < 6 && !me) d.customers.push(r.customerName);
      days.set(key, d);
    }
    return {
      total_calls: rows.length,
      total_minutes: rows.reduce((a, r) => a + r.durationMinutes, 0),
      by_person: [...people.values()].sort((x, y) => y.calls - x.calls),
      by_day: [...days.values()].sort((x, y) => (x.date < y.date ? -1 : 1)),
    };
  }

  async get(user: AccessTokenPayload, id: string) {
    const row = await this.prisma.customerCall.findFirst({ where: { id, deletedAt: null }, include: callInclude });
    if (!row || !this.canSee(user, row)) throw new NotFoundException('Call not found');
    return this.dto(row, user);
  }

  // ── logging a call ────────────────────────────────────────────────────────

  async create(user: AccessTokenPayload, body: CreateCallDto) {
    // Management sees everything and changes nothing: only people who can add work can add a call
    if (!can(user, 'task.create')) throw new ForbiddenException('Your role can see customer calls but cannot add them.');
    const admin = this.isAdmin(user);
    const ownerId = admin && body.owner_id ? body.owner_id : user.sub;
    const owner = await this.prisma.user.findUnique({ where: { id: ownerId }, select: { id: true, isActive: true, primaryDepartmentId: true, roles: { select: { role: { select: { name: true } } } } } });
    if (!owner || !owner.isActive) throw new BadRequestException('That person is not an active user.');
    if (owner.roles?.some((r) => r.role.name === 'Viewer')) throw new BadRequestException('That person is a Viewer, who only looks, so a call cannot be logged for them.');

    const departmentId = body.department_id ?? owner.primaryDepartmentId;
    if (!admin && !user.hasOrgWideRole && !user.departmentIds.includes(departmentId)) {
      throw new ForbiddenException('You can only log calls for your own department.');
    }
    if (!admin) await this.assertEmployeeDate(body.call_date);
    await this.assertCallDayRoom(ownerId, body.call_date, body.duration_minutes);

    const created = await this.prisma.customerCall.create({
      data: {
        customerName: body.customer_name.trim(),
        callDate: toDate(body.call_date),
        durationMinutes: body.duration_minutes,
        description: body.description.trim(),
        departmentId,
        ownerId,
        createdById: user.sub,
      },
      include: callInclude,
    });
    await this.tellManagerOfPastCall(user, ownerId, created);
    return this.dto(created, user);
  }

  /**
   * A call for an earlier day (up to 2 working days back) is simply added, with no request. It counts on the day it happened. The person's
   * manager is told, so nothing is a surprise.
   */
  private async tellManagerOfPastCall(user: AccessTokenPayload, ownerId: string, call: { id: string; customerName: string; callDate: Date }) {
    if (ownerId !== user.sub || this.isAdmin(user)) return;
    const today = await orgTodayUtcMidnight(this.prisma);
    if (call.callDate.getTime() >= today) return;
    const owner = await this.prisma.user.findUnique({ where: { id: ownerId }, select: { fullName: true, managerId: true, primaryDepartment: { select: { headUserId: true } } } });
    const reviewer = owner?.managerId ?? owner?.primaryDepartment?.headUserId ?? null;
    if (!reviewer || reviewer === ownerId) return;
    await this.notifications.notify(reviewer, 'past_entry_created', {
      link: `/calls?call=${call.id}`,
      taskTitle: call.customerName,
      customerName: call.customerName,
      assigneeName: owner?.fullName,
      itemKind: 'call',
      callDate: call.callDate.toISOString().slice(0, 10),
    });
  }

  /** A new call may be logged for today or at most 2 working days back; a call made from a task (any past day) only has to be in the past. */
  private async assertEmployeeDate(ymd: string, anyPastDay = false) {
    const today = await orgTodayUtcMidnight(this.prisma);
    const t = toDate(ymd).getTime();
    if (t > today) throw new BadRequestException('A call can only be logged for today or a past day.');
    if (!anyPastDay && isBeyondBackdateWindow(new Date(t), today, EMPLOYEE_BACKLOG_DAYS)) {
      throw new BadRequestException(`A call can be logged for today or at most ${EMPLOYEE_BACKLOG_DAYS} working days back. Anything older cannot be added: it was not logged in time.`);
    }
  }

  // ── changing a call ───────────────────────────────────────────────────────

  private patchData(body: UpdateCallDto): Prisma.CustomerCallUpdateInput {
    return {
      ...(body.customer_name !== undefined ? { customerName: body.customer_name.trim() } : {}),
      ...(body.call_date !== undefined ? { callDate: toDate(body.call_date) } : {}),
      ...(body.duration_minutes !== undefined ? { durationMinutes: body.duration_minutes } : {}),
      ...(body.description !== undefined ? { description: body.description.trim() } : {}),
    };
  }

  /** Direct edit: the owner of a call that was converted from a task (any time, any field), or an Admin. */
  async update(user: AccessTokenPayload, id: string, body: UpdateCallDto) {
    const call = await this.prisma.customerCall.findFirst({ where: { id, deletedAt: null } });
    if (!call || !this.canSee(user, call)) throw new NotFoundException('Call not found');
    const admin = this.isAdmin(user);
    const fillingDetails = call.ownerId === user.sub && (call.detailsPending || !!call.convertedFromTaskId);
    if (!admin && !fillingDetails) {
      throw new ForbiddenException('This call is locked. Send a change request and your manager will review it.');
    }
    // a call that was made from a task keeps the task's own dates: any past day is fine, only the future is not
    if (!admin && body.call_date) await this.assertEmployeeDate(body.call_date, !!call.convertedFromTaskId);

    const data = this.patchData(body);
    const nextDescription = body.description !== undefined ? body.description.trim() : call.description ?? '';
    const nextDuration = body.duration_minutes ?? call.durationMinutes;
    // Details count as filled in once there is a real description and a duration; from then on the call is locked.
    if (call.detailsPending && nextDescription.length >= 3 && nextDuration >= 1) data.detailsPending = false;

    // (only when the day or the length changes: filling in other details of an old call is never blocked)
    if (body.duration_minutes !== undefined || body.call_date !== undefined) await this.assertCallDayRoom(call.ownerId, body.call_date ?? toYmd(call.callDate), nextDuration, id);

    const updated = await this.prisma.customerCall.update({ where: { id }, data, include: callInclude });
    return this.dto(updated, user);
  }

  async remove(user: AccessTokenPayload, id: string) {
    const call = await this.prisma.customerCall.findFirst({ where: { id, deletedAt: null } });
    if (!call || !this.canSee(user, call)) throw new NotFoundException('Call not found');
    if (!this.isAdmin(user) && !this.isManagerIn(user, call.departmentId)) {
      throw new ForbiddenException('Only a manager or admin can delete a call.');
    }
    await this.prisma.customerCall.update({ where: { id }, data: { deletedAt: new Date() } });
    return { success: true };
  }

  // ── change requests ───────────────────────────────────────────────────────

  async requestChange(user: AccessTokenPayload, id: string, body: CallChangeRequestDto) {
    const call = await this.prisma.customerCall.findFirst({ where: { id, deletedAt: null }, include: { owner: true, department: true } });
    if (!call || !this.canSee(user, call)) throw new NotFoundException('Call not found');
    if (call.ownerId !== user.sub) throw new ForbiddenException('Only the person who made the call can ask for a change.');
    if (call.detailsPending) throw new BadRequestException('Fill in the details of this call directly — no request needed.');
    const open = await this.prisma.callChangeRequest.findFirst({ where: { callId: id, status: 'pending' } });
    if (open) throw new BadRequestException('A change request for this call is already waiting for review.');

    const proposed: Record<string, unknown> = {};
    if (body.customer_name !== undefined && body.customer_name.trim() !== call.customerName) proposed.customer_name = body.customer_name.trim();
    if (body.call_date !== undefined && body.call_date !== toYmd(call.callDate)) proposed.call_date = body.call_date;
    if (body.duration_minutes !== undefined && body.duration_minutes !== call.durationMinutes) proposed.duration_minutes = body.duration_minutes;
    if (body.description !== undefined && body.description.trim() !== (call.description ?? '')) proposed.description = body.description.trim();
    if (Object.keys(proposed).length === 0) throw new BadRequestException('Change at least one detail before sending a request.');

    const request = await this.prisma.callChangeRequest.create({
      data: { callId: id, requesterId: user.sub, proposed: proposed as Prisma.InputJsonValue, reason: body.reason.trim() },
    });

    // tell the people who can decide: the owner's manager and the department head
    const reviewers = new Set<string>();
    if (call.owner.managerId) reviewers.add(call.owner.managerId);
    if (call.department.headUserId) reviewers.add(call.department.headUserId);
    reviewers.delete(user.sub);
    for (const reviewerId of reviewers) {
      await this.notifications.notify(reviewerId, 'call_change_requested', {
        callId: id,
        taskTitle: call.customerName,
        requesterName: call.owner.fullName,
        reason: body.reason.trim(),
      });
    }
    return request;
  }

  async pendingRequests(user: AccessTokenPayload) {
    const rows = await this.prisma.callChangeRequest.findMany({
      where: { status: 'pending', call: { deletedAt: null, AND: [this.scopeWhere(user)] } },
      include: {
        requester: { select: { id: true, fullName: true } },
        call: { select: { id: true, customerName: true, callDate: true, durationMinutes: true, description: true, departmentId: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows
      .filter((r) => (r.requesterId !== user.sub || this.isAdmin(user)) && (this.isAdmin(user) || this.isManagerIn(user, r.call.departmentId)))
      .map((r) => ({
        id: r.id,
        callId: r.callId,
        customerName: r.call.customerName,
        requester: r.requester,
        proposed: r.proposed,
        reason: r.reason,
        createdAt: r.createdAt,
        current: { customer_name: r.call.customerName, call_date: toYmd(r.call.callDate), duration_minutes: r.call.durationMinutes, description: r.call.description },
      }));
  }

  async decide(user: AccessTokenPayload, requestId: string, decision: 'approved' | 'rejected', note?: string) {
    const req = await this.prisma.callChangeRequest.findUnique({ where: { id: requestId }, include: { call: true } });
    if (!req || req.call.deletedAt) throw new NotFoundException('Request not found');
    if (req.status !== 'pending' && !(req.status === 'rejected' && decision === 'approved' && this.isAdmin(user))) throw new BadRequestException('This request has already been decided.');
    // An admin has nobody above them, so they may decide a request they made themselves.
    if (req.requesterId === user.sub && !this.isAdmin(user)) throw new ForbiddenException('You cannot approve your own request.');
    if (!this.isAdmin(user) && !this.isManagerIn(user, req.call.departmentId)) {
      throw new ForbiddenException('Only a manager of this department or an admin can decide change requests.');
    }

    if (decision === 'approved') {
      const p = req.proposed as { customer_name?: string; call_date?: string; duration_minutes?: number; description?: string };
      if (p.duration_minutes !== undefined || p.call_date !== undefined) {
        await this.assertCallDayRoom(req.call.ownerId, p.call_date ?? toYmd(req.call.callDate), p.duration_minutes ?? req.call.durationMinutes, req.callId);
      }
      await this.prisma.customerCall.update({ where: { id: req.callId }, data: this.patchData(p) });
    }
    await this.prisma.callChangeRequest.update({
      where: { id: requestId },
      data: { status: decision, reviewerId: user.sub, reviewerNote: note?.trim() || null, decidedAt: new Date() },
    });
    await this.notifications.tellManagerOfHeadDecision({ requesterId: req.requesterId, deciderId: user.sub, what: `${req.call.customerName} (call change)`, decision });
    await this.notifications.notify(req.requesterId, 'call_change_decided', {
      callId: req.callId,
      taskTitle: req.call.customerName,
      decision,
      comment: note,
    });
    return { success: true };
  }

  // ── "I attended this call outside working hours" ───────────────────────────

  private overtimeView(r: { id: string; callId: string; userId: string; note: string; proof: string; status: string; reviewerNote: string | null; createdAt: Date; decidedAt: Date | null }, requesterName?: string | null, reviewerName?: string | null) {
    return { id: r.id, call_id: r.callId, user_id: r.userId, requester_name: requesterName ?? null, note: r.note, proof: r.proof, status: r.status, reviewer_name: reviewerName ?? null, reviewer_note: r.reviewerNote, created_at: r.createdAt.toISOString(), decided_at: r.decidedAt?.toISOString() ?? null };
  }

  /** A call earns the outside-hours tenth only when a manager approves this request: it is never automatic. */
  async requestOvertime(user: AccessTokenPayload, id: string, body: { note: string; proof?: string }) {
    const call = await this.prisma.customerCall.findFirst({ where: { id, deletedAt: null }, include: { owner: true, department: true } });
    if (!call || !this.canSee(user, call)) throw new NotFoundException('Call not found');
    if (call.ownerId !== user.sub) throw new ForbiddenException('Only the person who made the call can say it was outside working hours.');
    if (call.detailsPending) throw new BadRequestException('Fill in the details of this call first.');
    const today = await orgTodayUtcMidnight(this.prisma);
    if (call.callDate.getTime() < today - 30 * DAY_MS) throw new BadRequestException('Overtime can be asked for within 30 days of the call.');
    const note = (body.note ?? '').trim();
    if (note.length < 10) throw new BadRequestException('Say when the call was and why it was outside working hours (a few words at least).');
    const open = await this.prisma.callOvertimeRequest.findFirst({ where: { callId: id, status: { in: ['pending', 'approved'] } }, select: { status: true } });
    if (open) throw new BadRequestException(open.status === 'approved' ? 'This call is already approved.' : 'You already asked. It is waiting for your manager.');
    const request = await this.prisma.callOvertimeRequest.create({ data: { callId: id, userId: user.sub, note, proof: (body.proof ?? '').trim() } });
    const reviewers = new Set<string>();
    if (call.owner.managerId) reviewers.add(call.owner.managerId);
    if (call.department.headUserId) reviewers.add(call.department.headUserId);
    reviewers.delete(user.sub);
    for (const reviewerId of reviewers) {
      await this.notifications.notify(reviewerId, 'overtime_requested', { callId: id, taskTitle: call.customerName, requesterName: call.owner.fullName, day: toYmd(call.callDate), minutes: call.durationMinutes, note });
    }
    return this.overtimeView(request, call.owner.fullName);
  }

  /** The overtime requests on one call: managers see all of them, the owner sees their own. */
  async listOvertime(user: AccessTokenPayload, id: string) {
    const call = await this.prisma.customerCall.findFirst({ where: { id, deletedAt: null } });
    if (!call || !this.canSee(user, call)) throw new NotFoundException('Call not found');
    const rows = await this.prisma.callOvertimeRequest.findMany({ where: { callId: id }, orderBy: { createdAt: 'desc' }, take: 50 });
    const ids = [...new Set(rows.flatMap((r) => [r.userId, r.reviewerId].filter((x): x is string => !!x)))];
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    const canDecide = this.isAdmin(user) || this.isManagerIn(user, call.departmentId);
    return { can_decide: canDecide, can_ask: call.ownerId === user.sub && !call.detailsPending, requests: rows.map((r) => this.overtimeView(r, names.get(r.userId), r.reviewerId ? names.get(r.reviewerId) : null)) };
  }

  /** A manager of the department (or an admin) approves or declines. Only an admin may decide their own request. */
  /** Call overtime requests waiting for this person's answer (for the requests list). */
  async pendingOvertime(user: AccessTokenPayload) {
    const rows = await this.prisma.callOvertimeRequest.findMany({
      where: { status: 'pending', call: { deletedAt: null, ...(user.hasOrgWideRole ? {} : { departmentId: { in: user.departmentIds } }) } },
      include: { call: { select: { id: true, customerName: true, departmentId: true } } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    return rows
      .filter((r) => (r.userId !== user.sub || this.isAdmin(user)) && (this.isAdmin(user) || this.isManagerIn(user, r.call.departmentId)))
      .map((r) => ({ id: r.id, call_id: r.callId, customer_name: r.call.customerName, requester_name: names.get(r.userId) ?? null, note: r.note, created_at: r.createdAt.toISOString() }));
  }

  async decideOvertime(user: AccessTokenPayload, requestId: string, decision: 'approved' | 'rejected', note?: string) {
    const req = await this.prisma.callOvertimeRequest.findUnique({ where: { id: requestId }, include: { call: true } });
    if (!req || req.call.deletedAt) throw new NotFoundException('Request not found');
    if (req.status !== 'pending') throw new BadRequestException('This request has already been decided.');
    if (req.userId === user.sub && !this.isAdmin(user)) throw new ForbiddenException('You cannot decide your own request. Your manager, head or an administrator decides it.');
    if (!this.isAdmin(user) && !this.isManagerIn(user, req.call.departmentId)) throw new ForbiddenException('Only a manager of this department or an admin can decide this.');
    const reason = note?.trim() || null;
    if (decision === 'rejected' && !reason) throw new BadRequestException('Add a short reason so the person knows why it was declined.');
    const claimed = await this.prisma.callOvertimeRequest.updateMany({ where: { id: requestId, status: 'pending' }, data: { status: decision, reviewerId: user.sub, reviewerNote: reason, decidedAt: new Date() } });
    if (claimed.count === 0) throw new BadRequestException('This request has already been decided.');
    await this.notifications.tellManagerOfHeadDecision({ requesterId: req.userId, deciderId: user.sub, what: `${req.call.customerName} (call overtime)`, decision });
    if (req.userId !== user.sub) await this.notifications.notify(req.userId, 'overtime_decided', { callId: req.callId, taskTitle: req.call.customerName, decision, day: toYmd(req.call.callDate), comment: reason }, ['in_app']);
    return { success: true, decision };
  }

  // ── converting tasks into calls (Admin) ───────────────────────────────────

  async convertTasks(user: AccessTokenPayload, taskIds: string[]) {
    if (!this.isAdmin(user)) throw new ForbiddenException('Only an admin can convert tasks to calls.');
    const results: { id: string; ok: boolean; error?: string; callId?: string }[] = [];

    for (const taskId of taskIds) {
      try {
        const { callId } = await convertTaskToCall(this.prisma, this.notifications, user.sub, taskId);
        results.push({ id: taskId, ok: true, callId });
      } catch (err) {
        results.push({ id: taskId, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
    const succeeded = results.filter((r) => r.ok).length;
    return { succeeded, failed: results.length - succeeded, results };
  }
}
