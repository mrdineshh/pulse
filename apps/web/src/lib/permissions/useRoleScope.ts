import { usePermission } from './usePermission';
import { useSessionStore } from '../auth/session-store';
import { actingRoleNames } from '../auth/roles';

/**
 * Single source of truth for role-based UI scoping across all pages.
 *
 * Backend security is enforced by departmentScopeWhere (scope.util.ts) on every query —
 * this hook only shapes *what the UI shows*; it carries no security weight of its own.
 *
 * Role tier summary (docs/03-RBAC-AUTH.md §2.1):
 *   Admin      → org-wide, all permissions
 *   Management → org-wide READ ONLY (task.view but no create/edit/delete)
 *   Head       → full task management in their dept(s), same perms as Manager
 *   Manager    → full task management in their dept(s)
 *   Employee   → limited task ops in their own dept only
 */
export function useRoleScope() {
  const currentUser   = useSessionStore((s) => s.currentUser);
  const canDelete     = usePermission('task.delete');
  const canManageOrg  = usePermission('user.manage');

  // The role being acted as ("Viewing as"), not everything the person holds.
  const roleNames = actingRoleNames(currentUser);

  const isAdmin      = roleNames.has('Admin');
  const isManagement = roleNames.has('Management');
  const isViewer     = roleNames.has('Viewer');
  const isHead       = roleNames.has('Head');
  const isManager    = roleNames.has('Manager');
  const isEmployee   = roleNames.has('Employee') && !isAdmin && !isManagement && !isViewer && !isHead && !isManager;

  /**
   * Can this user browse tasks/timesheets across ALL departments?
   * True only for Admin and Management (org-wide read).
   */
  const hasOrgWideAccess = isAdmin || isManagement || isViewer;

  /**
   * Can this user MANAGE (create/edit/delete/assign) tasks?
   * True for Admin, Head, Manager.
   * Management is intentionally EXCLUDED — they have read-only org-wide access.
   * Employees also have task.create/edit but only for their own dept.
   */
  const isManagerOrAdmin = canDelete || canManageOrg || isAdmin || isHead || isManager;

  /**
   * Whether the user can edit tasks they're not assigned to.
   * Employees can only edit tasks assigned to themselves.
   */
  const canManageOthersTasks = canDelete || isAdmin || isHead || isManager;

  /**
   * Can they OPEN tasks they aren't assigned to? Managers and above can edit them; Management
   * (org-wide, read-only) can open them to look but not change anything.
   */
  const canViewAllTasks = isManagerOrAdmin || isManagement || isViewer;

  /**
   * Can they see the full member roster across departments?
   * Managers see their dept members; Admin/Management see everyone.
   */
  const canViewAllMembers = hasOrgWideAccess;

  /**
   * Should the department filter dropdown be shown and editable?
   *   - Admin / Management: full dropdown, all depts
   *   - Manager / Head:     dropdown restricted to their own dept(s) only
   *   - Employee:           hidden entirely (always their own dept)
   */
  // Someone who works in several departments can switch between their own (the lists are limited to them).
  const canSwitchDepartment = hasOrgWideAccess || ownDeptCount() > 1;
  const showDepartmentFilter = !isEmployee;

  /**
   * The department IDs this user is scoped to.
   * Empty when hasOrgWideAccess (no restriction).
   */
  function ownDeptCount() {
    const ids = new Set<string>([currentUser?.primary_department_id, ...(((currentUser as any)?.department_ids as string[] | undefined) ?? [])].filter(Boolean) as string[]);
    return ids.size;
  }
  const ownDeptIds: string[] = [];
  const primary = currentUser?.primary_department_id;
  if (primary) ownDeptIds.push(primary);
  // Also include any secondary depts stored on the user object
  const extra = (currentUser as any)?.department_ids as string[] | undefined;
  if (Array.isArray(extra)) {
    for (const id of extra) {
      if (!ownDeptIds.includes(id)) ownDeptIds.push(id);
    }
  }

  /**
   * Returns the effective department_id to pass to server queries.
   * - For employees / managers: locked to their primary dept so the backend
   *   query always scopes correctly and the UI dept dropdown is pre-filled.
   * - For Admin / Management: returns whatever the user picked in the filter
   *   (or undefined for "show all").
   */
  function effectiveDeptId(selectedId: string | undefined): string | undefined {
    if (hasOrgWideAccess) return selectedId || undefined;
    // Several departments: honour their pick, or show all of their own when nothing is picked.
    if (ownDeptIds.length > 1) return selectedId && ownDeptIds.includes(selectedId) ? selectedId : undefined;
    // One department: always that one (the backend enforces it too)
    return primary || selectedId || undefined;
  }

  return {
    currentUser,
    isAdmin,
    isManagement,
    isViewer,
    isHead,
    isManager,
    isEmployee,
    hasOrgWideAccess,
    isManagerOrAdmin,
    canManageOthersTasks,
    canViewAllTasks,
    canViewAllMembers,
    canSwitchDepartment,
    showDepartmentFilter,
    ownDeptIds,
    effectiveDeptId,
  };
}

/** What an admin's access grant gives this person for one feature (a team, some people, or everyone). Cosmetic only: the server decides. */
export function useAccessGrant(feature: 'timesheet' | 'scorecard' | 'tasks' | 'calls' | 'monitor') {
  const g = useSessionStore((s) => s.currentUser?.access_grants?.[feature]);
  return { has: !!g, org: !!g?.org, departmentIds: g?.department_ids ?? [], personIds: g?.person_ids ?? [] };
}
