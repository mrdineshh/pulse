/** Only people with one of these roles can be someone's reporting manager. */
export const MANAGER_ROLE_NAMES = ['Manager', 'Head'];

export function canBeManager(u: { roles?: { name: string }[] | null }): boolean {
  return (u.roles ?? []).some((r) => MANAGER_ROLE_NAMES.includes(r.name));
}
