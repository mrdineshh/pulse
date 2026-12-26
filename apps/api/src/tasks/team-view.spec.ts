import { TasksService } from './tasks.service';

const employee = { sub: 'me', email: 'me@x', permissions: ['task.view'], departmentIds: ['mine', 'other'], hasOrgWideRole: false } as never;

/** The filter the Timeline / Timesheet rows are read with. */
async function whereFor(params: { team?: boolean; department_id?: string }) {
  let where: unknown;
  const service = Object.create(TasksService.prototype) as TasksService;
  Object.assign(service, {
    prisma: {
      task: { findMany: async (q: { where: unknown }) => { where = q.where; return []; } },
      user: { findUnique: async () => ({ primaryDepartmentId: 'mine' }) },
    },
    workedMinutesMany: async () => new Map(),
    plannedHours: async () => new Map(),
    overdueFlags: async () => new Map(),
  });
  await service.listAllTimeLogs(employee, params);
  return JSON.stringify(where);
}

describe('timeline team view', () => {
  it('without it an employee reads only their own rows', async () => {
    expect(await whereFor({})).toContain('"assigneeId":"me"');
  });

  it('with it: their primary department and their own, never another department', async () => {
    const where = await whereFor({ team: true });
    expect(where).toContain('"departmentId":{"in":["mine"]}');
    expect(where).toContain('"assigneeId":{"in":["me"]}');
    expect(where).not.toContain('other');
    expect(where).not.toContain('"assigneeId":"me"');
  });

  // why the Timeline names no department for an employee
  it('a named department narrows the rows, hiding their own work elsewhere', async () => {
    expect(await whereFor({ team: true })).not.toContain('"departmentId":"mine"');
    expect(await whereFor({ team: true, department_id: 'mine' })).toContain('"departmentId":"mine"');
  });
});
