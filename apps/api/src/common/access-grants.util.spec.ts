import type { GrantMap } from '@taskapp/shared-types';
import { grantCovers, grantCoversPerson, grantScope, hasGrant } from './access-grants.util';
import { departmentScopeWhere } from './scope.util';
import type { AccessTokenPayload } from '../auth/auth.service';

const user = (grants?: GrantMap, over: Partial<AccessTokenPayload> = {}): AccessTokenPayload => ({
  sub: 'saniya',
  email: 's@x.net',
  permissions: ['task.view'],
  departmentIds: ['dept-own'],
  hasOrgWideRole: false,
  grants,
  ...over,
});

describe('access grants', () => {
  it('covers nothing without a grant', () => {
    expect(grantCovers(user(), 'timesheet', { userId: 'a', departmentId: 'dept-presales' })).toBe(false);
    expect(hasGrant(user(), 'timesheet')).toBe(false);
  });

  it('a department grant covers people in that department only', () => {
    const u = user({ timesheet: { org: false, departmentIds: ['dept-presales'], personIds: [] } });
    expect(grantCovers(u, 'timesheet', { departmentId: 'dept-presales' })).toBe(true);
    expect(grantCovers(u, 'timesheet', { departmentId: 'dept-sales' })).toBe(false);
    expect(grantCovers(u, 'scorecard', { departmentId: 'dept-presales' })).toBe(false);
  });

  it('a person grant covers that person wherever they work', () => {
    const u = user({ scorecard: { org: false, departmentIds: [], personIds: ['arun'] } });
    expect(grantCovers(u, 'scorecard', { userId: 'arun', departmentId: 'dept-x' })).toBe(true);
    expect(grantCovers(u, 'scorecard', { userId: 'ravi' })).toBe(false);
  });

  it('an organisation-wide grant covers everyone', () => {
    const u = user({ calls: { org: true, departmentIds: [], personIds: [] } });
    expect(grantCovers(u, 'calls', { userId: 'anyone', departmentId: 'anywhere' })).toBe(true);
  });

  it('opening the timesheet also lets the person open the tasks in it', () => {
    const u = user({ timesheet: { org: false, departmentIds: ['dept-presales'], personIds: ['arun'] } });
    expect(grantCovers(u, 'tasks', { departmentId: 'dept-presales' })).toBe(true);
    expect(grantCovers(u, 'tasks', { userId: 'arun' })).toBe(true);
    expect(grantScope(u, 'tasks')?.departmentIds).toEqual(['dept-presales']);
    expect(grantCovers(u, 'tasks', { departmentId: 'dept-sales' })).toBe(false);
  });

  it('a person is covered through any department they belong to', async () => {
    const u = user({ timesheet: { org: false, departmentIds: ['dept-presales'], personIds: [] } });
    const prisma = { user: { findUnique: async () => ({ primaryDepartmentId: 'dept-sales', departments: [{ departmentId: 'dept-presales' }] }) } };
    expect(await grantCoversPerson(prisma, u, 'timesheet', 'someone')).toBe(true);
    const other = { user: { findUnique: async () => ({ primaryDepartmentId: 'dept-sales', departments: [] }) } };
    expect(await grantCoversPerson(other, u, 'timesheet', 'someone')).toBe(false);
  });

  it('task lists add the granted departments and people, and nothing else', () => {
    const u = user({ tasks: { org: false, departmentIds: ['dept-presales'], personIds: ['arun'] } });
    const where = departmentScopeWhere(u) as { OR: { departmentId?: { in: string[] }; assigneeId?: { in: string[] } }[] };
    expect(where.OR[0].departmentId?.in).toEqual(['dept-own', 'dept-presales']);
    expect(where.OR[1].assigneeId?.in).toEqual(['saniya', 'arun']);
  });

  it('an organisation-wide task grant removes the department limit', () => {
    expect(departmentScopeWhere(user({ tasks: { org: true, departmentIds: [], personIds: [] } }))).toEqual({});
  });

  it('without a grant the task scope is unchanged', () => {
    const where = departmentScopeWhere(user()) as { OR: { departmentId?: { in: string[] }; assigneeId?: { in: string[] } }[] };
    expect(where.OR[0].departmentId?.in).toEqual(['dept-own']);
    expect(where.OR[1].assigneeId?.in).toEqual(['saniya']);
  });
});
