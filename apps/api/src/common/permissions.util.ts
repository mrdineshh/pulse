import type { AccessTokenPayload } from '../auth/auth.service';

/**
 * Does this person hold `key` — and, when a department is given, hold it *in that department*?
 * Someone who is a Manager in Development but only an Employee in Sales can manage Development
 * tasks, not Sales ones. Tokens issued before per-department permissions existed fall back to the
 * flat list.
 */
export function can(user: AccessTokenPayload, key: string, departmentId?: string | null): boolean {
  if (!user.permissions.includes(key)) return false;
  if (!departmentId) return true;
  if (!user.departmentPermissions && !user.orgPermissions) return true;
  if (user.orgPermissions?.includes(key)) return true;
  return !!user.departmentPermissions?.[departmentId]?.includes(key);
}

/**
 * Management: sees the whole company and changes nothing. An organisation-wide role that has reports but none of a manager's rights.
 * Use it only to let somebody READ; every change still asks for the manager's right.
 */
export function seesEveryone(user: AccessTokenPayload): boolean {
  return user.hasOrgWideRole && !user.permissions.includes('task.delete') && user.permissions.includes('report.view');
}
