import { ForbiddenException } from '@nestjs/common';
import { VIEWER_PERMISSIONS } from '@taskapp/shared-types';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { viewerMay } from './view-only';

/** Every address the server has that is not a read, taken from the controllers themselves, so a new one cannot be forgotten. */
function changingRoutes(dir = join(__dirname, '..')): [string, string][] {
  const out: [string, string][] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { out.push(...changingRoutes(path)); continue; }
    if (!name.endsWith('.controller.ts')) continue;
    let base = '';
    for (const m of readFileSync(path, 'utf8').matchAll(/@(Controller|Post|Patch|Put|Delete)\(\s*(?:'([^']*)')?/g)) {
      if (m[1] === 'Controller') { base = m[2] ?? ''; continue; }
      const url = ['', 'api', 'v1', ...base.split('/'), ...(m[2] ?? '').split('/')].filter((x, i) => i === 0 || x).join('/');
      out.push([m[1].toUpperCase(), url.replace(/:[A-Za-z]+/g, 'abc-123')]);
    }
  }
  return out;
}

describe('a Viewer only looks', () => {
  const routes = changingRoutes();

  it('may read anything the permissions open', () => {
    for (const verb of ['GET', 'HEAD', 'OPTIONS']) expect(viewerMay(verb, '/api/v1/tasks?limit=5')).toBe(true);
  });

  it('may send only the listed things about themselves', () => {
    expect(routes.length).toBeGreaterThan(140);
    const allowed = routes.filter(([m, u]) => viewerMay(m, u) && !u.startsWith('/api/v1/auth') && !u.startsWith('/api/v1/mail-actions')).map(([m, u]) => `${m} ${u.replace('/api/v1', '')}`).sort();
    expect(allowed).toEqual([
      'PATCH /me',
      'PATCH /me/active-role',
      'PATCH /notifications/abc-123/clear',
      'PATCH /notifications/abc-123/read',
      'PATCH /notifications/clear-all',
      'PATCH /notifications/read-all',
      'POST /assistant/chat',
      'POST /audit/events',
      'POST /bug-reports',
      'POST /me/onboarded',
      'POST /notifications/devices',
      'POST /notifications/devices/unregister',
      'POST /notifications/web-push/subscribe',
      'POST /notifications/web-push/test',
      'POST /notifications/web-push/unsubscribe',
      'POST /reports/preview',
      'POST /reports/preview/export',
      'POST /system-health/client-errors',
      'POST /whats-new/seen',
      'PUT /me/notification-preferences',
    ]);
  });

  it('cannot create, change or delete work, people or settings', () => {
    for (const [m, u] of [['POST', '/tasks'], ['PATCH', '/tasks/abc'], ['DELETE', '/tasks/abc'], ['POST', '/tasks/abc/comments'], ['POST', '/calls'], ['POST', '/leave'], ['POST', '/recognition/kudos'], ['POST', '/reports'], ['PATCH', '/me/department'], ['PATCH', '/users/abc'], ['POST', '/users/abc/roles'], ['PATCH', '/scorecards/config'], ['POST', '/request-reminders']]) {
      expect(viewerMay(m, `/api/v1${u}`)).toBe(false);
    }
    // an address that only looks like an allowed one
    expect(viewerMay('POST', '/api/v1/tasks/abc/audit/events')).toBe(false);
    expect(viewerMay('PATCH', '/api/v1/users/me')).toBe(false);
  });

  it('is refused by the sign-in guard before anything else runs', async () => {
    const payload = { sub: 'v', email: 'v@example.com', permissions: [] };
    const guard = new JwtAuthGuard(
      { getAllAndOverride: () => false } as never,
      { verifyAsync: async () => ({ ...payload }) } as never,
      { get: () => 'secret' } as never,
      { isSuspendedNow: async () => false, isSessionRevoked: async () => false } as never,
      { getActingPermissions: async () => null, getEffectivePermissions: async () => ({ permissionKeys: [...VIEWER_PERMISSIONS], departmentIds: [], hasOrgWideRole: true, orgPermissionKeys: [...VIEWER_PERMISSIONS], departmentPermissions: {}, grants: {}, viewOnly: true }) } as never,
    );
    const ask = (method: string, originalUrl: string) => guard.canActivate({ getHandler: () => 1, getClass: () => 1, switchToHttp: () => ({ getRequest: () => ({ method, originalUrl, headers: { authorization: 'Bearer x' } }) }) } as never);
    await expect(ask('GET', '/api/v1/tasks')).resolves.toBe(true);
    await expect(ask('POST', '/api/v1/tasks')).rejects.toThrow(ForbiddenException);
    await expect(ask('PATCH', '/api/v1/notifications/read-all')).resolves.toBe(true);
  });

  it('holds viewing permissions only', () => {
    expect(VIEWER_PERMISSIONS.filter((k) => /(create|edit|delete|assign|comment|manage|moderate|review|give|send|approve|override|mark_)/.test(k))).toEqual([]);
  });
});
