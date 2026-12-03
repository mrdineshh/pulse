import { useSessionStore } from '../auth/session-store';
import { actingRoleNames } from '../auth/roles';

/**
 * A Viewer: sees everything outside the Admin console and changes nothing, so buttons that add, change or delete are not shown to them.
 * Cosmetic only: the server refuses every change from a Viewer, whatever the screen shows.
 */
export function useViewOnly(): boolean {
  return useSessionStore((s) => actingRoleNames(s.currentUser).has('Viewer'));
}
