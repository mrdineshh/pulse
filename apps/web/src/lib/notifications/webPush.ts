import { apiClient } from '../api-client/client';

/**
 * Real browser push: the server can reach this browser even when Pulse is in a background tab, minimised or closed.
 * It needs the notification permission (asked from a button, never silently) and the Pulse service worker.
 */
export function webPushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function keyToBytes(base64: string): Uint8Array {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** Registers this browser with the server. Safe to call on every sign-in: it just refreshes the registration. */
export async function subscribeWebPush(): Promise<boolean> {
  if (!webPushSupported() || Notification.permission !== 'granted') return false;
  try {
    let reg = await navigator.serviceWorker.getRegistration('/');
    if (!reg) reg = await navigator.serviceWorker.register('/pulse-sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    const { public_key } = await apiClient.notifications.webPushKey();
    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      // A subscription made with a different key can never receive our messages: start again.
      const current = sub.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
      const wanted = keyToBytes(public_key);
      if (current && (current.length !== wanted.length || current.some((b, i) => b !== wanted[i]))) {
        await sub.unsubscribe();
        sub = null;
      }
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(public_key) as unknown as BufferSource });
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return false;
    await apiClient.notifications.webPushSubscribe({ endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth });
    return true;
  } catch (err) {
    console.warn('[web-push] could not subscribe:', err);
    return false;
  }
}

/** Stops alerts to this browser (signing out on a shared computer). */
export async function unsubscribeWebPush(): Promise<void> {
  if (!webPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await apiClient.notifications.webPushUnsubscribe(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe();
  } catch {
    /* non-fatal */
  }
}

/** True when this browser is registered for server alerts: then the server's alert is the only one shown (the page must not add a second). */
export async function hasWebPushSubscription(): Promise<boolean> {
  if (!webPushSupported() || Notification.permission !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    return !!(reg && (await reg.pushManager.getSubscription()));
  } catch {
    return false;
  }
}
