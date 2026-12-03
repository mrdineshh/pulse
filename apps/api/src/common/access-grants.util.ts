import type { AccessFeature, GrantScope } from '@taskapp/shared-types';
import type { AccessTokenPayload } from '../auth/auth.service';

/**
 * What an access grant covers. One place decides it for every feature, so a new case ("Saniya sees the GCP Pre-sales timesheet",
 * "Ravi sees Arun's scorecard") needs a grant row and never new code. Opening a timesheet also lets the person open the tasks in it,
 * so the "tasks" scope is the sum of both grants.
 */
const IMPLIES: Partial<Record<AccessFeature, AccessFeature[]>> = { tasks: ['timesheet'] };

function merged(user: Pick<AccessTokenPayload, 'grants'>, feature: AccessFeature): GrantScope | null {
  const features = [feature, ...(IMPLIES[feature] ?? [])];
  const out: GrantScope = { org: false, departmentIds: [], personIds: [] };
  let any = false;
  for (const f of features) {
    const g = user.grants?.[f];
    if (!g) continue;
    any = true;
    out.org = out.org || g.org;
    out.departmentIds.push(...g.departmentIds);
    out.personIds.push(...g.personIds);
  }
  return any ? out : null;
}

export function grantScope(user: Pick<AccessTokenPayload, 'grants'>, feature: AccessFeature): GrantScope | null {
  return merged(user, feature);
}

/** Does a grant for this feature cover this person (or a department, when only that is known)? */
export function grantCovers(user: Pick<AccessTokenPayload, 'grants'>, feature: AccessFeature, target: { userId?: string | null; departmentId?: string | null }): boolean {
  const g = merged(user, feature);
  if (!g) return false;
  if (g.org) return true;
  if (target.userId && g.personIds.includes(target.userId)) return true;
  if (target.departmentId && g.departmentIds.includes(target.departmentId)) return true;
  return false;
}

/** Does this person hold any grant of the feature at all? (for showing a page) */
export function hasGrant(user: Pick<AccessTokenPayload, 'grants'>, feature: AccessFeature): boolean {
  return merged(user, feature) !== null;
}

/** Same as grantCovers, for a person: they are covered when the grant names them, or any department they belong to. */
export async function grantCoversPerson(
  prisma: { user: { findUnique: (a: any) => Promise<any> } },
  user: Pick<AccessTokenPayload, 'grants'>,
  feature: AccessFeature,
  targetUserId: string,
): Promise<boolean> {
  const g = merged(user, feature);
  if (!g) return false;
  if (g.org || g.personIds.includes(targetUserId)) return true;
  if (g.departmentIds.length === 0) return false;
  const t = await prisma.user.findUnique({ where: { id: targetUserId }, select: { primaryDepartmentId: true, departments: { select: { departmentId: true } } } });
  if (!t) return false;
  const depts = [t.primaryDepartmentId, ...(t.departments ?? []).map((d: { departmentId: string }) => d.departmentId)];
  return depts.some((d) => g.departmentIds.includes(d));
}
