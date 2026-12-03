import { CALL_MAX_MINUTES } from '@taskapp/shared-types';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';

/**
 * Turns one task into a customer call: the task IS the call now, so it is removed (not archived) and a call
 * is created for the person who owned the task, remembering which task it came from. The call starts
 * with "details pending" so that person fills in what happened and how long it went.
 * Used both when an Admin converts tasks directly and when a manager approves an employee's request.
 */
export async function convertTaskToCall(
  prisma: PrismaService,
  notifications: NotificationsService,
  actorId: string,
  taskId: string,
): Promise<{ callId: string }> {
  const task = await prisma.task.findFirst({ where: { id: taskId, deletedAt: null } });
  if (!task) throw new NotFoundException('Task not found');
  if (task.isGroup || task.parentTaskId) throw new BadRequestException('Group and sub tasks cannot be converted.');
  if (task.workMode === 'group' || task.workMode === 'relay') throw new BadRequestException('A task that several people share cannot be turned into one person\'s call. Add the call on its own instead.');

  let minutes = task.totalLoggedMinutes;
  if (task.timerStartedAt) minutes += Math.max(0, Math.round((Date.now() - task.timerStartedAt.getTime()) / 60_000));
  const ownerId = task.assigneeId ?? task.createdById;
  const callDay = task.startDate ?? task.createdAt;

  const call = await prisma.$transaction(async (tx) => {
    const created = await tx.customerCall.create({
      data: {
        customerName: task.title.trim().slice(0, 200),
        callDate: new Date(Date.UTC(callDay.getUTCFullYear(), callDay.getUTCMonth(), callDay.getUTCDate())),
        durationMinutes: Math.min(minutes, CALL_MAX_MINUTES),
        description: task.description?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || null,
        departmentId: task.departmentId,
        ownerId,
        createdById: actorId,
        detailsPending: true,
        convertedFromTaskId: task.id,
        convertedFromTaskTitle: task.title,
        convertedAt: new Date(),
      },
    });
    // the task has become the call, so nothing is left behind in Archived tasks (the call keeps the title, the date, the time and who it came from)
    await tx.task.delete({ where: { id: task.id } });
    return created;
  });

  await notifications.notify(ownerId, 'call_details_requested', { callId: call.id, taskTitle: task.title });
  return { callId: call.id };
}
