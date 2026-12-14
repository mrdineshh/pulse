import { apiClient } from '../api-client/client';
import { receiveHandover } from './browserSignIn';
import { isNativeApp, nativePlatform, nativePlugin } from './platform';

/**
 * Everything the Pulse phone app does that a browser does not. Each function returns at once when the page is not running inside the app,
 * so the web build is the same for both. The phone app itself (the Capacitor shell in /mobile) only loads this site and supplies the plugins.
 */

type Listener = { remove: () => Promise<void> };
interface PushPlugin {
  checkPermissions(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  createChannel?(channel: { id: string; name: string; description?: string; importance: number; visibility?: number }): Promise<void>;
  addListener(event: string, handler: (data: never) => void): Promise<Listener>;
}
interface AppPlugin {
  addListener(event: string, handler: (data: never) => void): Promise<Listener>;
  getInfo(): Promise<{ version: string }>;
  exitApp(): Promise<void>;
}
interface StatusBarPlugin {
  setStyle(o: { style: 'DARK' | 'LIGHT' }): Promise<void>;
  setBackgroundColor?(o: { color: string }): Promise<void>;
}

const TOKEN_KEY = 'pulse.native.pushToken';
const LOOKS = { light: { bar: '#f3f5fa', style: 'LIGHT' as const }, dark: { bar: '#0e1932', style: 'DARK' as const } };

/** Opens a page of the app from a link or a tapped alert. Only addresses inside Pulse are followed. */
function inAppTarget(raw: string | undefined | null): string | null {
  if (!raw) return null;
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  try {
    const u = new URL(raw);
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return null;
  }
}

/** Android back button: close an open pop-up first, then go back, then leave the app from the start page. */
function backButton(go: (to: string) => void, back: () => void, app: AppPlugin) {
  return ({ canGoBack }: { canGoBack?: boolean }) => {
    if (document.querySelector('[role="dialog"][aria-modal="true"], .sheet-open')) {
      // pop-ups and sheets already close on Escape (a click outside is the other way)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx;
    if (typeof idx === 'number' ? idx > 0 : canGoBack) back();
    else if (window.location.pathname !== '/') go('/');
    else void app.exitApp();
  };
}

async function paintStatusBar() {
  const bar = nativePlugin<StatusBarPlugin>('StatusBar');
  if (!bar) return;
  const look = document.documentElement.classList.contains('dark') ? LOOKS.dark : LOOKS.light;
  await bar.setStyle({ style: look.style }).catch(() => undefined);
  if (nativePlatform() === 'android') await bar.setBackgroundColor?.({ color: look.bar }).catch(() => undefined);
}

/** Starts the app-only behaviours. Returns a function that stops them. */
export function startNativeShell(go: (to: string) => void, back: () => void): () => void {
  if (!isNativeApp()) return () => undefined;
  const handles: Promise<Listener>[] = [];
  const app = nativePlugin<AppPlugin>('App');
  if (app) {
    handles.push(app.addListener('backButton', backButton(go, back, app) as never));
    // a link to a Pulse page (an e-mail button, a shared link) opens inside the app
    handles.push(app.addListener('appUrlOpen', (({ url }: { url: string }) => {
      // the answer of the Google sign-in in the phone's browser (lib/native/browserSignIn.ts); the sign-in page picks it up
      void receiveHandover(url).then((handled) => { if (handled) go('/login'); });
      const to = inAppTarget(url);
      if (to && !url.startsWith('cloud.econz.pulse:')) go(to);
    }) as never));
  }
  void paintStatusBar();
  // the phone app hands back either a promise or the handle itself, depending on how the plugin was reached
  return () => { handles.forEach((h) => void Promise.resolve(h).then((l) => l?.remove?.()).catch(() => undefined)); };
}

let pushWired = false;

/**
 * Asks for the alerts permission (the first time), gets this phone's Firebase token and gives it to the server. Tapping an alert opens the
 * page the alert names. Safe to call on every sign-in.
 */
export async function registerForPush(go: (to: string) => void): Promise<void> {
  const push = nativePlugin<PushPlugin>('PushNotifications');
  if (!push) return;
  try {
    if (!pushWired) {
      pushWired = true;
      await push.addListener('registration', (async ({ value }: { value: string }) => {
        localStorage.setItem(TOKEN_KEY, value);
        const info = await nativePlugin<AppPlugin>('App')?.getInfo().catch(() => null);
        const platform = nativePlatform();
        if (platform === 'web') return;
        await apiClient.notifications.registerDevice({ token: value, platform, app_version: info?.version }).catch(() => undefined);
      }) as never);
      await push.addListener('registrationError', ((e: unknown) => console.warn('[native-push] could not register:', e)) as never);
      await push.addListener('pushNotificationActionPerformed', (({ notification }: { notification: { data?: { url?: string } } }) => {
        const to = inAppTarget(notification?.data?.url);
        if (to) go(to);
      }) as never);
      // Android groups alerts into channels; this is the one the server names in every alert
      await push.createChannel?.({ id: 'pulse-alerts', name: 'Pulse alerts', description: 'Tasks, requests and reminders', importance: 4, visibility: 0 }).catch(() => undefined);
    }
    let perm = await push.checkPermissions();
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await push.requestPermissions();
    if (perm.receive === 'granted') await push.register();
  } catch (err) {
    console.warn('[native-push] skipped:', err);
  }
}

/** Signing out: this phone stops getting this person's alerts. */
export async function unregisterFromPush(): Promise<void> {
  if (!isNativeApp()) return;
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  await apiClient.notifications.unregisterDevice(token).catch(() => undefined);
  localStorage.removeItem(TOKEN_KEY);
}
