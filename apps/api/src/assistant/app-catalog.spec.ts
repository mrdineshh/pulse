import { APP_CATALOG, checkPath, entryFor, redact, searchCatalog } from './app-catalog';
import { cleanQuery, gatewayAnswer } from './app-gateway';

describe('the assistant may only read what the catalog lists', () => {
  it('accepts listed paths, with ids in place of :id', () => {
    expect(checkPath('/departments').ok).toBe(true);
    expect(checkPath('/tasks/3f2b8f0e-1111-4222-8333-444455556666/comments').ok).toBe(true);
    expect(checkPath('/api/v1/users/abc').ok).toBe(true);
    expect(checkPath('/departments/').ok).toBe(true);
  });

  it('picks the fixed path over the :id path', () => {
    expect(entryFor('/tasks/stage-counts')?.path).toBe('/tasks/stage-counts');
    expect(entryFor('/tasks/archived')?.path).toBe('/tasks/archived');
    expect(entryFor('/tasks/abc123')?.path).toBe('/tasks/:id');
  });

  it.each([
    '/auth/refresh', '/auth/google', '/integration-settings/smtp', '/internal/jobs/tick', '/notifications/web-push/key', '/mail-actions/complete',
    '/tasks/abc/attachments/file/123', '/reports/abc/export', '/departments/../auth/me', '//evil.example.com', '/departments?x=1', '/users/ab cd', '/users/%2e%2e/auth',
    'departments', '', '/unknown', '/tasks/abc/delete', '/users/abc/access/extra',
  ])('refuses %s', (p) => expect(checkPath(p).ok).toBe(false));

  it('has no duplicate paths and describes every one', () => {
    const paths = APP_CATALOG.map((e) => e.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const e of APP_CATALOG) {
      expect(e.what.length).toBeGreaterThan(10);
      expect(e.path.startsWith('/')).toBe(true);
    }
  });
});

describe('finding the right page of data', () => {
  it.each([
    ['who holds the admin role', '/roles'],
    ['what permissions does a person have', '/users/:id/access'],
    ['sla targets', '/sla-policies'],
    ['archived tasks', '/tasks/archived'],
    ['company holidays', '/holiday-calendars/org'],
    ['how do the scoring rules work', '/scorecards/config'],
    ['bug reports', '/bug-reports'],
    ['who did what, activity history', '/audit/activity'],
    ['comments on a task', '/tasks/:id/comments'],
    ['custom fields', '/custom-fields'],
    ['workflow statuses', '/workflows/:id/statuses'],
    ['my notification settings', '/me/notification-preferences'],
    ['saved reports', '/reports'],
    ['requests waiting for approval', '/tasks/change-requests/pending'],
  ])('"%s" finds %s', (text, path) => expect(searchCatalog(text, 6).map((e) => e.path)).toContain(path));
});

describe('what comes back is cleaned', () => {
  it('removes secrets, files and avatars, and shortens long text', () => {
    const out = redact({ name: 'x', password: 'p', api_key: 'k', screenshot_base64: 'AAAA', avatar_url: 'data:image/png;base64,AAAA', note: 'y'.repeat(900), nested: { refresh_token: 't', ok: 1 } }) as Record<string, unknown>;
    expect(out.password).toBeUndefined();
    expect(out.api_key).toBeUndefined();
    expect(out.screenshot_base64).toBeUndefined();
    expect(out.avatar_url).toBeUndefined();
    expect((out.note as string).length).toBeLessThan(410);
    expect(out.nested).toEqual({ ok: 1 });
  });
  it('limits long lists and says so', () => {
    const budget = { left: 14_000, cut: false };
    const out = redact(Array.from({ length: 200 }, (_, i) => ({ i })), 0, budget) as unknown[];
    expect(out.length).toBeLessThanOrEqual(61);
    expect(budget.cut).toBe(true);
  });
});

describe('filters passed on are plain', () => {
  it('keeps simple values only', () => {
    const q = cleanQuery({ department_id: 'abc', limit: 20, overdue: true, 'bad key': 'x', nested: { a: 1 }, list: [1], long: 'z'.repeat(300) });
    expect(q.toString()).toBe('department_id=abc&limit=20&overdue=true');
  });
  it('a refusal from the app becomes a "no access" for the log, a missing page a "not found"', () => {
    expect(() => gatewayAnswer({ ok: false, status: 403, path: '/roles', error: 'You do not have permission' })).toThrow(/not available to you/);
    expect(gatewayAnswer({ ok: false, status: 404, path: '/tasks/x', error: 'Task not found' })).toMatchObject({ error: expect.stringContaining('Not found') });
    expect(gatewayAnswer({ ok: false, status: 400, path: '/audit/activity', error: 'from must be a date' })).toMatchObject({ error: expect.stringContaining('not valid') });
    expect(() => gatewayAnswer({ ok: false, status: 502, path: '/x', error: 'The app had a problem' })).toThrow();
    expect(gatewayAnswer({ ok: true, status: 200, path: '/departments', data: [{ name: 'A' }] })).toEqual({ path: '/departments', data: [{ name: 'A' }] });
  });
});
