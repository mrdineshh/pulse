import { ForbiddenException } from '@nestjs/common';
import type { AccessTokenPayload } from '../auth/auth.service';
import { grantScope } from './access-grants.util';

/**
 * Department-scoping enforcement per docs/03-RBAC-AUTH.md §2.1/§2.5: a
 * department-scoped role only ever sees/acts on data within its department(s).
 * Org-wide roles (hasOrgWideRole) bypass this. Applied at the query/service
 * layer, never left to the client.
 */
export function assertDepartmentScope(
  user: AccessTokenPayload,
  resourceDepartmentId: string,
  allowedUserId?: string | null,
): void {
  if (user.hasOrgWideRole) return;
  if (allowedUserId && allowedUserId === user.sub) return;
  if (!user.departmentIds.includes(resourceDepartmentId)) {
    throw new ForbiddenException('Outside your department scope');
  }
}

/**
 * Returns a Prisma `where` fragment scoping department_id to the user's departments, or allows tasks assigned to the user.
 * Access grants (tasks / timesheet) add the departments and people they cover; this is for reading only.
 */
export function departmentScopeWhere(user: AccessTokenPayload) {
  if (user.hasOrgWideRole) return {};
  const g = grantScope(user, 'tasks');
  if (g?.org) return {};
  return {
    OR: [
      { departmentId: { in: [...user.departmentIds, ...(g?.departmentIds ?? [])] } },
      { assigneeId: { in: [user.sub, ...(g?.personIds ?? [])] } },
      // people invited to share the task (or already sharing it) can always see it
      { collaborators: { some: { userId: user.sub, status: { in: ['invited', 'accepted'] as ('invited' | 'accepted')[] } } } },
    ],
  };
}
