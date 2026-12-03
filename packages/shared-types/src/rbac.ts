import { z } from 'zod';

/**
 * Illustrative permission-key summary per 03-RBAC-AUTH.md §2.1. The API's guarded
 * endpoints are the definitive source (04-API-SPEC.md); keep this list in sync with it.
 * New keys are added as new features ship — v1.1/v1.2 keys are marked below.
 */
export const permissionKeys = [
  'task.create',
  'task.view',
  'task.edit',
  'task.delete',
  'task.assign',
  'task.comment',
  'task.moderate',
  'department.view',
  'department.manage',
  'user.view',
  'user.manage',
  'role.manage',
  'custom_field.view',
  'custom_field.manage',
  'workflow.view',
  'workflow.manage',
  'priority.view',
  'priority.manage',
  'integration_settings.manage',
  // Not explicitly listed in docs/03-RBAC-AUTH.md §2.1 — added for the org settings screen
  // (docs/06-FRONTEND-WEB.md §3 /admin/settings) per docs/00-OVERVIEW.md §5's guidance that
  // gaps get a reasonable default rather than blocking the build.
  'organization.manage',
  // Not explicitly listed either — 05-FEATURES.md §2.2 describes Admins defining SLA
  // policies but 03-RBAC-AUTH.md §2.1's list doesn't enumerate an sla.* key. Same
  // reasonable-default-over-blocking treatment as organization.manage above.
  'sla.view',
  'sla.manage',
  // Same reasonable-default-over-blocking treatment as organization.manage/sla.* above —
  // docs/10-OPEN-DECISIONS.md §G2 introduced holiday calendars post-launch.
  'holiday_calendar.view',
  'holiday_calendar.manage',
  // Admin-only override for the 30-minute self-edit window on effort estimates and time log
  // entries (docs/10-OPEN-DECISIONS.md §H2/§H3) — deliberately not granted to Manager/Head even
  // though they hold task.moderate, since the user was explicit this is an Admin-level override.
  'task.override_locked_edits',
  // Admin-configurable On-Hold reason list (§H1), same pattern as holiday_calendar.* above.
  'on_hold_reason.view',
  'on_hold_reason.manage',
  'report.view',
  'report.create',
  'report.export',
  'report.manage',
  'approval.approve', // v1.1
  // Scorecards/leaderboard are viewable by everyone by design (docs/10-OPEN-DECISIONS.md
  // §J — explicit transparency requirement for healthy competition), so there is no
  // scorecard.view key gating reads. Only the weighting config is Admin-restricted.
  'scorecard.manage',
  // Features that were added later and used to be decided by role names inside the code. Now each is a permission an admin can give or take away.
  'monitor.view',
  'monitor.team',
  'audit.view',
  'task.review',
  'task.mark_overdue',
  'recognition.give',
  'announcement.send',
  'bug_report.manage',
] as const;
export type PermissionKey = (typeof permissionKeys)[number];

/** Raised whenever the set of permissions changes, so a sign-in that predates the change is refreshed instead of missing the new ones. */
export const PERMISSION_VERSION = 2;

export interface PermissionGroupInfo { key: string; label: string; hint: string }
/** How the permissions are grouped on the Roles and permissions page, in the order they are shown. */
export const PERMISSION_GROUPS: PermissionGroupInfo[] = [
  { key: 'tasks', label: 'Tasks', hint: 'Creating, seeing, changing and handing out work.' },
  { key: 'decisions', label: 'Approvals and decisions', hint: 'Judging other people\'s work and requests.' },
  { key: 'monitoring', label: 'History', hint: 'The activity history.' },
  { key: 'people', label: 'People and recognition', hint: 'Thanking teammates and messaging people.' },
  { key: 'org', label: 'Organisation and setup', hint: 'Departments, people, roles, holidays and the rules the app runs on.' },
  { key: 'reports', label: 'Reports', hint: 'Building, viewing and exporting reports.' },
  { key: 'scoring', label: 'Scoring', hint: 'How marks and scores are worked out.' },
  { key: 'support', label: 'Support', hint: 'Bug reports sent by people.' },
];

export interface PermissionInfo {
  label: string;
  description: string;
  group: string;
  /** The roles that get it when it is first created (an admin can change this afterwards). */
  roles: readonly string[];
}
const ALL_ROLES = ['Admin', 'Management', 'Head', 'Manager', 'Employee'] as const;
const MANAGERS = ['Admin', 'Head', 'Manager'] as const;
const ADMIN = ['Admin'] as const;

export const PERMISSION_INFO: Record<PermissionKey, PermissionInfo> = {
  'task.create': { label: 'Create tasks', description: 'Add new tasks and subtasks.', group: 'tasks', roles: ALL_ROLES },
  'task.view': { label: 'See tasks', description: 'See tasks, the scorecard, calls and timesheet.', group: 'tasks', roles: ALL_ROLES },
  'task.edit': { label: 'Edit tasks', description: 'Change a task\'s title, dates, priority and details.', group: 'tasks', roles: ALL_ROLES },
  'task.delete': { label: 'Archive tasks and act as a manager', description: 'Archive or delete tasks, and count as a manager.', group: 'tasks', roles: MANAGERS },
  'task.assign': { label: 'Assign tasks', description: 'Give tasks to other people.', group: 'tasks', roles: ALL_ROLES },
  'task.comment': { label: 'Comment on tasks', description: 'Write comments and mention people.', group: 'tasks', roles: ALL_ROLES },
  'task.moderate': { label: 'Moderate tasks', description: 'Manage other people\'s work: change any task in the team.', group: 'tasks', roles: MANAGERS },
  'task.override_locked_edits': { label: 'Change locked estimates and time', description: 'Edit estimates and time entries after the self-edit window has closed.', group: 'tasks', roles: ADMIN },
  'task.review': { label: 'Approve work and decide requests', description: 'Review work, give marks and answer requests.', group: 'decisions', roles: MANAGERS },
  'task.mark_overdue': { label: 'Mark a past entry overdue', description: 'Reject past-dated work, so it counts as overdue.', group: 'decisions', roles: MANAGERS },
  'approval.approve': { label: 'Approve workflow steps', description: 'Approve the approval steps a task has to pass.', group: 'decisions', roles: ADMIN },
  'monitor.view': { label: 'See own attention items', description: 'Own late and waiting work.', group: 'monitoring', roles: ALL_ROLES },
  'monitor.team': { label: 'See team attention items', description: 'Late and waiting work across the team.', group: 'monitoring', roles: ['Admin', 'Management', 'Head', 'Manager'] },
  'audit.view': { label: 'Read the activity history', description: 'Open Access history. It cannot be changed.', group: 'monitoring', roles: ADMIN },
  'recognition.give': { label: 'Thank teammates', description: 'Send thanks to colleagues, shown on their scorecard.', group: 'people', roles: ALL_ROLES },
  'announcement.send': { label: 'Send messages to people', description: 'Send a message to everyone, to departments or to chosen people.', group: 'people', roles: ADMIN },
  'department.view': { label: 'See departments', description: 'See the list of departments and who is in them.', group: 'org', roles: ALL_ROLES },
  'department.manage': { label: 'Manage departments', description: 'Create, rename and organise departments and their heads.', group: 'org', roles: ADMIN },
  'user.view': { label: 'See people', description: 'See the list of people and their details.', group: 'org', roles: ALL_ROLES },
  'user.manage': { label: 'Manage people', description: 'Add people, change their department, manager and details, and deactivate them.', group: 'org', roles: ADMIN },
  'role.manage': { label: 'Manage roles and access', description: 'Create roles, change what each role may do and give people roles.', group: 'org', roles: ADMIN },
  'organization.manage': { label: 'Manage organisation settings', description: 'Change the organisation\'s name, time zone and general settings.', group: 'org', roles: ADMIN },
  'holiday_calendar.view': { label: 'See holiday calendars', description: 'See public holidays and working days.', group: 'org', roles: ALL_ROLES },
  'holiday_calendar.manage': { label: 'Manage holiday calendars', description: 'Add and change holidays for each country and state.', group: 'org', roles: ADMIN },
  'on_hold_reason.view': { label: 'See on-hold reasons', description: 'See the reasons a task can be put on hold for.', group: 'org', roles: ALL_ROLES },
  'on_hold_reason.manage': { label: 'Manage on-hold reasons', description: 'Add and change the reasons a task can be put on hold for.', group: 'org', roles: ADMIN },
  'priority.view': { label: 'See priorities', description: 'See the task priorities.', group: 'org', roles: ALL_ROLES },
  'priority.manage': { label: 'Manage priorities', description: 'Add and change the task priorities.', group: 'org', roles: ADMIN },
  'custom_field.view': { label: 'See custom fields', description: 'See the extra fields tasks can have.', group: 'org', roles: ALL_ROLES },
  'custom_field.manage': { label: 'Manage custom fields', description: 'Add and change the extra fields tasks can have.', group: 'org', roles: ADMIN },
  'workflow.view': { label: 'See workflows', description: 'See the stages a task moves through.', group: 'org', roles: ALL_ROLES },
  'workflow.manage': { label: 'Manage workflows', description: 'Change the stages a task moves through and the moves allowed between them.', group: 'org', roles: ADMIN },
  'sla.view': { label: 'See time-to-solve rules', description: 'See the time limits set for tasks.', group: 'org', roles: ['Admin', 'Management', 'Head', 'Manager'] },
  'sla.manage': { label: 'Manage time-to-solve rules', description: 'Set the time limits for tasks and their reminders.', group: 'org', roles: ADMIN },
  'integration_settings.manage': { label: 'Manage connections', description: 'Set up email sending and other connections.', group: 'org', roles: ADMIN },
  'report.view': { label: 'See reports', description: 'Open saved reports.', group: 'reports', roles: ['Admin', 'Management', 'Head', 'Manager'] },
  'report.create': { label: 'Build reports', description: 'Create and edit reports.', group: 'reports', roles: ['Admin', 'Management', 'Head', 'Manager'] },
  'report.export': { label: 'Export reports', description: 'Download reports as files or email them on a schedule.', group: 'reports', roles: ['Admin', 'Management', 'Head', 'Manager'] },
  'report.manage': { label: 'Manage every report', description: 'Change or delete reports built by other people.', group: 'reports', roles: ADMIN },
  'scorecard.manage': { label: 'Change how scores work', description: 'Change the scoring rules, reward levels and how the full score is set.', group: 'scoring', roles: ADMIN },
  'bug_report.manage': { label: 'Handle bug reports', description: 'Read, resolve and reopen the bug reports people send.', group: 'support', roles: ADMIN },
};


export interface Permission {
  id: string;
  key: PermissionKey | string;
  description: string;
}

/**
 * System roles seeded at launch per 03-RBAC-AUTH.md §2.2. Only 'Admin' is protected from
 * deletion. 'Head' and 'Management' added per docs/10-OPEN-DECISIONS.md §G1/§G3 — 'Head' is a
 * department-scoped role like 'Manager' (assigned via UserRole.departmentOverride to whichever
 * department their Department.headUserId points at), with a permission bundle equal to
 * Manager's; what actually differs is the *scope* of what they query (whole department vs. only
 * direct reports), computed in application logic, not by a distinct permission key. 'Management'
 * is a genuinely org-wide role (no departmentOverride) reusing the RBAC system's existing
 * hasOrgWideRole mechanism for cross-department visibility — granted every viewing permission
 * but none of the *.manage keys, which stay Admin-only.
 */
export const SYSTEM_ROLE_NAMES = ['Admin', 'Management', 'Viewer', 'Head', 'Manager', 'Employee'] as const;

/**
 * Viewer (1 Dec 2026): sees everything outside the Admin console and changes nothing. It stands on its own: someone who is a Viewer holds
 * no other role, is not scored, cannot be given work, has no manager and takes no part in approvals. The server refuses every change they
 * try, apart from the few things that are only about themselves (see common/view-only.ts), so this does not depend on any button being hidden.
 */
export const VIEWER_ROLE = 'Viewer';

/** The permissions of a Viewer. Fixed: they cannot be added to on the Roles page, nor by an extra permission given to the person. */
export const VIEWER_PERMISSIONS: readonly PermissionKey[] = [
  'task.view',
  'department.view',
  'user.view',
  'custom_field.view',
  'workflow.view',
  'priority.view',
  'sla.view',
  'holiday_calendar.view',
  'on_hold_reason.view',
  'report.view',
  'report.export',
  'monitor.view',
  'monitor.team',
];

export const createRoleSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  department_id: z.string().uuid().nullable().default(null),
  permission_keys: z.array(z.string()).default([]),
});
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = createRoleSchema.partial();
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

export const assignRoleSchema = z.object({
  role_id: z.string().uuid(),
  department_id: z.string().uuid().nullable().optional(),
});
export type AssignRoleInput = z.infer<typeof assignRoleSchema>;

/**
 * System roles that are genuinely org-wide (no department scoping), regardless of how an
 * individual assignment was recorded. Everyone else (Head, Manager, Employee, custom roles) is
 * scoped to the department on their UserRole.departmentOverride.
 */
export const ORG_WIDE_ROLE_NAMES = ['Admin', 'Management', 'Viewer'] as const;

/**
 * The roles people see. "Head" is stored under that key (it is referenced by name in access
 * rules) but is always displayed as "Head of Department".
 */
export const ROLE_DISPLAY_NAMES: Record<string, string> = {
  Admin: 'Admin',
  Management: 'Management',
  Viewer: 'Viewer',
  Head: 'Head of Department',
  Manager: 'Manager',
  Employee: 'Employee',
};

export function roleLabel(name: string | null | undefined): string {
  if (!name) return '';
  return ROLE_DISPLAY_NAMES[name] ?? name;
}
