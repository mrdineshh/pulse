import { ForbiddenException } from '@nestjs/common';
import { TasksService } from './tasks.service';

type User = { sub: string; permissions: string[] };
type Assign = (user: User, id: string, assigneeId: string | null) => Promise<unknown>;
type DepFn = (user: User, taskId: string, other: string, type: 'blocks' | 'relates_to') => Promise<unknown>;

/** Runs the real assign() up to the permission rule, with a fake task. */
function assignWith(opts: { manager: boolean; assigneeId: string | null; createdById: string }) {
  const fake = {
    get: async () => ({ id: 't1', departmentId: 'd', assigneeId: opts.assigneeId, createdById: opts.createdById, timerStartedAt: null }),
    isManagerOrAbove: () => opts.manager,
    assertAssignable: async () => undefined,
  };
  const assign = (TasksService.prototype as unknown as { assign: Assign }).assign.bind(fake);
  // anything after the rule is not under test: stop there with a marker
  return (user: User, to: string | null) => assign(user, 't1', to);
}

describe('who can give a task to someone', () => {
  const employee = { sub: 'u1', permissions: [] };

  it('refuses an employee giving their own task (even one they created) to a colleague', async () => {
    const err = await assignWith({ manager: false, assigneeId: 'u1', createdById: 'u1' })(employee, 'u2').catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
  });

  it('refuses an employee taking a task off themselves', async () => {
    const err = await assignWith({ manager: false, assigneeId: 'u1', createdById: 'u1' })(employee, null).catch((e) => e);
    // refused: a task can never be left with nobody (and an employee may not take it off themselves either)
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).message)).toMatch(/owner|manager|admin/i);
  });

  it('refuses an employee taking a task that already belongs to someone else', async () => {
    const err = await assignWith({ manager: false, assigneeId: 'u2', createdById: 'u2' })(employee, 'u1').catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
  });

  it('lets an employee pick up an unassigned task for themselves (the rule does not block it)', async () => {
    const err = await assignWith({ manager: false, assigneeId: null, createdById: 'u1' })(employee, 'u1').catch((e) => e);
    expect(err).not.toBeInstanceOf(ForbiddenException);
  });

  it('lets a manager give the task to anyone (the rule does not block it)', async () => {
    const err = await assignWith({ manager: true, assigneeId: 'u1', createdById: 'u1' })({ sub: 'm1', permissions: [] }, 'u2').catch((e) => e);
    expect(err).not.toBeInstanceOf(ForbiddenException);
  });
});

describe('who can approve a task in review', () => {
  const review = (user: User, task: { createdById: string; assigneeId: string | null }, who: { manager: boolean; admin?: boolean; orgWide?: boolean; head?: boolean }) => {
    const fake = {
      isAdminUser: () => !!who.admin,
      isManagerOrAbove: () => who.manager,
      isHeadOfDepartment: async () => !!who.head,
    };
    const fn = (TasksService.prototype as unknown as { canReviewTask: (u: unknown, t: unknown) => Promise<boolean> }).canReviewTask;
    // a manager is someone who holds the review permission
    return fn.call(fake, { ...user, permissions: who.manager ? ['task.review'] : [], hasOrgWideRole: !!who.orgWide }, { departmentId: 'd', ...task });
  };
  const own = { createdById: 'x1', assigneeId: 'x1' };

  it('a Manager cannot approve their own task', async () => {
    expect(await review({ sub: 'x1', permissions: [] }, own, { manager: true })).toBe(false);
  });
  it('a Head of Department can approve their own task', async () => {
    expect(await review({ sub: 'x1', permissions: [] }, own, { manager: true, head: true })).toBe(true);
  });
  it('Management and Admin can approve their own task', async () => {
    expect(await review({ sub: 'x1', permissions: [] }, own, { manager: true, orgWide: true })).toBe(true);
    expect(await review({ sub: 'x1', permissions: [] }, own, { manager: true, admin: true, orgWide: true })).toBe(true);
  });
  it('a Manager cannot approve an unassigned task they created', async () => {
    expect(await review({ sub: 'x1', permissions: [] }, { createdById: 'x1', assigneeId: null }, { manager: true })).toBe(false);
  });
  it('a Manager can approve a colleague’s task', async () => {
    expect(await review({ sub: 'm1', permissions: [] }, { createdById: 'e1', assigneeId: 'e1' }, { manager: true })).toBe(true);
  });
  it('an employee cannot approve their own, but the person who gave out the task can', async () => {
    expect(await review({ sub: 'e1', permissions: [] }, { createdById: 'e1', assigneeId: 'e1' }, { manager: false })).toBe(false);
    expect(await review({ sub: 'c1', permissions: [] }, { createdById: 'c1', assigneeId: 'e1' }, { manager: false })).toBe(true);
  });
});
