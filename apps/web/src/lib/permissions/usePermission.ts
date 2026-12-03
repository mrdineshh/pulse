import { useSessionStore } from '../auth/session-store';

/**
 * Cosmetic-only permission check (docs/06-FRONTEND-WEB.md §5): hides UI a user can't
 * use so they aren't met with a 403 after clicking. Carries NO security weight — the
 * backend Guard on every endpoint is the only real enforcement point. Never use this
 * to "protect" anything; it only shapes what's shown.
 */
export function usePermission(permissionKey: string): boolean {
  return useSessionStore((s) => s.currentUser?.permissions?.includes(permissionKey) ?? false);
}

/** Cosmetic only: may the person do this in this particular department (manager there, but maybe only an employee in another)? */
export function useDepartmentPermission(permissionKey: string, departmentId: string | null | undefined): boolean {
  return useSessionStore((s) => {
    const u = s.currentUser;
    if (!u?.permissions?.includes(permissionKey)) return false;
    if (!departmentId || (!u.org_permissions && !u.department_permissions)) return true;
    return !!u.org_permissions?.includes(permissionKey) || !!u.department_permissions?.[departmentId]?.includes(permissionKey);
  });
}

export function useHasAnyPermission(substring: string): boolean {
  return useSessionStore((s) => s.currentUser?.permissions?.some((p) => p.includes(substring)) ?? false);
}
