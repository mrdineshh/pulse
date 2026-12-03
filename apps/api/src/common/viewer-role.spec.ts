import { AccessService } from './access.service';

/** Giving and removing the Viewer role: it stands on its own (owner, 1 Dec 2026). */
type Role = { id: string; roleId: string; userId: string; departmentOverride: string | null; role: { name: string } };

function world(roles: string[], openTasks = 0) {
  const state = {
    roles: roles.map((name, i): Role => ({ id: `ur${i}`, roleId: name, userId: 'u', departmentOverride: name === 'Admin' || name === 'Viewer' ? null : 'd1', role: { name } })),
    headCleared: false,
    manager: 'boss' as string | null,
    reportsCleared: false,
  };
  const matches = (r: Role, where: { userId?: string; roleId?: string; departmentOverride?: string | null; role?: { name: string | { in: string[] } } }) =>
    (where.roleId === undefined || r.roleId === where.roleId) && (where.departmentOverride === undefined || r.departmentOverride === where.departmentOverride)
    && (!where.role || (typeof where.role.name === 'string' ? r.role.name === where.role.name : where.role.name.in.includes(r.role.name)));
  const prisma = {
    role: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, name: where.id, departmentId: null }), findFirst: async ({ where }: { where: { name: string } }) => ({ id: where.name, name: where.name }) },
    userRole: {
      findMany: async () => state.roles,
      findFirst: async ({ where }: { where: never }) => state.roles.find((r) => matches(r, where)) ?? null,
      count: async ({ where }: { where: never }) => state.roles.filter((r) => matches(r, where)).length,
      create: async ({ data }: { data: { roleId: string; departmentOverride: string | null } }) => { const r: Role = { id: `n${state.roles.length}`, userId: 'u', role: { name: data.roleId }, ...data }; state.roles.push(r); return r; },
      deleteMany: async ({ where }: { where: never }) => { state.roles = state.roles.filter((r) => !matches(r, where)); return { count: 0 }; },
    },
    task: { count: async () => openTasks },
    department: { updateMany: async () => { state.headCleared = true; return { count: 0 }; }, findUnique: async () => ({ id: 'd1', isActive: true }) },
    user: {
      update: async ({ data }: { data: { managerId: null } }) => { state.manager = data.managerId; return {}; },
      updateMany: async () => { state.reportsCleared = true; return { count: 0 }; },
      findUnique: async () => ({ primaryDepartmentId: 'd1', departments: [] }),
    },
    userDepartment: { upsert: async () => ({}) },
  };
  return { svc: new AccessService(prisma as never), state, names: () => state.roles.map((r) => r.role.name).sort() };
}

describe('the Viewer role', () => {
  it('replaces every other role and cuts the ties of work', async () => {
    const w = world(['Employee', 'Manager']);
    await w.svc.addRole('u', 'Viewer', null);
    expect(w.names()).toEqual(['Viewer']);
    expect([w.state.headCleared, w.state.manager, w.state.reportsCleared]).toEqual([true, null, true]);
  });
  it('is refused while the person still has open tasks, and changes nothing', async () => {
    const w = world(['Employee'], 2);
    await expect(w.svc.addRole('u', 'Viewer', null)).rejects.toThrow('still has 2 open tasks');
    expect(w.names()).toEqual(['Employee']);
  });
  it('is refused to an Admin', async () => {
    const w = world(['Admin']);
    await expect(w.svc.addRole('u', 'Viewer', null)).rejects.toThrow('Remove Admin first');
  });
  it('takes no second role until it is removed', async () => {
    const w = world(['Viewer']);
    await expect(w.svc.addRole('u', 'Manager', 'd1')).rejects.toThrow('Remove Viewer first');
    await expect(w.svc.addRole('u', 'Employee', 'd1')).rejects.toThrow('Remove Viewer first');
    expect(w.names()).toEqual(['Viewer']);
  });
  it('gives way to Admin, which includes everything', async () => {
    const w = world(['Viewer']);
    await w.svc.addRole('u', 'Admin', null);
    expect(w.names()).toEqual(['Admin']);
  });
  it('leaves the person an Employee again when removed', async () => {
    const w = world(['Viewer']);
    await w.svc.removeRole('u', 'Viewer', undefined);
    expect(w.names()).toEqual(['Employee']);
  });
});
