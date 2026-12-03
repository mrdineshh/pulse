import { BadRequestException } from '@nestjs/common';
import { TasksService } from './tasks.service';

type Transition = (user: { sub: string; permissions: string[] }, id: string, toStatusId: string) => Promise<unknown>;

/** Runs the real transition() up to the To Do rule, with a fake task and database. */
function transitionWith(opts: { fromCategory: string; manager: boolean }) {
  const fake = {
    get: async () => ({ id: 't1', statusId: 'from', departmentId: 'd', assigneeId: 'u1', workflowId: 'w', status: { category: opts.fromCategory } }),
    isManagerOrAbove: () => opts.manager,
    prisma: { workflowStatus: { findFirst: async () => ({ id: 'todo', category: 'todo', requiresHoldReason: false }) } },
  };
  const transition = (TasksService.prototype as unknown as { transition: Transition }).transition.bind(fake);
  return (user: { sub: string; permissions: string[] }) => transition(user, 't1', 'todo');
}

const codeOf = (e: unknown) => ((e as BadRequestException).getResponse?.() as { code?: string } | undefined)?.code;

describe('a started task cannot go back to To Do', () => {
  const employee = { sub: 'u1', permissions: [] };

  it.each(['in_progress', 'done', 'cancelled'])('refuses an employee moving a %s task back to To Do, with a code the app explains', async (category) => {
    const err = await transitionWith({ fromCategory: category, manager: false })(employee).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(codeOf(err)).toBe('CANNOT_RETURN_TO_TODO');
    expect((err as BadRequestException).message).toContain('cannot go back to To Do');
  });

  it('does not apply the rule to a manager (they can send a task back, e.g. when reviewing it)', async () => {
    const err = await transitionWith({ fromCategory: 'in_progress', manager: true })({ sub: 'm1', permissions: [] }).catch((e) => e);
    // it carries on past the rule (and then trips over the parts this fake leaves out)
    expect(codeOf(err)).not.toBe('CANNOT_RETURN_TO_TODO');
  });
});
