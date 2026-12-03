import { TasksService } from './tasks.service';

/** Time typed in by a manager belongs to the person who did the work (30 Nov 2026: it was filed under the manager). */
function add(user: string, forUser?: string, collaborators: string[] = []) {
  const saved: { userId: string }[] = [];
  const checked: string[] = [];
  const fake: any = {
    get: async () => ({ id: 't1', estimateUnit: 'hours', departmentId: 'd1', assigneeId: 'owner' }),
    isManagerOrAbove: () => true,
    isAdminUser: () => false,
    assertLoggable: async (_m: number, _d: unknown, _f: boolean, whose: string) => { checked.push(whose); },
    sumTimeLogMinutes: async () => 0,
    logActivity: async () => undefined,
    notifyIfEffortBudgetCrossed: async () => undefined,
    prisma: {
      taskCollaborator: { findMany: async () => collaborators.map((userId) => ({ userId })) },
      timeLog: { create: async ({ data }: any) => { saved.push(data); return data; } },
      task: { update: async () => ({}) },
    },
  };
  const run = (TasksService.prototype as any).addTimeLog.call(fake, { sub: user }, 't1', 60, 'note', undefined, forUser);
  return { run, saved, checked };
}

describe('whose time a typed entry is', () => {
  it('a manager adding time files it under the owner of the task', async () => {
    const a = add('boss');
    await a.run;
    expect(a.saved[0].userId).toBe('owner');
    expect(a.checked).toEqual(['owner']);
  });
  it('someone working on the task files it under themselves', async () => {
    const a = add('helper', undefined, ['helper']);
    await a.run;
    expect(a.saved[0].userId).toBe('helper');
  });
  it('a named collaborator gets it, a stranger cannot be named', async () => {
    const a = add('boss', 'helper', ['helper']);
    await a.run;
    expect(a.saved[0].userId).toBe('helper');
    await expect(add('boss', 'stranger').run).rejects.toThrow('owner of this task');
  });
});
