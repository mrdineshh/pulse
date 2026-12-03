import { PERMISSION_INFO, permissionKeys, type PermissionKey } from './rbac';

/**
 * Access grants: "this person may use <feature>, for <these people / these departments / everyone>".
 * One generic mechanism instead of a new permission for every case. A grant is added on top of the person's roles, can have an end date,
 * and is checked in the same place for every feature (see apps/api/src/common/access-grants.util.ts).
 */
export const ACCESS_FEATURES = {
  timesheet: {
    label: 'Timesheet',
    description: 'Open the Timesheet page for the people in scope: hours, days worked, calls and score. Their tasks can be opened too.',
  },
  scorecard: {
    label: 'Scorecards',
    description: 'Open the full scorecard (marks, breakdown, rewards) of the people in scope.',
  },
  tasks: {
    label: 'Tasks (view only)',
    description: 'See and open the tasks of the people or departments in scope. Nothing can be changed.',
  },
  calls: {
    label: 'Customer calls',
    description: 'See the customer calls logged by the people or departments in scope.',
  },
  monitor: {
    label: 'Monitor (team view)',
    description: 'Use the Monitor page for the departments in scope: what needs attention, data to fix and team health.',
  },
} as const;

export type AccessFeature = keyof typeof ACCESS_FEATURES;
export const accessFeatureKeys = Object.keys(ACCESS_FEATURES) as AccessFeature[];

export type AccessScopeType = 'org' | 'department' | 'person';

/** What one feature covers for one person, after every grant is added up. */
export interface GrantScope {
  /** Everyone and every department. */
  org: boolean;
  departmentIds: string[];
  personIds: string[];
}

export type GrantMap = Partial<Record<AccessFeature, GrantScope>>;

export interface AccessGrantDto {
  id: string;
  feature: AccessFeature;
  scope_type: AccessScopeType;
  scope_id: string | null;
  scope_name: string;
  note: string | null;
  expires_at: string | null;
  created_at: string;
  created_by_name: string | null;
}

/** The abilities of a whole role, given to one person (for example a Manager gets what Management can do). Scoped to everyone or one department. */
export const GRANT_ROLE_BUNDLES = {
  Manager: { label: 'Everything a Manager can do', description: 'All the permissions of the Manager role: manage tasks, review work, decide requests, reports and the team view.' },
  Head: { label: 'Everything a Head of Department can do', description: 'All the permissions of the Head role: the same as a Manager, for the department chosen.' },
  Management: { label: 'Everything Management can do', description: 'All the permissions of the Management role: read-only across the organisation (tasks, reports, people, calendars).' },
  Employee: { label: 'Everything an Employee can do', description: 'All the permissions of the Employee role.' },
} as const;
export type GrantRoleName = keyof typeof GRANT_ROLE_BUNDLES;

export type ParsedGrantFeature =
  | { kind: 'page'; key: AccessFeature }
  | { kind: 'permission'; key: PermissionKey }
  | { kind: 'role'; name: GrantRoleName };

/** "timesheet", "perm:task.review" or "role:Manager" -> what it means (null when it is none of them). */
export function parseGrantFeature(feature: string): ParsedGrantFeature | null {
  if (feature in ACCESS_FEATURES) return { kind: 'page', key: feature as AccessFeature };
  if (feature.startsWith('perm:')) {
    const key = feature.slice(5);
    return (permissionKeys as readonly string[]).includes(key) ? { kind: 'permission', key: key as PermissionKey } : null;
  }
  if (feature.startsWith('role:')) {
    const name = feature.slice(5);
    return name in GRANT_ROLE_BUNDLES ? { kind: 'role', name: name as GrantRoleName } : null;
  }
  return null;
}

export function grantFeatureLabel(feature: string): string {
  const f = parseGrantFeature(feature);
  if (!f) return feature;
  if (f.kind === 'page') return ACCESS_FEATURES[f.key].label;
  if (f.kind === 'permission') return PERMISSION_INFO[f.key].label;
  return GRANT_ROLE_BUNDLES[f.name].label;
}

export function grantFeatureDescription(feature: string): string {
  const f = parseGrantFeature(feature);
  if (!f) return '';
  if (f.kind === 'page') return ACCESS_FEATURES[f.key].description;
  if (f.kind === 'permission') return PERMISSION_INFO[f.key].description;
  return GRANT_ROLE_BUNDLES[f.name].description;
}

/** Only the views can be limited to one person; abilities and role bundles apply to everyone or to one department. */
export function grantNeedsOrgOrDepartment(feature: string): boolean {
  const f = parseGrantFeature(feature);
  return !!f && f.kind !== 'page';
}
