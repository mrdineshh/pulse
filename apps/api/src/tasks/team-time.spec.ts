import { TasksService } from './tasks.service';

/** Time typed in by a manager or corrected by an admin on a group project is always one named person's (1 Dec 2026). */
function world(workMode: string | null) {
  const logs: { userId: string; minutes: number }[] = [{ userId: 'A', minutes: 120 }, { userId: 'B', minutes: 60 }];
  const task = { id: 't', departmentId: 'd', assigneeId: 'A', estimateUnit: 'hours', workMode, status: { category: 'done' } };
  const fake = {
    get: async () => task,
    isManagerOrAbove: () => true,
    isAdminUser: () => true,
    assertLoggable: async () => undefined,
    sumTimeLogMinutes: async () => logs.reduce((a, l) => a + l.minutes, 0),
    logActivity: async () => undefined,
    notifyIfEffortBudgetCrossed: async () => undefined,
    prisma: {
      task: { findFirst: async () => task, update: async () => ({}) },
      taskCollaborator: {
        findMany: async () => [{ userId: 'A' }, { userId: 'B' }],
        findFirst: async ({ where }: { where: { userId: string } }) => (['A', 'B'].includes(where.userId) ? { id: 'r' } : null),
      },
      timeLog: {
        create: async ({ data }: { data: { userId: string; minutes: number } }) => { logs.push({ userId: data.userId, minutes: data.minutes }); return { id: 'l' }; },
        aggregate: async ({ where }: { where: { userId: string } }) => ({ _sum: { minutes: logs.filter((l) => l.userId === where.userId).reduce((a, l) => a + l.minutes, 0) } }),
      },
    },
  };
  const proto = TasksService.prototype as any;
  return {
    logs,
    add: (sub: string, forUser?: string) => proto.addTimeLog.call(fake, { sub }, 't', 30, undefined, undefined, forUser),
    adjust: (dto: Record<string, unknown>) => proto.adjustOutcome.call(fake, { sub: 'boss' }, 't', dto),
    of: (id: string) => logs.filter((l) => l.userId === id).reduce((a, l) => a + l.minutes, 0),
  };
}

describe('time by hand on a group project', () => {
  it('asks a manager who is not on it whose time it is', async () => {
    await expect(world('group').add('boss')).rejects.toThrow('Choose whose time this is');
  });
  it('files it under the person chosen, or under yourself when you are on it', async () => {
    const w = world('group');
    await w.add('boss', 'B');
    await w.add('A');
    expect([w.of('A'), w.of('B')]).toEqual([150, 90]);
  });
  it('keeps an ordinary task as it was: the owner', async () => {
    const w = world(null);
    await w.add('boss');
    expect(w.of('A')).toBe(150);
  });
  it('corrects one person’s total and leaves the others alone', async () => {
    const w = world('group');
    await expect(w.adjust({ total_minutes: 200 })).rejects.toThrow('Choose whose time');
    await expect(w.adjust({ total_minutes: 200, user_id: 'stranger' })).rejects.toThrow('has not been on this project');
    await w.adjust({ total_minutes: 200, user_id: 'B' });
    expect([w.of('A'), w.of('B')]).toEqual([120, 200]);
  });
});
