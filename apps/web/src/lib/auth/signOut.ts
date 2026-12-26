import { useSessionStore } from './session-store';

/** Signs this device out and goes to the sign-in page. */
export async function signOut() {
  // Alerts for this person must not keep arriving on a phone they have signed out of.
  await import('../native/nativeApp').then((m) => m.unregisterFromPush()).catch(() => {});
  await import('../api-client/client').then((m) => m.apiClient.auth.logout()).catch(() => {});
  useSessionStore.getState().clear();
  window.location.href = '/login';
}
