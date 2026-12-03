import { CollaboratorsService } from './collaborators.service';

/** Putting people on a task, taking them off and handing it over (owner, 1 Dec 2026), against a small stand-in database. */
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

type Row = Record<string, any>;

const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([key, want]) => {
    if (key === 'taskId_userId') return row.taskId === (want as Row).taskId && row.userId === (want as Row).userId;
    if (key === 'task' || key === 'user') return true;
    const have = row[key] ?? null;
    if (want === null || typeof want !== 'object' || want instanceof Date) return have === want;
    const w = want as Row;
    return (!('in' in w) || w.in.includes(have)) && (!('not' in w) || (w.not === null ? have !== null : have !== w.not))
      && (!('gt' in w) || have > w.gt) && (!('lte' in w) || (have !== null && have <= w.lte));
  });

function world(task: Row = {}, rows: Row[] = []) {
  const state = {
    task: { id: 't', title: 'Recruiter agent', departmentId: 'd', createdById: 'A', assigneeId: 'A', isGroup: false, workMode: null, collaborated: false, startDate: D('2026-12-01'), dueDate: D('2026-12-03'), estimateUnit: 'days', estimateValue: 3, status: { category: 'in_progress' }, workflowId: 'w', deletedAt: null, ...task } as Row,
    rows: rows.map((r, i) => ({ id: `r${i}`, taskId: 't', status: 'accepted', part: 'active', isOwner: false, position: i + 1, createdAt: D('2026-12-01'), joinedOn: null, leftOn: null, pastSpans: null, plannedStart: null, plannedEnd: null, partEstimate: null, partDescription: null, startedAt: null, finishedAt: null, timerStartedAt: null, ...r })) as Row[],
    notices: [] as { to: string; type: string; payload: Row }[],
    log: [] as string[],
    next: rows.length,
  };
  const withUser = (r: Row) => ({ ...r, user: { id: r.userId, fullName: `Person ${r.userId}`, email: '', avatarUrl: null } });
  const find = (where: Row) => state.rows.filter((r) => matches(r, where)).sort((a, b) => a.position - b.position);
  const prisma = {
    organizationSettings: { findFirst: async () => ({ timezone: 'Asia/Kolkata' }) },
    task: {
      findFirst: async () => state.task,
      findUniqueOrThrow: async () => state.task,
      update: async ({ data }: { data: Row }) => Object.assign(state.task, data),
    },
    taskCollaborator: {
      findMany: async ({ where }: { where: Row }) => find(where).map(withUser),
      findFirst: async ({ where }: { where: Row }) => find(where)[0] ?? null,
      findUnique: async ({ where }: { where: Row }) => find(where)[0] ?? null,
      findUniqueOrThrow: async ({ where }: { where: Row }) => find(where)[0],
      count: async ({ where }: { where: Row }) => find(where).length,
      aggregate: async ({ where }: { where: Row }) => ({ _max: { position: Math.max(0, ...find(where).map((r) => r.position)) || null } }),
      create: async ({ data }: { data: Row }) => { const r = { id: `r${state.next++}`, joinedOn: null, leftOn: null, pastSpans: null, plannedStart: null, plannedEnd: null, partEstimate: null, partDescription: null, startedAt: null, finishedAt: null, timerStartedAt: null, isOwner: false, createdAt: new Date(), ...data }; state.rows.push(r); return r; },
      update: async ({ where, data }: { where: Row; data: Row }) => Object.assign(find(where)[0], data),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => { find(where).forEach((r) => Object.assign(r, data)); return { count: 0 }; },
      delete: async ({ where }: { where: Row }) => { state.rows = state.rows.filter((r) => !matches(r, where)); },
      deleteMany: async ({ where }: { where: Row }) => { state.rows = state.rows.filter((r) => !matches(r, where)); return { count: 0 }; },
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ fullName: `Person ${where.id}`, managerId: 'boss' }),
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => id !== 'outsider').map((id) => ({ id })),
    },
    department: { findUnique: async () => ({ headUserId: 'head' }) },
    timeLog: { aggregate: async () => ({ _sum: { minutes: 0 } }) },
    workflowStatus: { findFirst: async () => ({ id: 'done' }) },
    reminderLog: {},
  };
  const notifications = {
    notify: async (to: string, type: string, payload: Row) => void state.notices.push({ to, type, payload }),
    notifyOne: async (to: string, type: string, payload: Row) => void state.notices.push({ to, type, payload }),
  };
  const tasks = {
    get: async () => state.task,
    logActivity: async (_t: string, _a: string, action: string) => void state.log.push(action),
    assertAssignable: async () => undefined,
    moveTimerToMember: async () => undefined,
    bankMemberTimer: async () => 0,
    bankTimerForHandoff: async () => 0,
    resumeForNextPerson: async () => undefined,
    holdForNoDays: async (_t: string, to: string) => { state.log.push(`hold:${to}`); return true; },
    resumeWhenDaysGiven: async () => false,
    transition: async () => void (state.task.status = { category: 'done' }),
  };
  const service = new CollaboratorsService(prisma as never, notifications as never, tasks as never);
  const row = (userId: string) => state.rows.find((r) => r.userId === userId)!;
  return { service, state, row, tasks };
}

const as = (sub: string, manager = false) => ({ sub, email: `${sub}@x`, permissions: manager ? ['task.delete'] : [] }) as never;

beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-01T08:00:00Z')));
afterEach(() => jest.useRealTimers());

describe('putting people on a group project', () => {
  it('adds them at once: the owner from the first day, the others from today, and tells the manager when an employee does it', async () => {
    const w = world({ startDate: D('2026-11-30') });
    await w.service.addMembers(as('A'), 't', ['B']);
    expect(w.state.task).toMatchObject({ workMode: 'group', collaborated: true, assigneeId: 'A' });
    expect([w.row('A').status, day(w.row('A').joinedOn), w.row('A').isOwner]).toEqual(['accepted', '2026-11-30', true]);
    expect([w.row('B').status, day(w.row('B').joinedOn)]).toEqual(['accepted', '2026-12-01']);
    expect(w.state.notices.map((n) => `${n.to}:${n.type}`).sort()).toEqual(['B:group_added', 'boss:group_changed']);
  });

  it('refuses somebody from another team', async () => {
    const w = world();
    await expect(w.service.addMembers(as('A'), 't', ['outsider'])).rejects.toThrow('belong to the team');
    expect(w.state.task.workMode).toBeNull();
  });

  it('refuses to mix it with collaborators', async () => {
    const w = world({ collaborated: true, workMode: 'relay' }, [{ userId: 'A', isOwner: true }, { userId: 'C', status: 'invited', part: 'waiting' }]);
    await expect(w.service.addMembers(as('A'), 't', ['B'])).rejects.toThrow('Remove them first');
  });

  const project = () => world({ workMode: 'group', collaborated: true, startDate: D('2026-11-25') }, [
    { userId: 'A', isOwner: true, joinedOn: D('2026-11-25') }, { userId: 'B', joinedOn: D('2026-11-25') },
  ]);

  it('keeps the earlier days of someone taken off, and hands the owner’s place on', async () => {
    const w = project();
    await w.service.remove(as('boss', true), 't', 'A');
    expect([w.row('A').status, day(w.row('A').leftOn)]).toEqual(['left', '2026-12-01']);
    expect([w.state.task.assigneeId, w.row('B').isOwner]).toEqual(['B', true]);
  });

  it('forgets somebody added and taken off the same day', async () => {
    const w = project();
    await w.service.addMembers(as('A'), 't', ['C']);
    await w.service.remove(as('A'), 't', 'C');
    expect(w.state.rows.map((r) => r.userId).sort()).toEqual(['A', 'B']);
  });

  it('keeps both stays of someone added again later', async () => {
    const w = project();
    await w.service.remove(as('boss', true), 't', 'B');
    jest.setSystemTime(new Date('2026-12-03T08:00:00Z'));
    await w.service.addMembers(as('A'), 't', ['B']);
    expect([w.row('B').status, day(w.row('B').joinedOn), w.row('B').pastSpans]).toEqual(['accepted', '2026-12-03', [{ from: '2026-11-25', to: '2026-12-01' }]]);
  });

  it('keeps at least one person on it and does not let a member take another off', async () => {
    const w = project();
    await expect(w.service.remove(as('B'), 't', 'A')).rejects.toThrow('Only a manager');
    await w.service.remove(as('B'), 't', 'B');
    await expect(w.service.remove(as('A'), 't', 'A')).rejects.toThrow('Someone has to stay');
  });

  it('has no separate parts to finish', async () => {
    await expect(project().service.finishPart(as('A'), 't')).rejects.toThrow('no separate parts');
  });
});

describe('collaborators with their own days', () => {
  it('plans each part after the one before and moves the end of the task', async () => {
    const w = world();
    await w.service.add(as('A'), 't', ['B', 'C'], undefined, undefined, { B: 2, C: 1 });
    expect(w.state.task.workMode).toBe('relay');
    expect([day(w.row('A').plannedStart), day(w.row('A').plannedEnd), w.row('A').partEstimate]).toEqual(['2026-12-01', '2026-12-03', 3]);
    // Friday the 4th and Monday the 7th, then Tuesday the 8th
    expect([day(w.row('B').plannedStart), day(w.row('B').plannedEnd), w.row('B').partEstimate]).toEqual(['2026-12-04', '2026-12-07', 2]);
    expect([day(w.row('C').plannedStart), day(w.row('C').plannedEnd)]).toEqual(['2026-12-08', '2026-12-08']);
    expect([day(w.state.task.dueDate), w.state.task.estimateValue]).toEqual(['2026-12-08', 6]);
  });

  it('closes the gap when an invitation is declined', async () => {
    const w = world();
    await w.service.add(as('A'), 't', ['B', 'C'], undefined, undefined, { B: 2, C: 1 });
    await w.service.respond(as('B'), 't', false);
    expect([day(w.row('C').plannedStart), day(w.state.task.dueDate), w.state.task.estimateValue]).toEqual(['2026-12-04', '2026-12-04', 4]);
  });

  it('does not let the first person hand over before the next has accepted', async () => {
    const w = world();
    await w.service.add(as('A'), 't', ['B'], 'Build it', undefined, { B: 2 });
    await expect(w.service.finishPart(as('A'), 't')).rejects.toThrow('has not accepted yet');
  });

  it('hands over after the answer, and a late finish moves the next dates', async () => {
    const w = world();
    await w.service.add(as('A'), 't', ['B'], 'Build it', undefined, { B: 2 });
    await w.service.respond(as('B'), 't', true, 'Test it');
    jest.setSystemTime(new Date('2026-12-07T08:00:00Z')); // two working days after the 3rd
    const out = (await w.service.finishPart(as('A'), 't')) as { outcome: string };
    expect(out.outcome).toBe('handed_over');
    expect([w.row('A').part, w.row('B').part, w.state.task.assigneeId]).toEqual(['done', 'active', 'B']);
    expect([day(w.row('B').plannedStart), day(w.row('B').plannedEnd), day(w.state.task.dueDate)]).toEqual(['2026-12-08', '2026-12-09', '2026-12-09']);
    expect(w.state.notices.some((n) => n.to === 'B' && n.type === 'part_moved')).toBe(true);
  });

  it('puts the task on hold when the days of the next person were used up, and does not move their dates on its own', async () => {
    const w = world();
    await w.service.add(as('A'), 't', ['B'], 'Build it', undefined, { B: 2 });
    await w.service.respond(as('B'), 't', true, 'Test it');
    expect([day(w.row('B').plannedStart), day(w.row('B').plannedEnd)]).toEqual(['2026-12-04', '2026-12-07']);
    jest.setSystemTime(new Date('2026-12-09T08:00:00Z')); // B's days (4th to 7th) are already over
    const out = (await w.service.finishPart(as('A'), 't')) as { outcome: string };
    expect(out.outcome).toBe('handed_over');
    expect([w.row('B').part, w.state.task.assigneeId]).toEqual(['active', 'B']);
    expect([day(w.row('B').plannedStart), day(w.row('B').plannedEnd)]).toEqual(['2026-12-04', '2026-12-07']);
    expect(w.state.log).toContain('hold:B');
    expect(w.state.notices.some((n) => n.type === 'collab_turn' || n.type === 'part_moved')).toBe(false);
  });

  it('does not hold the task when the next person still has days', async () => {
    const w = world();
    await w.service.add(as('A'), 't', ['B'], 'Build it', undefined, { B: 2 });
    await w.service.respond(as('B'), 't', true, 'Test it');
    jest.setSystemTime(new Date('2026-12-04T08:00:00Z')); // one day late, B still has the 4th to the 7th
    await w.service.finishPart(as('A'), 't');
    expect(w.state.log.some((l) => l.startsWith('hold:'))).toBe(false);
  });

  it('lets the first person say what they did as they hand over', async () => {
    const w = world();
    await w.service.add(as('A'), 't', ['B'], undefined, undefined, { B: 2 });
    await w.service.respond(as('B'), 't', true, 'Test it');
    await expect(w.service.finishPart(as('A'), 't')).rejects.toThrow('Describe what you did');
    const out = (await w.service.finishPart(as('A'), 't', { part_description: 'Built the first version' })) as { outcome: string };
    expect(out.outcome).toBe('handed_over');
    expect(w.row('A').partDescription).toBe('Built the first version');
  });

  it('gives an approved request for more time to the part whose turn it is, and the parts after it follow', async () => {
    const w = world();
    await w.service.add(as('A'), 't', ['B'], 'Build it', undefined, { B: 2 });
    await w.service.respond(as('B'), 't', true, 'Test it');
    // A asked for two more working days on the task: its end moves from the 7th to the 9th
    await (w.tasks as unknown as { relayEndMoved: (id: string, oldEnd: Date, newEnd: Date) => Promise<void> }).relayEndMoved('t', D('2026-12-07'), D('2026-12-09'));
    expect([day(w.row('A').plannedEnd), day(w.row('B').plannedStart), day(w.row('B').plannedEnd), day(w.state.task.dueDate)]).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-09']);
  });

  it('keeps a task shared before parts had their own days as it was', async () => {
    const w = world({ collaborated: true }, [{ userId: 'A', isOwner: true }, { userId: 'B', part: 'waiting' }]);
    await w.service.add(as('A'), 't', ['C']);
    expect(w.state.task.workMode).toBeNull();
    expect(w.row('C').plannedEnd).toBeNull();
  });
});
