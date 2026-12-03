import { CollaboratorsService } from './collaborators.service';

type Row = { id: string; userId: string; part: string; status: string; position: number; partDescription: string | null; startedAt: Date | null; isOwner?: boolean };

function setup(rows: Row[], opts: { manager?: boolean } = {}) {
  const calls: string[] = [];
  const updates: { id: string; data: Record<string, unknown> }[] = [];
  const fake = {
    task: async () => ({ id: 't', title: 'Shared task', departmentId: 'd', workflowId: 'w', parentTaskId: null, status: { category: 'in_progress' } }),
    rows: async () => rows,
    isManager: () => !!opts.manager,
    list: async () => ({ ok: true }),
    tasks: {
      get: async () => ({}),
      bankTimerForHandoff: async () => 0,
      resumeForNextPerson: async () => void calls.push('resume'),
      logActivity: async (_t: string, _a: string, action: string) => void calls.push(action),
    },
    prisma: {
      timeLog: { aggregate: async () => ({ _sum: { minutes: 30 } }) },
      user: { findUnique: async () => ({ fullName: 'Rithin' }) },
      taskCollaborator: { update: async (a: { where: { id: string }; data: Record<string, unknown> }) => void updates.push({ id: a.where.id, data: a.data }) },
      task: { update: async () => ({}) },
    },
    notifications: { notify: async (_u: string, type: string) => void calls.push(`notify:${type}`) },
  };
  return { fake, calls, updates };
}

const rows = (): Row[] => [
  { id: 'c1', userId: 'rithin', part: 'active', status: 'accepted', position: 1, partDescription: 'Revised the SOW', startedAt: new Date('2026-11-03'), isOwner: true },
  { id: 'c2', userId: 'jinoy', part: 'waiting', status: 'accepted', position: 2, partDescription: 'Review the SOW', startedAt: null },
];

describe('passing a shared task to the next collaborator', () => {
  const finish = (CollaboratorsService.prototype as unknown as { finishPart: (u: unknown, id: string) => Promise<{ outcome: string }> }).finishPart;

  it('hands the turn to the next person and puts the task back In Progress for them', async () => {
    const { fake, calls, updates } = setup(rows());
    const res = await finish.call(fake, { sub: 'rithin', permissions: [] }, 't');
    expect(res.outcome).toBe('handed_over');
    expect(updates.find((u) => u.id === 'c1')!.data.part).toBe('done');
    expect(updates.find((u) => u.id === 'c2')!.data.part).toBe('active');
    expect(calls).toContain('resume');
    expect(calls).toContain('notify:collab_turn');
  });

  it('lets a manager pass the turn on for whoever has it', async () => {
    const { fake } = setup(rows(), { manager: true });
    const res = await finish.call(fake, { sub: 'a-manager', permissions: [] }, 't');
    expect(res.outcome).toBe('handed_over');
  });

  it('does not let somebody else pass the turn on', async () => {
    const { fake } = setup(rows());
    await expect(finish.call(fake, { sub: 'someone-else', permissions: [] }, 't')).rejects.toThrow('It is not your turn');
  });
});
