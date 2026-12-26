import { assertMayOpen } from './task-open.util';

const task = { id: 't', departmentId: 'd', assigneeId: 'colleague' };
const employee = { sub: 'me', permissions: ['task.view'], departmentIds: ['d'], hasOrgWideRole: false };
const db = (found: boolean) => ({ task: { findFirst: jest.fn(async () => (found ? { id: 't' } : null)) } }) as never;
const open = (found: boolean, user: object, t = task) => assertMayOpen(db(found), user as never, t);

describe('who may open a task', () => {
  it("refuses an employee a colleague's task", async () => {
    await expect(open(false, employee)).rejects.toThrow('only your own tasks');
  });
  it('allows their own and one the database says they are part of', async () => {
    await expect(open(false, employee, { ...task, assigneeId: 'me' })).resolves.toBeUndefined();
    await expect(open(true, employee)).resolves.toBeUndefined();
  });
  it('asks the database about an unowned task, and never opens a group umbrella just for being unowned', async () => {
    const prisma = { task: { findFirst: jest.fn(async (_: { where: unknown }) => null) } };
    await expect(assertMayOpen(prisma as never, employee as never, { ...task, assigneeId: null })).rejects.toThrow('only your own tasks');
    const where = JSON.stringify(prisma.task.findFirst.mock.calls[0][0].where);
    expect(where).toContain('{"assigneeId":null,"isGroup":false}');
    expect(where).toContain('{"department":{"headUserId":"me"}}');
    expect(where).toContain('{"assignee":{"managerId":"me"}}');
  });
  it('leaves managers and organisation-wide roles as they were', async () => {
    await expect(open(false, { ...employee, permissions: ['task.delete'] })).resolves.toBeUndefined();
    await expect(open(false, { ...employee, hasOrgWideRole: true })).resolves.toBeUndefined();
  });
});
