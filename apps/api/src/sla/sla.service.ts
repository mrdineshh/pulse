import { Injectable, Logger } from '@nestjs/common';
import { getOrgHolidays, isWorkingDay } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { WORK_END_MINUTE, WORK_START_MINUTE } from '../common/time.util';

export type SlaStatus = 'on_track' | 'at_risk' | 'breached' | 'met' | 'late' | 'paused';

export interface SlaClock {
  target_minutes: number;
  elapsed_minutes: number;
  percent: number;
  status: SlaStatus;
  /** Working minutes left before the target (negative once past it). */
  remaining_minutes: number;
}

export interface SlaInfo {
  policy_id: string;
  policy_name: string;
  response: SlaClock;
  resolution: SlaClock;
}

/** At this share of the target the clock turns "at risk". */
export const SLA_AT_RISK_PERCENT = 80;

const DAY_MS = 24 * 60 * 60 * 1000;
/** A working day is the 9 office hours, 9:30 AM to 6:30 PM in the office timezone (IST). */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const WORK_START_MS = WORK_START_MINUTE * 60 * 1000;
const WORK_END_MS = WORK_END_MINUTE * 60 * 1000;

/**
 * Working minutes between two instants: only the 9:30-18:30 window of Monday-Friday days that are
 * not organisation holidays counts, so a ticket raised on Friday evening does not "breach" over the
 * weekend or overnight.
 */
export function businessMinutesBetween(from: Date, to: Date): number {
  if (to <= from) return 0;
  const holidays = getOrgHolidays();
  // Shift into IST so UTC calendar fields read as local office time.
  const f = from.getTime() + IST_OFFSET_MS;
  const t = to.getTime() + IST_OFFSET_MS;
  let minutes = 0;
  let day = Math.floor(f / DAY_MS) * DAY_MS;
  const lastDay = Math.floor(t / DAY_MS) * DAY_MS;
  while (day <= lastDay) {
    if (isWorkingDay(new Date(day), holidays)) {
      const start = Math.max(f, day + WORK_START_MS);
      const end = Math.min(t, day + WORK_END_MS);
      if (end > start) minutes += (end - start) / 60_000;
    }
    day += DAY_MS;
  }
  return Math.round(minutes);
}

function clock(target: number, elapsed: number, finished: boolean, paused = false): SlaClock {
  const percent = target > 0 ? Math.round((elapsed / target) * 100) : 0;
  let status: SlaStatus;
  if (paused && !finished) status = 'paused';
  else if (finished) status = elapsed <= target ? 'met' : 'late';
  else if (elapsed > target) status = 'breached';
  else if (percent >= SLA_AT_RISK_PERCENT) status = 'at_risk';
  else status = 'on_track';
  return { target_minutes: target, elapsed_minutes: elapsed, percent, status, remaining_minutes: target - elapsed };
}

interface TaskForSla {
  createdAt: Date;
  completedAt: Date | null;
  slaResponseAt: Date | null;
  /** While On Hold the resolution clock is paused; slaHoldMinutes is the time paused by earlier holds. */
  onHoldSince?: Date | null;
  slaHoldMinutes?: number;
  status?: { category: string } | null;
}

/**
 * Service-level targets for tasks. A policy sets how fast work should start (response) and finish
 * (resolution), in working time, for a priority and/or department. Every task is matched to the most
 * specific active policy, then measured against it: on track, at risk (80%+), breached, or — once
 * finished — met / late.
 */
@Injectable()
export class SlaService {
  private readonly logger = new Logger(SlaService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Most specific active policy for a task: priority + department beats priority, beats department, beats generic. */
  async matchPolicy(priorityId: string | null | undefined, departmentId: string | null | undefined) {
    const policies = await this.prisma.sLAPolicy.findMany({ where: { isActive: true } });
    let best: (typeof policies)[number] | null = null;
    let bestScore = -1;
    for (const p of policies) {
      if (p.priorityId && p.priorityId !== priorityId) continue;
      if (p.departmentId && p.departmentId !== departmentId) continue;
      const score = (p.priorityId ? 2 : 0) + (p.departmentId ? 1 : 0);
      if (score > bestScore || (score === bestScore && best && p.resolutionTimeMinutes < best.resolutionTimeMinutes)) {
        best = p;
        bestScore = score;
      }
    }
    return best;
  }

  evaluate(
    task: TaskForSla,
    policy: { id: string; name: string; responseTimeMinutes: number; resolutionTimeMinutes: number },
    now = new Date(),
  ): SlaInfo {
    const finished = !!task.completedAt || task.status?.category === 'done';
    const end = task.completedAt ?? now;
    const responded = task.slaResponseAt ?? (finished ? task.completedAt : null);
    const responseElapsed = businessMinutesBetween(task.createdAt, responded ?? now);
    const onHold = !finished && !!task.onHoldSince;
    // Time spent on hold does not count against the resolution target.
    const heldNow = onHold ? businessMinutesBetween(task.onHoldSince!, end) : 0;
    const resolutionElapsed = Math.max(0, businessMinutesBetween(task.createdAt, end) - (task.slaHoldMinutes ?? 0) - heldNow);
    return {
      policy_id: policy.id,
      policy_name: policy.name,
      response: clock(policy.responseTimeMinutes, responseElapsed, !!responded),
      resolution: clock(policy.resolutionTimeMinutes, resolutionElapsed, finished, onHold),
    };
  }

  /** A task's SLA, or null when no policy applies to it. */
  async forTask(task: TaskForSla & { slaPolicyId: string | null; priorityId: string | null; departmentId: string }) {
    const policy = task.slaPolicyId
      ? await this.prisma.sLAPolicy.findUnique({ where: { id: task.slaPolicyId } })
      : await this.matchPolicy(task.priorityId, task.departmentId);
    if (!policy) return null;
    return this.evaluate(task, policy);
  }

  /** Fills in missing links: matches policies to tasks that have none, and stamps when work started. */
  async maintain() {
    const untracked = await this.prisma.task.findMany({
      where: { deletedAt: null, slaPolicyId: null },
      select: { id: true, priorityId: true, departmentId: true },
      take: 500,
    });
    let linked = 0;
    for (const t of untracked) {
      const policy = await this.matchPolicy(t.priorityId, t.departmentId);
      if (policy) {
        await this.prisma.task.update({ where: { id: t.id }, data: { slaPolicyId: policy.id } });
        linked++;
      }
    }
    // Work that started before response times were tracked: use the first status change.
    const unstamped = await this.prisma.task.findMany({
      where: { deletedAt: null, slaResponseAt: null, status: { category: { not: 'todo' } } },
      select: { id: true, createdAt: true, completedAt: true },
      take: 500,
    });
    for (const t of unstamped) {
      const first = await this.prisma.activityLogEntry.findFirst({
        where: { taskId: t.id, action: 'status_changed' },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      });
      await this.prisma.task.update({
        where: { id: t.id },
        data: { slaResponseAt: first?.createdAt ?? t.completedAt ?? t.createdAt },
      });
    }
    return { linked, stamped: unstamped.length };
  }
}
