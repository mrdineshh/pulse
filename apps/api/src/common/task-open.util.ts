import { ForbiddenException } from '@nestjs/common';
import type { AccessTokenPayload } from '../auth/auth.service';
import type { PrismaService } from '../prisma/prisma.service';
import { grantCovers } from './access-grants.util';
import { can } from './permissions.util';

/**
 * An employee opens only their own work and the group projects they are on, never a colleague's task in the same department.
 * It only narrows: call it after the department check. Managers (of that department), organisation-wide roles and Tasks grants are not affected.
 */
export async function assertMayOpen(prisma: PrismaService, user: AccessTokenPayload, task: { id: string; departmentId: string; assigneeId: string | null }): Promise<void> {
  if (user.hasOrgWideRole || can(user, 'task.delete', task.departmentId)) return;
  if (task.assigneeId === user.sub) return;
  if (grantCovers(user, 'tasks', { userId: task.assigneeId, departmentId: task.departmentId })) return;
  const me = user.sub;
  const onIt = { collaborators: { some: { userId: me, status: { in: ['invited' as const, 'accepted' as const] } } } };
  const hasMine = { subtasks: { some: { assigneeId: me, deletedAt: null } } };
  const own = await prisma.task.findFirst({
    where: {
      id: task.id,
      OR: [
        onIt,
        // nobody's task stays open to the team, so it can be taken (a group task's umbrella has no owner either: not that)
        { assigneeId: null, isGroup: false },
        // those who may review it without a manager's role: the department's head and the doer's line manager
        { department: { headUserId: me } },
        { assignee: { managerId: me } },
        // a main task I have a subtask in, and a subtask of my own main task or shared project
        hasMine,
        { parentTask: { is: { OR: [{ assigneeId: me }, onIt] } } },
        // a group task: everyone with a part in it
        { parentTask: { is: { isGroup: true, ...hasMine } } },
        { parentTask: { is: { parentTask: { is: { isGroup: true, ...hasMine } } } } },
        // asked to approve it
        { approvalSteps: { some: { approverId: me } } },
      ],
    },
    select: { id: true },
  });
  if (!own) throw new ForbiddenException('You can open only your own tasks and the group projects you are on.');
}
