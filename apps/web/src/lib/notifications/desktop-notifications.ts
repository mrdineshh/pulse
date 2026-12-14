/**
 * Universal Desktop Browser Notification Manager
 * Handles permission requests, localStorage preferences (enabled by default),
 * and triggering native desktop alerts via ServiceWorker or window.Notification.
 */

import { isNativeApp } from '../native/platform';

const STORAGE_KEY = 'taskapp.desktopNotificationsEnabled';

export function isDesktopNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && !isNativeApp();
}

export function isDesktopNotificationEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  // Default is true unless explicitly set to 'false' by user in Settings
  return localStorage.getItem(STORAGE_KEY) !== 'false';
}

export function setDesktopNotificationEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
}

const ALERTED_KEY = 'pulse.notifications.alerted';

/** True for the first open Pulse tab that meets this notification, so several tabs never alert for the same one. */
export function claimAlert(id: string): boolean {
  try {
    const done: string[] = JSON.parse(localStorage.getItem(ALERTED_KEY) ?? '[]');
    if (done.includes(id)) return false;
    localStorage.setItem(ALERTED_KEY, JSON.stringify([...done, id].slice(-50)));
  } catch { /* private window: alert anyway */ }
  return true;
}

/** Removes the server-push registration older versions made in this browser, so nothing can arrive while Pulse is closed. */
export async function dropOldPush(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration('/');
    await (await reg?.pushManager?.getSubscription())?.unsubscribe();
  } catch { /* nothing to remove */ }
}

export async function requestDesktopNotificationPermission(): Promise<NotificationPermission> {
  if (!isDesktopNotificationSupported()) return 'denied';
  try {
    const perm = await Notification.requestPermission();
    return perm;
  } catch {
    return Notification.permission;
  }
}

export function getDesktopNotificationPermission(): NotificationPermission {
  if (!isDesktopNotificationSupported()) return 'denied';
  return Notification.permission;
}

export async function showDesktopNotification(
  title: string,
  options?: {
    body?: string;
    taskId?: string;
    url?: string;
    tag?: string;
    /** Stay quiet when any Pulse tab is on screen. */
    onlyIfHidden?: boolean;
  }
): Promise<boolean> {
  if (!isDesktopNotificationSupported()) return false;
  if (!isDesktopNotificationEnabled()) return false;

  // If permission is default, try to request it
  if (Notification.permission === 'default') {
    const perm = await requestDesktopNotificationPermission();
    if (perm !== 'granted') return false;
  }

  if (Notification.permission !== 'granted') return false;

  const icon = '/favicon.svg';
  const body = options?.body || 'You have a new update in Pulse.';
  const taskId = options?.taskId;
  const url = options?.url ?? (taskId ? `/tasks/${taskId}` : '/');
  // Every notification gets its own tag: a shared tag makes the browser replace the earlier alert silently.
  const tag = options?.tag || `pulse-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  // Strategy 1: Use Service Worker if registered and ready (reliable across modern Chromium on HTTPS)
  if ('serviceWorker' in navigator) {
    try {
      let reg = await navigator.serviceWorker.getRegistration('/');
      if (!reg) reg = await navigator.serviceWorker.register('/pulse-sw.js', { scope: '/' }).catch(() => undefined);
      if (reg && !reg.active) await navigator.serviceWorker.ready.catch(() => undefined);
      if (reg && reg.showNotification) {
        const shown = {
          body,
          icon,
          badge: icon,
          tag,
          // `renotify` is a real option but missing from the DOM typings.
          ...({ renotify: false } as object),
          data: { taskId, url },
        };
        if (options?.onlyIfHidden && reg.active) reg.active.postMessage({ type: 'alert', title, options: shown });
        else await reg.showNotification(title, shown);
        return true;
      }
    } catch {
      // Fall through to window Notification
    }
  }

  // Strategy 2: Standard Window Notification fallback
  try {
    const notif = new Notification(title, {
      body,
      icon,
      tag,
    });

    notif.onclick = () => {
      window.focus();
      if (url && url !== '/') window.location.href = url;
      notif.close();
    };
    return true;
  } catch (err) {
    console.warn('[desktop-notifications] Failed to show notification:', err);
    return false;
  }
}

export async function triggerTestNotification(): Promise<boolean> {
  const perm = await requestDesktopNotificationPermission();
  if (perm !== 'granted') {
    return false;
  }
  return showDesktopNotification('Pulse Notification Test', {
    body: 'Desktop notifications are working! You will get alerts while Pulse is open in a tab.',
  });
}
