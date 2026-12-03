import { minutesAgainstPlan } from '../common/team.util';
import { NOT_A_SUBTASK } from '../common/subtask.util';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { estimateTotalMinutes } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { HolidayCalendarsService } from '../holiday-calendars/holiday-calendars.service';
import { effectiveDueDate, isOverdueOnBusinessDay } from '../common/business-days.util';

export interface OpenTaskStats {
  open_count: number;
  overdue_count: number;
  over_budget_count: number;
  estimated_count: number;
}

/**
 * The one definition of "overdue" and "over budget" for open work, shared by the dashboards
 * (live) and the report aggregator (cached) so a number on a dashboard card always matches the
 * report built from the same data and the task list it drills into.
 *  - Overdue: business-day-aware (weekends + the assignee's regional holidays), per assignee.
 *  - Over budget: logged minutes exceed the effort budget (see @taskapp/shared-types effort.ts).
 */
@Injectable()
export class TaskStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly holidayCalendars: HolidayCalendarsService,
  ) {}

  async computeOpenTaskStats(where: Prisma.TaskWhereInput): Promise<OpenTaskStats> {
    const openTasks = await this.prisma.task.findMany({
      where: { deletedAt: null, isGroup: false, AND: [NOT_A_SUBTASK], ...where, status: { category: { in: ['todo', 'in_progress'] } } },
      select: {
        onHoldSince: true,
        overdueWaived: true,
        heldDays: true,
        graceDays: true,
        status: { select: { isReviewStatus: true } },
        subtaskChangeRequests: { where: { status: 'pending' }, select: { id: true }, take: 1 },
        dueDate: true,
        startDate: true,
        estimateValue: true,
        estimateUnit: true,
        assignee: { select: { workCountry: true, workState: true } },
        timeLogs: { select: { minutes: true, userId: true } },
        workMode: true,
      },
    });

    const now = new Date();
    let overdue = 0;
    let overBudget = 0;
    let estimated = 0;

    for (const task of openTasks) {
      // work recorded afterwards for dates that were already over is never overdue (unless a manager marked it so)
      // waiting for review, or for an answer to a request for more time, is not the person's doing: never counted as overdue
      if (task.dueDate && task.assignee && !task.onHoldSince && !task.overdueWaived && !task.status.isReviewStatus && task.subtaskChangeRequests.length === 0) {
        const holidays = await this.holidayCalendars.getHolidayDateKeys(task.assignee.workCountry, task.assignee.workState);
        if (isOverdueOnBusinessDay(effectiveDueDate(task.dueDate, task.heldDays, holidays), now, holidays, task.graceDays)) overdue++;
      }
      const budget = estimateTotalMinutes({
        value: task.estimateValue,
        unit: task.estimateUnit,
        startDate: task.startDate,
        dueDate: task.dueDate,
      });
      if (budget !== null) {
        estimated++;
        if (minutesAgainstPlan(task) > budget) overBudget++;
      }
    }

    return { open_count: openTasks.length, overdue_count: overdue, over_budget_count: overBudget, estimated_count: estimated };
  }
}
