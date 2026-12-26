import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TasksService } from './tasks.service';
import { can } from '../common/permissions.util';
import { AccessService } from '../common/access.service';
import { orgTodayUtcMidnight } from '../common/time.util';
import { GROUP_MODE, RELAY_MODE, isGroupProject } from '../common/team.util';
import { addPlannedDays, nextPlannedDay, partDaysOf, shiftPlannedDays, workingDaysAfter } from './part-dates';
import type { AccessTokenPayload } from '../auth/auth.service';

const toDate = (ymd?: string | null) => (ymd ? new Date(`${ymd.slice(0, 10)}T00:00:00.000Z`) : null);
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

const rowInclude = { user: { select: { id: true, fullName: true, email: true, avatarUrl: true } } } satisfies Prisma.TaskCollaboratorInclude;
type Row = Prisma.TaskCollaboratorGetPayload<{ include: typeof rowInclude }>;

/**
 * Several people on one task, in one of two ways (owner, 1 Dec 2026).
 *
 * Group project (workMode "group"): everyone works on it at the same time. People are added directly (no invitation), anyone on it can move it,
 * and each earns a share of its marks for the days they are on it. Someone taken off keeps the days before that day.
 *
 * Collaborators (workMode "relay"), one after another:
 * - The task's owner (its assignee, or its creator if nobody is assigned) is part 1.
 * - Anyone who is part of the task, and any manager or admin, can invite more people. An invited person
 *   joins only once they accept, writing a short description of the part they will do.
 * - Each part has its own days and end date; the task ends when the last part ends. Whoever's turn it is becomes the task's
 *   assignee, so the clock, My Tasks and the timesheet all follow the person actually working.
 * - Finishing a part passes the task to the next person, who must have accepted. A part finished late moves the later parts by as many days.
 *   The last person to finish completes the task.
 * Every turn records when it started and ended and how much time that person logged during it.
 * (Tasks shared before 1 Dec 2026 have no days per part and keep working as they did: the task's days are split by who worked them.)
 */
@Injectable()
export class CollaboratorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly tasks: TasksService,
  ) {
    // an approved request for more time on a task shared in turns moves the part whose turn it is
    this.tasks.relayEndMoved = (taskId, oldEnd, newEnd) => this.moveActiveEnd(taskId, oldEnd, newEnd);
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  private async task(taskId: string) {
    const task = await this.prisma.task.findFirst({ where: { id: taskId, deletedAt: null }, include: { status: true } });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  private isManager(user: AccessTokenPayload, departmentId: string) {
    return can(user, 'task.delete', departmentId);
  }

  private shape(r: Row) {
    return {
      user_id: r.userId,
      user: { id: r.user.id, full_name: r.user.fullName, email: r.user.email, avatar_url: r.user.avatarUrl },
      position: r.position,
      status: r.status,
      part: r.part,
      is_owner: r.isOwner,
      part_description: r.partDescription,
      planned_start: ymd(r.plannedStart),
      planned_end: ymd(r.plannedEnd),
      started_at: r.startedAt,
      finished_at: r.finishedAt,
      minutes_logged: r.minutesLogged,
      estimate_unit: r.estimateUnit,
      estimate_value: r.estimateValue,
      responded_at: r.respondedAt,
      joined_on: ymd(r.joinedOn),
      left_on: ymd(r.leftOn),
      part_estimate: r.partEstimate,
      part_days: r.plannedStart && r.plannedEnd ? partDaysOf(r.plannedStart, r.plannedEnd) : null,
      timer_running: !!r.timerStartedAt,
    };
  }

  private async rows(taskId: string) {
    return this.prisma.taskCollaborator.findMany({ where: { taskId }, include: rowInclude, orderBy: { position: 'asc' } });
  }

  /** Creates the owner's part the first time anyone is invited. */
  private async ensureOwner(task: { id: string; assigneeId: string | null; createdById: string; status: { category: string } }) {
    const existing = await this.prisma.taskCollaborator.findFirst({ where: { taskId: task.id, isOwner: true } });
    if (existing) return existing;
    const ownerId = task.assigneeId ?? task.createdById;
    if (!task.assigneeId) await this.prisma.task.update({ where: { id: task.id }, data: { assigneeId: ownerId } });
    return this.prisma.taskCollaborator.create({
      data: { taskId: task.id, userId: ownerId, invitedById: ownerId, position: 1, status: 'accepted', part: 'active', isOwner: true, startedAt: new Date(), respondedAt: new Date() },
    });
  }

  private async assertMember(user: AccessTokenPayload, task: { id: string; departmentId: string; createdById: string; assigneeId: string | null }) {
    if (this.isManager(user, task.departmentId)) return;
    if (task.createdById === user.sub || task.assigneeId === user.sub) return;
    const mine = await this.prisma.taskCollaborator.findFirst({ where: { taskId: task.id, userId: user.sub, status: 'accepted' } });
    if (!mine) throw new ForbiddenException('Only people on this task, or a manager, can do that.');
  }

  private async nameOf(userId: string): Promise<string> {
    return (await this.prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } }))?.fullName ?? 'Someone';
  }

  // ── reading ───────────────────────────────────────────────────────────────

  async list(user: AccessTokenPayload, taskId: string) {
    await this.tasks.get(user, taskId); // access check (department scope, or being a collaborator)
    const task = await this.task(taskId);
    const rows = await this.rows(taskId);
    const mine = rows.find((r) => r.userId === user.sub) ?? null;
    let canInvite = task.status.category !== 'done' && task.status.category !== 'cancelled';
    if (canInvite) {
      try {
        await this.assertMember(user, task);
      } catch {
        canInvite = false;
      }
    }
    const group = isGroupProject(task);
    const others = rows.filter((r) => !r.isOwner && r.status !== 'declined');
    // how the task is shared now: a group project, collaborators with their own days, or shared in turns (before 1 Dec 2026)
    const mode: 'group' | 'relay' | 'turns' | null = group ? 'group' : others.length === 0 ? null : task.workMode === RELAY_MODE ? 'relay' : 'turns';
    const next = this.nextInLine(rows);
    const open = task.status.category !== 'done' && task.status.category !== 'cancelled';
    return {
      work_mode: mode,
      collaborated: task.collaborated,
      collaborators: rows.map((r) => this.shape(r)),
      can_invite: canInvite && !(group && rows.filter((r) => r.status === 'accepted').length > 1),
      can_add_members: canInvite && !task.isGroup && (mode === null || mode === 'group'),
      can_remove_members: group && open && (this.isManager(user, task.departmentId) || task.createdById === user.sub),
      my_part: mine ? { status: mine.status, part: mine.part, is_owner: mine.isOwner } : null,
      // the person whose turn it is, or a manager (who can pass the turn on for them)
      can_finish_part: !group && open
        && ((!!mine && mine.part === 'active' && mine.status === 'accepted') || (this.isManager(user, task.departmentId) && rows.some((r) => r.part === 'active' && r.status === 'accepted'))),
      next_up: rows.filter((r) => r.status === 'accepted' && r.part === 'waiting').sort((a, b) => a.position - b.position)[0]?.user.fullName ?? null,
      // collaborators: the next person must accept before the one before them can hand over
      waiting_for_answer: mode === 'relay' && next?.status === 'invited' ? next.user.fullName : null,
      can_manage: this.isManager(user, task.departmentId),
    };
  }

  /** The person whose part comes after the one being worked on (accepted or still asked). */
  private nextInLine<T extends { part: string; status: string; position: number }>(rows: T[]): T | null {
    const current = rows.filter((r) => r.part === 'active' && r.status === 'accepted').sort((a, b) => a.position - b.position)[0];
    return rows.filter((r) => (r.status === 'invited' || (r.status === 'accepted' && r.part === 'waiting')) && (!current || r.position > current.position)).sort((a, b) => a.position - b.position)[0] ?? null;
  }

  /** Invitations waiting for this person to accept. */
  async myInvites(user: AccessTokenPayload) {
    const rows = await this.prisma.taskCollaborator.findMany({
      where: { userId: user.sub, status: 'invited', task: { deletedAt: null } },
      include: { task: { select: { id: true, title: true, dueDate: true, department: { select: { name: true } } } }, invitedBy: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({
      task_id: r.task.id,
      task_title: r.task.title,
      due_date: r.task.dueDate,
      department: r.task.department.name,
      invited_by: r.invitedBy.fullName,
      invited_at: r.createdAt,
      part_description: r.partDescription,
    }));
  }

  // ── inviting ──────────────────────────────────────────────────────────────

  async add(user: AccessTokenPayload, taskId: string, userIds: string[], ownerPart?: string, partFor?: Record<string, string>, partDays?: Record<string, number>) {
    const task = await this.task(taskId);
    if (task.isGroup) throw new BadRequestException('A group task already assigns everyone their own copy; use collaborators on a normal task.');
    if (task.status.category === 'done' || task.status.category === 'cancelled') throw new BadRequestException('This task is already finished.');
    await this.tasks.get(user, taskId);
    await this.assertMember(user, task);
    if (isGroupProject(task) && (await this.prisma.taskCollaborator.count({ where: { taskId, status: 'accepted' } })) > 1) {
      throw new BadRequestException('This is a group project: everyone works on it together. Use "Add person" to put someone on it.');
    }

    const unique = [...new Set(userIds)];
    if (unique.length === 0) throw new BadRequestException('Choose at least one person.');
    // a task shared before parts had their own days stays as it was; every other one plans each part
    const legacy = task.workMode !== RELAY_MODE && !isGroupProject(task) && (await this.prisma.taskCollaborator.count({ where: { taskId, isOwner: false, status: { not: 'declined' }, plannedEnd: null } })) > 0;
    if (!legacy) {
      if (!task.startDate || !task.dueDate || !task.estimateValue) throw new BadRequestException('Set the start date, end date and days or hours of this task first: the next part starts after yours ends.');
      for (const uid of unique) {
        const days = partDays?.[uid];
        if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 250)) throw new BadRequestException('Give each person a whole number of working days, from 1 to 250.');
      }
    }
    const owner = await this.ensureOwner(task);
    if (!legacy) await this.planOwnerPart(task, owner.id);
    if (ownerPart && ownerPart.trim().length >= 3) {
      await this.prisma.taskCollaborator.update({ where: { id: owner.id }, data: { partDescription: ownerPart.trim() } });
    }

    let position = (await this.prisma.taskCollaborator.aggregate({ where: { taskId }, _max: { position: true } }))._max.position ?? 1;
    const inviter = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    const added: string[] = [];
    for (const uid of unique) {
      await this.tasks.assertAssignable(uid);
      const existing = await this.prisma.taskCollaborator.findUnique({ where: { taskId_userId: { taskId, userId: uid } } });
      if (existing && existing.status !== 'declined' && existing.status !== 'left') continue; // already on the task
      const note = partFor?.[uid]?.trim() || null;
      // their own days: what was chosen, or as many as the task has now (reflow below places the part after the last one)
      const days = partDays?.[uid] ?? (task.startDate && task.dueDate ? partDaysOf(task.startDate, task.dueDate) : 1);
      const plan = legacy ? {} : { plannedStart: task.startDate!, plannedEnd: addPlannedDays(task.startDate!, days - 1), partEstimate: task.estimateUnit === 'hours' ? task.estimateValue : days };
      if (existing) {
        await this.prisma.taskCollaborator.update({ where: { id: existing.id }, data: { status: 'invited', part: 'waiting', startedAt: null, finishedAt: null, leftOn: null, invitedById: user.sub, respondedAt: null, position: ++position, partDescription: note ?? existing.partDescription, ...plan } });
      } else {
        await this.prisma.taskCollaborator.create({ data: { taskId, userId: uid, invitedById: user.sub, position: ++position, status: 'invited', part: 'waiting', partDescription: note, ...plan } });
      }
      added.push(uid);
      await this.notifications.notify(uid, 'collab_invited', { taskId, taskTitle: task.title, inviterName: inviter?.fullName ?? user.email });
    }
    if (added.length === 0) throw new BadRequestException('They are already on this task.');
    await this.prisma.task.update({ where: { id: taskId }, data: { collaborated: true, ...(legacy ? {} : { workMode: RELAY_MODE }) } });
    if (!legacy) await this.reflow(taskId);
    await this.tasks.logActivity(taskId, user.sub, 'collaborators_invited', { count: added.length });
    return this.list(user, taskId);
  }

  // ── accepting / declining ────────────────────────────────────────────────

  async respond(user: AccessTokenPayload, taskId: string, accept: boolean, partDescription?: string) {
    const task = await this.task(taskId);
    const mine = await this.prisma.taskCollaborator.findUnique({ where: { taskId_userId: { taskId, userId: user.sub } } });
    if (!mine || mine.status !== 'invited') throw new BadRequestException('There is no invitation waiting for you on this task.');
    const desc = partDescription?.trim() || mine.partDescription?.trim() || '';
    if (accept && desc.length < 3) throw new BadRequestException('Write a short description of the part you will do before accepting.');

    if (!accept) {
      await this.prisma.taskCollaborator.update({ where: { id: mine.id }, data: { status: 'declined', respondedAt: new Date() } });
      if (task.workMode === RELAY_MODE) await this.reflow(taskId);
    } else {
      // Their turn comes straight away when nobody is working on it and nobody earlier is still to go.
      const others = await this.prisma.taskCollaborator.findMany({ where: { taskId, status: 'accepted', id: { not: mine.id } } });
      const someoneActive = others.some((o) => o.part === 'active');
      const earlierWaiting = others.some((o) => o.part === 'waiting' && o.position < mine.position);
      const startNow = !someoneActive && !earlierWaiting;
      await this.prisma.taskCollaborator.update({
        where: { id: mine.id },
        data: { status: 'accepted', respondedAt: new Date(), partDescription: desc, ...(startNow ? { part: 'active', startedAt: new Date() } : {}) },
      });
      if (startNow) await this.prisma.task.update({ where: { id: taskId }, data: { assigneeId: user.sub } });
    }
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    if (mine.invitedById !== user.sub) {
      await this.notifications.notify(mine.invitedById, 'collab_responded', { taskId, taskTitle: task.title, responderName: me?.fullName, accepted: accept });
    }
    await this.tasks.logActivity(taskId, user.sub, accept ? 'collaborator_accepted' : 'collaborator_declined', {});
    // A person who declined no longer has access to the task, so there is nothing to read back.
    if (!accept) return { accepted: false };
    return this.list(user, taskId);
  }

  // ── editing a part ───────────────────────────────────────────────────────

  async updatePart(user: AccessTokenPayload, taskId: string, targetUserId: string, body: { part_description?: string; planned_start?: string | null; planned_end?: string | null }) {
    const task = await this.task(taskId);
    await this.tasks.get(user, taskId);
    const row = await this.prisma.taskCollaborator.findUnique({ where: { taskId_userId: { taskId, userId: targetUserId } } });
    if (!row) throw new NotFoundException('That person is not on this task.');
    const manager = this.isManager(user, task.departmentId);
    if (row.userId !== user.sub && !manager) throw new ForbiddenException('You can only edit your own part.');
    if (row.part === 'done' && !manager) throw new BadRequestException('This part is finished.');
    if (body.planned_start && body.planned_end && body.planned_end < body.planned_start) throw new BadRequestException('The end of the window cannot be before its start.');
    // a part's dates decide its marks and whether it was late: only a manager or higher changes them
    const dates = body.planned_start !== undefined || body.planned_end !== undefined;
    if (dates && task.workMode === RELAY_MODE) {
      if (!manager) throw new ForbiddenException('Only a manager or higher can change the dates of a part. Ask your manager.');
      if (body.planned_start === null || body.planned_end === null) throw new BadRequestException('A part needs a start date and an end date.');
    }
    await this.prisma.taskCollaborator.update({
      where: { id: row.id },
      data: {
        ...(body.part_description !== undefined ? { partDescription: body.part_description.trim() || null } : {}),
        ...(body.planned_start !== undefined ? { plannedStart: toDate(body.planned_start) } : {}),
        ...(body.planned_end !== undefined ? { plannedEnd: toDate(body.planned_end) } : {}),
      },
    });
    if (dates && task.workMode === RELAY_MODE) {
      const now = await this.prisma.taskCollaborator.findUniqueOrThrow({ where: { id: row.id } });
      if (now.plannedStart && now.plannedEnd && task.estimateUnit !== 'hours') await this.prisma.taskCollaborator.update({ where: { id: row.id }, data: { partEstimate: partDaysOf(now.plannedStart, now.plannedEnd) } });
      await this.reflow(taskId, row.position);
      // a task that waited for more days carries on as soon as the part whose turn it is has days again
      await this.tasks.resumeWhenDaysGiven(taskId, user.sub);
    }
    return this.list(user, taskId);
  }

  /**
   * An approved request for more time on a task shared in turns: the part whose turn it is gets as many more working days as the end date moved,
   * and the parts after it follow (reflow), so the new end date is not lost the next time the parts are placed.
   */
  private async moveActiveEnd(taskId: string, oldEnd: Date | null, newEnd: Date) {
    if (!oldEnd || newEnd.getTime() <= oldEnd.getTime()) return;
    const active = await this.prisma.taskCollaborator.findFirst({ where: { taskId, part: 'active', status: 'accepted' } });
    if (!active?.plannedStart || !active.plannedEnd) return;
    const extra = workingDaysAfter(oldEnd, newEnd);
    if (extra <= 0) return;
    const end = shiftPlannedDays(active.plannedEnd, extra);
    await this.prisma.taskCollaborator.update({ where: { id: active.id }, data: { plannedEnd: end } });
    const task = await this.prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { estimateUnit: true } });
    if (task.estimateUnit !== 'hours') await this.prisma.taskCollaborator.update({ where: { id: active.id }, data: { partEstimate: partDaysOf(active.plannedStart, end) } });
    await this.reflow(taskId, active.position);
  }

  /** The first part is the task's own plan as it stood when the first person was invited. */
  private async planOwnerPart(task: { id: string; startDate: Date | null; dueDate: Date | null; estimateUnit: string | null; estimateValue: number | null }, ownerRowId: string) {
    const row = await this.prisma.taskCollaborator.findUnique({ where: { id: ownerRowId } });
    if (!row || row.plannedEnd || !task.startDate || !task.dueDate) return;
    await this.prisma.taskCollaborator.update({
      where: { id: row.id },
      data: { plannedStart: task.startDate, plannedEnd: task.dueDate, partEstimate: task.estimateUnit === 'hours' ? task.estimateValue : task.estimateValue ?? partDaysOf(task.startDate, task.dueDate) },
    });
  }

  /**
   * Places the parts that have not started one after another (each keeps its number of days), then sets the task's end date to the end of the last
   * part and, for a days task, its days to the sum of the parts.
   */
  private async reflow(taskId: string, onlyAfter = 0) {
    const task = await this.prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { estimateUnit: true } });
    const rows = await this.prisma.taskCollaborator.findMany({ where: { taskId, status: { in: ['invited', 'accepted'] } }, orderBy: { position: 'asc' } });
    let previousEnd = null as Date | null;
    let days = 0;
    for (const r of rows) {
      if (!r.plannedStart || !r.plannedEnd) continue;
      let start = r.plannedStart;
      let end = r.plannedEnd;
      if (previousEnd && !r.startedAt && r.position > onlyAfter) {
        const length = partDaysOf(r.plannedStart, r.plannedEnd);
        start = nextPlannedDay(previousEnd);
        end = addPlannedDays(start, length - 1);
        if (start.getTime() !== r.plannedStart.getTime() || end.getTime() !== r.plannedEnd.getTime()) await this.prisma.taskCollaborator.update({ where: { id: r.id }, data: { plannedStart: start, plannedEnd: end } });
      }
      previousEnd = previousEnd && previousEnd > end ? previousEnd : end;
      days += task.estimateUnit === 'hours' ? 0 : r.partEstimate ?? partDaysOf(start, end);
    }
    if (!previousEnd) return;
    await this.prisma.task.update({ where: { id: taskId }, data: { dueDate: previousEnd, ...(task.estimateUnit !== 'hours' && days > 0 ? { estimateValue: days } : {}) } });
  }

  // ── group project ─────────────────────────────────────────────────────────

  /** Puts people on a group project (or turns a task into one). They are added directly and earn from today. */
  async addMembers(user: AccessTokenPayload, taskId: string, userIds: string[]) {
    const task = await this.task(taskId);
    if (task.isGroup) throw new BadRequestException('This old group task gives everyone their own copy and cannot be changed this way.');
    if (task.status.category === 'done' || task.status.category === 'cancelled') throw new BadRequestException('This task is already finished.');
    await this.tasks.get(user, taskId);
    await this.assertMember(user, task);
    if (!task.startDate || !task.dueDate) throw new BadRequestException('A group project needs a start date and an end date: set them first.');
    if (!isGroupProject(task) && (await this.prisma.taskCollaborator.count({ where: { taskId, isOwner: false, status: { in: ['invited', 'accepted'] } } })) > 0) {
      throw new BadRequestException('This task is shared with collaborators, who work one after another. Remove them first to make it a group project.');
    }
    const ownerId = task.assigneeId ?? task.createdById;
    const unique = [...new Set(userIds)].filter((id) => isGroupProject(task) || id !== ownerId);
    if (unique.length === 0) throw new BadRequestException('Choose at least one other person.');
    await this.assertTeam(unique, task.departmentId);

    const today = new Date(await orgTodayUtcMidnight(this.prisma));
    const added: string[] = [];
    if (!isGroupProject(task)) await this.startGroup(task.id, ownerId, task.startDate, user.sub);
    let position = (await this.prisma.taskCollaborator.aggregate({ where: { taskId }, _max: { position: true } }))._max.position ?? 1;
    for (const uid of unique) {
      const existing = await this.prisma.taskCollaborator.findUnique({ where: { taskId_userId: { taskId, userId: uid } } });
      if (existing?.status === 'accepted') continue;
      if (existing?.status === 'left') {
        // taken off today and put back: nothing is lost; added again later: the earlier days stay as an earlier stay
        const sameDay = !!existing.leftOn && existing.leftOn.getTime() >= today.getTime();
        const earlier = Array.isArray(existing.pastSpans) ? (existing.pastSpans as unknown[]) : [];
        await this.prisma.taskCollaborator.update({
          where: { id: existing.id },
          data: sameDay
            ? { status: 'accepted', part: 'active', leftOn: null }
            : { status: 'accepted', part: 'active', joinedOn: today, leftOn: null, pastSpans: [...earlier, { from: ymd(existing.joinedOn ?? existing.createdAt), to: ymd(existing.leftOn) }] as never },
        });
      } else {
        const data = { status: 'accepted' as const, part: 'active' as const, joinedOn: today, leftOn: null, startedAt: new Date(), finishedAt: null, plannedStart: null, plannedEnd: null, partEstimate: null, respondedAt: new Date(), invitedById: user.sub };
        if (existing) await this.prisma.taskCollaborator.update({ where: { id: existing.id }, data: { ...data, position: ++position } });
        else await this.prisma.taskCollaborator.create({ data: { taskId, userId: uid, position: ++position, ...data } });
      }
      added.push(uid);
    }
    if (added.length === 0) throw new BadRequestException('They are already on this project.');
    const byName = await this.nameOf(user.sub);
    for (const uid of added) {
      if (uid !== user.sub) await this.notifications.notifyOne(uid, 'group_added', { taskId, taskTitle: task.title, byName, dueDate: ymd(task.dueDate) });
    }
    const names = await Promise.all(added.map((u) => this.nameOf(u)));
    await this.tasks.logActivity(taskId, user.sub, 'group_members_added', { userIds: added, names });
    await this.tellManagerOfChange(user, task, `${byName} added ${names.join(', ')}.`);
    return this.list(user, taskId);
  }

  /** Makes a task a group project with its owner on it from the start. */
  private async startGroup(taskId: string, ownerId: string, since: Date, actorId: string) {
    const mine = await this.prisma.taskCollaborator.findUnique({ where: { taskId_userId: { taskId, userId: ownerId } } });
    const data = { status: 'accepted' as const, part: 'active' as const, isOwner: true, joinedOn: since, leftOn: null, plannedStart: null, plannedEnd: null, partEstimate: null, respondedAt: new Date() };
    // anyone else left on the list (they declined) is not part of the project
    await this.prisma.taskCollaborator.deleteMany({ where: { taskId, userId: { not: ownerId } } });
    if (mine) await this.prisma.taskCollaborator.update({ where: { id: mine.id }, data });
    else await this.prisma.taskCollaborator.create({ data: { taskId, userId: ownerId, invitedById: actorId, position: 1, startedAt: new Date(), ...data } });
    await this.prisma.task.update({ where: { id: taskId }, data: { workMode: GROUP_MODE, collaborated: true, assigneeId: ownerId } });
    // a clock the owner already has running on the task carries on as their own clock
    await this.tasks.moveTimerToMember(taskId, ownerId);
  }

  /** Everyone on a group project belongs to the team (department) of the task. */
  private async assertTeam(userIds: string[], departmentId: string) {
    for (const uid of userIds) await this.tasks.assertAssignable(uid);
    const inTeam = await this.prisma.user.findMany({ where: { id: { in: userIds }, ...AccessService.memberOf(departmentId) }, select: { id: true } });
    if (inTeam.length !== userIds.length) throw new BadRequestException('Everyone on a group project must belong to the team of the task.');
  }

  private async tellManagerOfChange(user: AccessTokenPayload, task: { id: string; title: string; departmentId: string }, change: string) {
    if (this.isManager(user, task.departmentId)) return;
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true, managerId: true } });
    const above = me?.managerId ?? (await this.prisma.department.findUnique({ where: { id: task.departmentId }, select: { headUserId: true } }))?.headUserId;
    if (above && above !== user.sub) await this.notifications.notifyOne(above, 'group_changed', { taskId: task.id, taskTitle: task.title, byName: me?.fullName, change });
  }

  /** Takes someone off a group project from today: they keep the days before. Added and removed on the same day, they were never on it. */
  private async removeMember(
    user: AccessTokenPayload,
    task: { id: string; title: string; departmentId: string; createdById: string; assigneeId: string | null; startDate: Date | null; status: { category: string } },
    row: { id: string; userId: string; status: string; joinedOn: Date | null; pastSpans: unknown; createdAt: Date },
  ) {
    if (task.status.category === 'done' || task.status.category === 'cancelled') throw new BadRequestException('This task is already finished, so who worked on it stays as it is.');
    const self = row.userId === user.sub;
    if (!self && !this.isManager(user, task.departmentId) && task.createdById !== user.sub) throw new ForbiddenException('Only a manager, or whoever created this project, can take someone else off it.');
    if (row.status !== 'accepted') throw new BadRequestException('They are not on this project now.');
    const staying = await this.prisma.taskCollaborator.findMany({ where: { taskId: task.id, status: 'accepted', id: { not: row.id } }, orderBy: { position: 'asc' } });
    if (staying.length === 0) throw new BadRequestException('Someone has to stay on the task. Add another person first.');
    await this.tasks.bankMemberTimer(task.id, row.userId, 'Auto-logged: taken off the group project');
    const today = new Date(await orgTodayUtcMidnight(this.prisma));
    const joined = row.joinedOn ?? row.createdAt;
    const earlier = Array.isArray(row.pastSpans) ? (row.pastSpans as { from: string; to: string }[]) : [];
    const neverCounted = joined.getTime() >= today.getTime() || (!!task.startDate && task.startDate.getTime() > today.getTime());
    if (neverCounted && earlier.length === 0) await this.prisma.taskCollaborator.delete({ where: { id: row.id } });
    else if (neverCounted) {
      const last = earlier[earlier.length - 1];
      await this.prisma.taskCollaborator.update({ where: { id: row.id }, data: { status: 'left', joinedOn: toDate(last.from), leftOn: toDate(last.to), pastSpans: earlier.slice(0, -1) as never } });
    } else await this.prisma.taskCollaborator.update({ where: { id: row.id }, data: { status: 'left', leftOn: today } });
    // the task is always somebody's: when its owner leaves, the next person on it takes that place
    if (task.assigneeId === row.userId) {
      const next = staying[0];
      await this.prisma.taskCollaborator.updateMany({ where: { taskId: task.id }, data: { isOwner: false } });
      await this.prisma.taskCollaborator.update({ where: { id: next.id }, data: { isOwner: true } });
      await this.prisma.task.update({ where: { id: task.id }, data: { assigneeId: next.userId } });
    }
    const byName = await this.nameOf(user.sub);
    const name = await this.nameOf(row.userId);
    if (!self) await this.notifications.notifyOne(row.userId, 'group_removed', { taskId: task.id, taskTitle: task.title, byName });
    await this.tasks.logActivity(task.id, user.sub, 'group_member_removed', { userId: row.userId, name });
    await this.tellManagerOfChange(user, task, self ? `${name} left the project.` : `${byName} took ${name} off the project.`);
  }

  // ── finishing a part ─────────────────────────────────────────────────────

  async finishPart(user: AccessTokenPayload, taskId: string, body: { part_description?: string; finished_on?: string; finished_time?: string; finished_now?: boolean; finish_note?: string } = {}) {
    const task = await this.task(taskId);
    await this.tasks.get(user, taskId);
    if (isGroupProject(task)) throw new BadRequestException('A group project has no separate parts: complete the task itself when the work is done.');
    const all = await this.rows(taskId);
    let row = all.find((r) => r.userId === user.sub && r.part === 'active' && r.status === 'accepted');
    // a manager or admin may finish whoever's turn it is
    if (!row && this.isManager(user, task.departmentId)) row = all.find((r) => r.part === 'active' && r.status === 'accepted');
    if (!row) throw new BadRequestException('It is not your turn on this task.');
    // the first person never had to write one when they started: they say what they did as they hand over
    const said = (body?.part_description ?? '').trim();
    if ((row.partDescription ?? '').trim().length < 3 && said.length >= 3) {
      await this.prisma.taskCollaborator.update({ where: { id: row.id }, data: { partDescription: said.slice(0, 500) } });
      row = { ...row, partDescription: said.slice(0, 500) };
    }
    if ((row.partDescription ?? '').trim().length < 3) throw new BadRequestException('Describe what you did in your part before finishing it.');

    // collaborators with their own days: whoever is next must have answered first, so the work never ends up with nobody
    const upNext = task.workMode === RELAY_MODE ? all.filter((r) => r.position > row!.position && (r.status === 'invited' || (r.status === 'accepted' && r.part === 'waiting'))).sort((a, b) => a.position - b.position)[0] : undefined;
    if (upNext?.status === 'invited') throw new BadRequestException(`${upNext.user.fullName} has not accepted yet. Ask them to accept, or remove them, and then finish your part.`);
    const waiting = all.filter((r) => r.status === 'accepted' && r.part === 'waiting' && r.id !== row!.id).sort((a, b) => a.position - b.position);
    const next = waiting[0] ?? null;
    const pending = all.some((r) => r.status === 'invited');

    // Stop their clock and record what they logged during their turn.
    // The last part completes the task: when it was finished is settled (or asked) before anything is changed.
    const { claimedDay, finishedAt } = !next && !pending
      ? await this.tasks.resolveFinish(user, await this.tasks.get(user, taskId) as never, { finishedOn: body.finished_on, finishedTime: body.finished_time, finishedNow: body.finished_now, ask: true })
      : { claimedDay: null, finishedAt: null };
    await this.tasks.bankTimerForHandoff(taskId, row.userId, 'Auto-logged: part finished', finishedAt ?? undefined);
    const logged = await this.prisma.timeLog.aggregate({ where: { taskId, userId: row.userId, loggedAt: { gte: row.startedAt ?? new Date(0) } }, _sum: { minutes: true } });
    const markDone = () =>
      this.prisma.taskCollaborator.update({
        where: { id: row!.id },
        data: { part: 'done', finishedAt: finishedAt ?? (claimedDay ? new Date(`${claimedDay}T12:00:00.000Z`) : new Date()), minutesLogged: logged._sum.minutes ?? 0, estimateUnit: task.estimateUnit, estimateValue: task.estimateValue },
      });

    const finisher = await this.prisma.user.findUnique({ where: { id: row.userId }, select: { fullName: true } });
    let outcome: 'handed_over' | 'completed' | 'waiting_for_invites';
    let onHold = false;

    if (next) {
      await markDone();
      // The days are used up when this part was finished after its end date and the days planned for the next person have already passed.
      // Then the later parts are NOT moved on their own: the task waits On Hold until a manager gives more days.
      const today = new Date(await orgTodayUtcMidnight(this.prisma));
      const lateBy = row.plannedEnd ? workingDaysAfter(row.plannedEnd, today) : 0;
      const nextDates = task.workMode === RELAY_MODE ? await this.prisma.taskCollaborator.findUnique({ where: { id: next.id }, select: { plannedEnd: true } }) : null;
      const noDaysLeft = task.workMode === RELAY_MODE
        ? lateBy > 0 && !!nextDates?.plannedEnd && nextDates.plannedEnd.getTime() < today.getTime()
        : !row.plannedEnd && !!task.dueDate && task.dueDate.getTime() < today.getTime();
      if (task.workMode === RELAY_MODE && !noDaysLeft) await this.moveLaterParts(task, row);
      await this.prisma.taskCollaborator.update({ where: { id: next.id }, data: { part: 'active', startedAt: new Date() } });
      await this.prisma.task.update({ where: { id: taskId }, data: { assigneeId: next.userId, timerStartedAt: null } });
      // a task that was sent for review or put on hold goes back to In Progress, so the next person's days are counted
      await this.tasks.resumeForNextPerson(taskId, user.sub);
      const turn = task.workMode === RELAY_MODE && !noDaysLeft ? await this.prisma.taskCollaborator.findUnique({ where: { id: next.id }, select: { plannedEnd: true } }) : null;
      if (!noDaysLeft) await this.notifications.notify(next.userId, 'collab_turn', { taskId, taskTitle: task.title, fromName: finisher?.fullName, ...(turn?.plannedEnd ? { dueDate: ymd(turn.plannedEnd) } : {}) });
      await this.tasks.logActivity(taskId, user.sub, 'collaborator_handoff', { from: row.userId, to: next.userId, ...(noDaysLeft ? { onHold: 'no days left' } : {}) });
      if (noDaysLeft) onHold = await this.tasks.holdForNoDays(taskId, next.userId, { fromName: finisher?.fullName, nextName: next.user.fullName });
      outcome = 'handed_over';
    } else if (pending) {
      await markDone();
      await this.tasks.logActivity(taskId, user.sub, 'collaborator_part_finished', { userId: row.userId, waitingForInvites: true });
      outcome = 'waiting_for_invites';
    } else {
      // Last part: finishing it completes the task, through the normal rules (open subtasks, required fields…).
      const done = await this.prisma.workflowStatus.findFirst({ where: { workflowId: task.workflowId, category: 'done' }, orderBy: { displayOrder: 'asc' } });
      if (!done) throw new BadRequestException("This task's workflow has no Completed status.");
      await markDone(); // so the completion check below sees nobody left waiting
      try {
        await this.tasks.transition(user, taskId, done.id, undefined, undefined, { finishedOn: body.finished_on, finishedTime: body.finished_time, finishedNow: body.finished_now, finishNote: body.finish_note, ask: true });
      } catch (err) {
        await this.prisma.taskCollaborator.update({ where: { id: row.id }, data: { part: 'active', finishedAt: null } });
        throw err;
      }
      await this.tasks.logActivity(taskId, user.sub, 'collaborator_part_finished', { userId: row.userId, completed: true });
      outcome = 'completed';
    }
    return { outcome, on_hold: onHold, ...(await this.list(user, taskId)) };
  }

  /** A part finished after its end date moves every later part (and the task's end) by as many working days. */
  private async moveLaterParts(task: { id: string; title: string }, finished: { position: number; plannedEnd: Date | null }) {
    if (!finished.plannedEnd) return;
    const today = new Date(await orgTodayUtcMidnight(this.prisma));
    const late = workingDaysAfter(finished.plannedEnd, today);
    if (late <= 0) return;
    const later = await this.prisma.taskCollaborator.findMany({ where: { taskId: task.id, position: { gt: finished.position }, status: { in: ['invited', 'accepted'] }, part: 'waiting' }, orderBy: { position: 'asc' } });
    for (const r of later) {
      if (!r.plannedStart || !r.plannedEnd) continue;
      const start = shiftPlannedDays(r.plannedStart, late);
      const end = shiftPlannedDays(r.plannedEnd, late);
      await this.prisma.taskCollaborator.update({ where: { id: r.id }, data: { plannedStart: start, plannedEnd: end } });
      await this.notifications.notify(r.userId, 'part_moved', { taskId: task.id, taskTitle: task.title, startDate: ymd(start), dueDate: ymd(end) });
    }
    if (later.length) await this.reflow(task.id, Number.MAX_SAFE_INTEGER);
  }

  // ── nudging ──────────────────────────────────────────────────────────────

  /** The owner reminds an invited person who has not answered yet (once a day at most). */
  async nudge(user: AccessTokenPayload, taskId: string, targetUserId: string) {
    const task = await this.task(taskId);
    await this.tasks.get(user, taskId);
    await this.assertMember(user, task);
    const invite = await this.prisma.taskCollaborator.findFirst({ where: { taskId, userId: targetUserId, status: 'invited' } });
    if (!invite) throw new BadRequestException('This person has already answered, or was not invited.');
    const today = new Date(Date.now() - 20 * 3_600_000);
    const recent = await this.prisma.reminderLog.findFirst({ where: { kind: 'invite_nudge', subjectKey: invite.id, sentAt: { gte: today } }, select: { id: true } });
    if (recent) throw new BadRequestException('You already reminded them today.');
    await this.prisma.reminderLog.create({ data: { kind: 'invite_nudge', subjectKey: invite.id, userId: targetUserId } });
    const inviter = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    await this.notifications.notify(targetUserId, 'collab_invited', { taskId, taskTitle: task.title, inviterName: inviter?.fullName ?? user.email });
    return { success: true };
  }

  // ── removing ─────────────────────────────────────────────────────────────

  async remove(user: AccessTokenPayload, taskId: string, targetUserId: string) {
    const task = await this.task(taskId);
    await this.tasks.get(user, taskId);
    const row = await this.prisma.taskCollaborator.findUnique({ where: { taskId_userId: { taskId, userId: targetUserId } } });
    if (!row) throw new NotFoundException('That person is not on this task.');
    if (isGroupProject(task)) {
      await this.removeMember(user, task, row);
      // someone who left no longer has the task to read
      return row.userId === user.sub && !this.isManager(user, task.departmentId) ? { removed: true } : this.list(user, taskId);
    }
    const manager = this.isManager(user, task.departmentId);
    const self = row.userId === user.sub;
    if (row.isOwner) throw new BadRequestException("The owner's part cannot be removed.");
    if (row.part === 'active') throw new BadRequestException('They are working on it right now — finish their part first.');
    if (row.part === 'done') throw new BadRequestException('A finished part stays on the record.');
    const invitedByMe = row.invitedById === user.sub;
    if (!self && !manager && !invitedByMe && task.createdById !== user.sub) throw new ForbiddenException('You cannot remove this person.');
    await this.prisma.taskCollaborator.delete({ where: { id: row.id } });
    if (task.workMode === RELAY_MODE) await this.reflow(taskId);
    const remaining = await this.prisma.taskCollaborator.count({ where: { taskId, isOwner: false, status: { not: 'declined' } } });
    if (remaining === 0) await this.prisma.task.update({ where: { id: taskId }, data: { collaborated: false, workMode: null } });
    await this.tasks.logActivity(taskId, user.sub, 'collaborator_removed', { userId: targetUserId });
    return this.list(user, taskId);
  }
}
