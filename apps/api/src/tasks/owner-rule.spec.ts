import { BadRequestException } from '@nestjs/common';
import { TasksService } from './tasks.service';

/** A task always has an owner: it can be handed to somebody else, never taken off someone and left with nobody. */
function assign(existing: Record<string, unknown>, to: string | null) {
  const fake: any = {
    get: async () => existing,
    isManagerOrAbove: () => true,
    assertAssignable: async () => undefined,
    isPastItsEnd: async () => false,
    bankRunningTimer: async () => undefined,
    prisma: { task: { update: async () => ({ title: 't' }) } },
    logActivity: async () => undefined,
    notifications: { notify: async () => undefined },
    notifyManagerOfAssignment: async () => undefined,
    nameOfPerson: async () => 'Boss',
  };
  return (TasksService.prototype as any).assign.call(fake, { sub: 'boss' }, 't1', to);
}
const task = { assigneeId: 'u1', departmentId: 'd1', isGroup: false, status: { category: 'todo' }, timerStartedAt: null };

describe('every task has an owner', () => {
  it('taking the owner off a task is refused', async () => {
    await expect(assign(task, null)).rejects.toBeInstanceOf(BadRequestException);
    await expect(assign(task, null)).rejects.toThrow('always needs an owner');
  });
  it('giving it to somebody else is fine', async () => {
    await expect(assign(task, 'u2')).resolves.toBeDefined();
  });
  it('the umbrella of a group task is the one task without an owner', async () => {
    await expect(assign({ ...task, isGroup: true, assigneeId: null }, null)).resolves.toBeDefined();
  });
});
