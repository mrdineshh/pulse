/**
 * Where the web app is running: in a browser, or inside the Pulse phone app (the Capacitor shell in /mobile, which loads this same site).
 *
 * The phone app injects `window.Capacitor` into the page before anything else runs, so the web code needs no extra package. Everything native
 * (sign-in, push, back button) goes through `nativePlugin()` here and is skipped in a browser, so one build serves both.
 */
interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  registerPlugin?: <T>(name: string) => T;
  Plugins?: Record<string, unknown>;
}

function capacitor(): CapacitorGlobal | undefined {
  return typeof window === 'undefined' ? undefined : (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isNativeApp(): boolean {
  return !!capacitor()?.isNativePlatform?.();
}

export type NativePlatform = 'ios' | 'android' | 'web';

export function nativePlatform(): NativePlatform {
  const p = capacitor()?.getPlatform?.();
  return p === 'ios' || p === 'android' ? p : 'web';
}

const cache = new Map<string, unknown>();

/** A native plugin by name (for example "PushNotifications"), or null when not running in the phone app. */
export function nativePlugin<T>(name: string): T | null {
  const cap = capacitor();
  if (!cap || !isNativeApp()) return null;
  if (cache.has(name)) return cache.get(name) as T;
  const plugin = (cap.Plugins?.[name] as T | undefined) ?? cap.registerPlugin?.<T>(name) ?? null;
  if (plugin) cache.set(name, plugin);
  return plugin;
}

/** Marks the page so the style sheet can adjust for the phone app (safe areas, no hover effects, no text selection on buttons). */
export function markNativeApp(): void {
  if (typeof document === 'undefined' || !isNativeApp()) return;
  const root = document.documentElement;
  root.classList.add('is-native', `is-${nativePlatform()}`);
}
