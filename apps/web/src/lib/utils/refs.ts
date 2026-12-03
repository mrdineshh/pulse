import { slugify } from './taskPath';

interface UserLike {
  id: string;
  email?: string | null;
  full_name?: string | null;
}

/** A readable address part for a person: the first part of their email ("pardhesh.m@econz.net" becomes "pardhesh-m"). */
export function userSlug(u: UserLike): string {
  return slugify((u.email ?? '').split('@')[0]) || slugify(u.full_name) || u.id;
}

export const scorecardPath = (u: UserLike) => `/scorecard/${userSlug(u)}`;
export const userTimesheetPath = (u: UserLike) => `/tasks/timesheet/employees/${userSlug(u)}`;

/** A saved report is addressed by its name alone: "/reports/monthly-summary". */
export function reportSlug(r: { id: string; name?: string | null }): string {
  return slugify(r.name) || 'report';
}
export const reportPath = (r: { id: string; name?: string | null }, suffix = '') => `/reports/${reportSlug(r)}${suffix}`;
/** The hidden part of a report link: which exact report was clicked, kept in the browser history. */
export const reportState = (r: { id: string }) => ({ reportId: r.id });

/**
 * The id a report address points at: a full id is used as it is; the exact report is taken from the browser history when a link inside
 * Pulse was clicked; otherwise the report with that name is used (an older "<name>-<id characters>" link still works).
 */
export function reportIdFromRef<T extends { id: string; name?: string | null }>(ref: string | undefined, reports: readonly T[] | undefined, hintId?: string): string | undefined {
  if (!ref) return undefined;
  const text: string = ref;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) return text;
  if (hintId && reports?.some((r) => r.id === hintId)) return hintId;
  const byName = reports?.find((r) => reportSlug({ id: r.id, name: r.name }) === text);
  if (byName) return byName.id;
  const tail = text.slice(-8).toLowerCase();
  return reports?.find((r) => r.id.slice(0, 8).toLowerCase() === tail)?.id;
}
