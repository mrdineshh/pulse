import { signMailAction } from '../common/mail-action-token';
import { MailActionsController } from './mail-actions.controller';

/** The "Ask for more time" button of the due today mail: the one free extension first, then a request to the manager; a manager adds days directly. */
function setup(choice: { may: boolean; manager: boolean; earliest: string; latest: string | null }, viewer = 0, account = { isActive: true, accessSuspendedAt: null as Date | null, accessSuspendedUntil: null as Date | null }) {
  const calls: { what: string; body: unknown }[] = [];
  const task = { id: 't1', title: 'Report', assigneeId: 'u1', workflowId: 'w', dueDate: new Date(), parentTaskId: null, status: { category: 'in_progress', label: 'In Progress' } };
  const prisma = { task: { findFirst: async () => task }, user: { findUnique: async () => account, findUniqueOrThrow: async () => ({ id: 'u1', email: 'a@example.com' }) }, userRole: { count: async () => viewer }, organizationSettings: { findFirst: async () => ({ timezone: 'Asia/Kolkata' }) } };
  const tasks = {
    endDateChoice: async () => choice,
    update: async (_u: unknown, _id: string, body: unknown) => { calls.push({ what: 'update', body }); },
    requestSubtaskChange: async (_u: unknown, _id: string, body: unknown) => { calls.push({ what: 'request', body }); },
  };
  const rbac = { getEffectivePermissions: async () => ({ permissionKeys: [], departmentIds: [], hasOrgWideRole: false, orgPermissionKeys: [], departmentPermissions: {}, grants: [] }) };
  const page = new MailActionsController(prisma as any, tasks as any, rbac as any, { get: () => 'https://pulse.example' } as any);
  return { page, calls, token: signMailAction({ taskId: 't1', userId: 'u1', action: 'extend' }) };
}
const later = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

describe('more time from the mail', () => {
  it('adds up to 3 working days at once when the free extension is still there', async () => {
    const s = setup({ may: true, manager: false, earliest: '2026-12-01', latest: '2026-12-03' });
    const html = await s.page.extendForm(s.token);
    expect(html).toContain('added at once');
    expect(html).toContain('name="days"');
    await s.page.extend({ t: s.token, days: '2', note: 'Waiting on the customer' });
    // Tuesday 1 Dec is the first working day after the end: two working days reach Wednesday 2 Dec
    expect(s.calls).toEqual([{ what: 'update', body: { due_date: '2026-12-02', date_reason: 'Waiting on the customer' } }]);
  });
  it('sends the manager a request for more than 3 days, even with the free extension unused', async () => {
    const s = setup({ may: true, manager: false, earliest: '2026-12-01', latest: '2026-12-03' });
    await s.page.extend({ t: s.token, days: '4', note: 'Much bigger than planned' });
    expect(s.calls).toEqual([{ what: 'request', body: { note: 'Needs 4 more working days. Much bigger than planned', due_date: '2026-12-04' } }]);
  });
  it('sends a request, with the new end date, once the free extension is gone', async () => {
    const s = setup({ may: false, manager: false, earliest: '2026-12-01', latest: null });
    expect(await s.page.extendForm(s.token)).toContain('Your manager gets this request');
    await s.page.extend({ t: s.token, days: '2', note: 'Waiting on the customer' });
    expect(s.calls).toEqual([{ what: 'request', body: { note: 'Needs 2 more working days. Waiting on the customer', due_date: '2026-12-02' } }]);
  });
  it('skips the weekend when counting the days asked for', async () => {
    const s = setup({ may: false, manager: false, earliest: '2026-12-04', latest: null });
    await s.page.extend({ t: s.token, days: '2', note: 'One more review needed' });
    expect((s.calls[0].body as { due_date: string }).due_date).toBe('2026-12-07');
  });
  it('refuses a number of days that makes no sense', async () => {
    const s = setup({ may: false, manager: false, earliest: '2026-12-01', latest: null });
    expect(await s.page.extend({ t: s.token, days: '0', note: 'nothing asked' })).toContain('between 1 and 30');
    expect(s.calls).toEqual([]);
  });
  it('does nothing for someone who has since become a Viewer', async () => {
    const s = setup({ may: true, manager: false, earliest: '2026-12-01', latest: '2026-12-03' }, 1);
    expect(await s.page.extend({ t: s.token, days: '2', note: 'Waiting on the customer' })).toContain('looking only');
    expect(s.calls).toEqual([]);
  });
  it('does nothing for someone who has been deactivated or suspended since the mail went out', async () => {
    const choice = { may: true, manager: false, earliest: '2026-12-01', latest: '2026-12-03' };
    for (const account of [{ isActive: false, accessSuspendedAt: null, accessSuspendedUntil: null }, { isActive: true, accessSuspendedAt: new Date(Date.now() - 60_000), accessSuspendedUntil: null }]) {
      const s = setup(choice, 0, account);
      expect(await s.page.extend({ t: s.token, days: '2', note: 'Waiting on the customer' })).toContain('switched off');
      expect(s.calls).toEqual([]);
    }
  });
  it('lets a manager add the days directly', async () => {
    const s = setup({ may: true, manager: true, earliest: '2026-12-01', latest: null });
    expect(await s.page.extendForm(s.token)).toContain('Add more days');
    await s.page.extend({ t: s.token, date: later, reason: 'Waiting on the customer' });
    expect(s.calls).toEqual([{ what: 'update', body: { due_date: later, date_reason: 'Waiting on the customer' } }]);
  });
});
