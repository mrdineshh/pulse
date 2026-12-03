import { CallsService } from './calls.service';

/**
 * The date rules for a call: a new call may be logged for today or at most 2 working days back, but a call made from a task keeps the task's own
 * dates, so the person filling in its details may use any past day (only the future is refused).
 */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function check(ymd: string, anyPastDay?: boolean) {
  const fake: any = { prisma: { organizationSettings: { findFirst: async () => ({ timezone: 'UTC' }) } } };
  try {
    await (CallsService.prototype as any).assertEmployeeDate.call(fake, ymd, anyPastDay);
    return 'ok';
  } catch (e) {
    return (e as Error).message;
  }
}

describe('the date of a call', () => {
  it('a new call cannot be older than 2 working days, and never in the future', async () => {
    expect(await check(day(0))).toBe('ok');
    expect(await check(day(-30))).toContain('working days back');
    expect(await check(day(2))).toContain('today or a past day');
  });

  it('a call made from a task may use any past day', async () => {
    expect(await check(day(-30), true)).toBe('ok');
    expect(await check(day(-400), true)).toBe('ok');
    expect(await check(day(0), true)).toBe('ok');
  });

  it('but still never a day that has not happened yet', async () => {
    expect(await check(day(3), true)).toContain('today or a past day');
  });
});

describe('who may edit a call directly', () => {
  const row = (extra: object) => ({ id: 'c1', ownerId: 'u1', departmentId: 'd1', callDate: new Date('2026-10-06T00:00:00Z'), detailsPending: false, convertedFromTaskId: null, changeRequests: [], ...extra }) as any;
  const view = (c: any, sub: string) => (CallsService.prototype as any).dto.call({ isAdmin: () => false, isManagerIn: () => false }, c, { sub });

  it('the owner of a call converted from a task can always edit it, with no request', () => {
    const v = view(row({ convertedFromTaskId: 't1' }), 'u1');
    expect(v.canEditDirectly).toBe(true);
    expect(v.canRequestChange).toBe(false);
  });
  it('a normal call stays locked for its owner (a request is needed) and cannot be edited by others', () => {
    expect(view(row({}), 'u1')).toMatchObject({ canEditDirectly: false, canRequestChange: true });
    expect(view(row({ convertedFromTaskId: 't1' }), 'other').canEditDirectly).toBe(false);
  });
});
