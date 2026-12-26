import { nativePlugin } from './platform';

/**
 * Google sign-in for the phone app, through the phone's own browser.
 *
 * Why not the phone's Google account list: it does not work on a phone whose Google Workspace account still waits for the admin to approve
 * the device ("DeviceManagementAdminPendingApproval"), and Google refuses to show its page inside the app's embedded browser. The phone's
 * browser (a Chrome Custom Tab) always works, and it is the way Google recommends for apps.
 *
 * The steps:
 *  1. The app makes a one-time key pair, keeps the private half, and opens `/login?native_signin=...` in the phone's browser with the public half.
 *  2. That page is this same web app: the normal Google sign-in. Instead of signing in there, it locks (encrypts) the Google result with the
 *     public half and opens `cloud.econz.pulse://auth?...`, which brings the phone app to the front.
 *  3. The app unlocks the result with the private half and signs in with the existing POST /auth/google, as a browser would.
 * One tap: when that browser is already signed in to Pulse, step 2 offers "Continue as <name>" and hands over a fresh Pulse session
 * (marked with SESSION_PREFIX) instead of a Google result, which the app takes in through POST /auth/refresh.
 * Only the app that started the sign-in can read the result, even if another app on the phone also listens for the same link. No server
 * change is involved.
 */

export const HANDOVER_URL = 'cloud.econz.pulse://auth';
export const HANDOVER_EVENT = 'pulse:native-signin';
export const SESSION_PREFIX = 'pulse-session:';

const PENDING_KEY = 'pulse.native.signin.pending';
const RESULT_KEY = 'pulse.native.signin.result';
const MAX_AGE_MS = 10 * 60 * 1000;

interface BrowserPlugin {
  open(o: { url: string }): Promise<void>;
  close?(): Promise<void>;
}

// ---- small helpers ---------------------------------------------------------------------------------------------------------------

function toB64u(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64u(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const RSA = { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' } as const;

// ---- in the phone app: start, and receive the answer --------------------------------------------------------------------------

/** Opens the phone's browser for the Google sign-in. The answer comes back through receiveHandover(). */
export async function startBrowserSignIn(): Promise<void> {
  const browser = nativePlugin<BrowserPlugin>('Browser');
  if (!browser) throw new Error('Sign-in in the browser is not available in this app build. Please install the latest Pulse app.');
  const keys = await crypto.subtle.generateKey(RSA, true, ['encrypt', 'decrypt']);
  const publicJwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', keys.privateKey);
  const state = toB64u(crypto.getRandomValues(new Uint8Array(18)));
  localStorage.setItem(PENDING_KEY, JSON.stringify({ state, privateJwk, at: Date.now() }));
  const url = `${window.location.origin}/login?native_signin=1&state=${encodeURIComponent(state)}&key=${encodeURIComponent(String(publicJwk.n))}`;
  await browser.open({ url });
}

/**
 * Called with the link that brought the app to the front. Returns true when it was a sign-in answer for this app (and the Google result is
 * now kept for takeHandoverToken()); false for any other link.
 */
export async function receiveHandover(link: string): Promise<boolean> {
  if (!link.startsWith(HANDOVER_URL)) return false;
  const browser = nativePlugin<BrowserPlugin>('Browser');
  void browser?.close?.().catch(() => undefined);
  try {
    const params = new URL(link).searchParams;
    // "Open the app, signed in", tapped in a browser that is signed in. A signed-in app keeps its own account.
    const session = params.get('session');
    if (session) {
      if (localStorage.getItem('taskapp.refreshToken')) return false;
      return keep(SESSION_PREFIX + session);
    }
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as { state: string; privateJwk: JsonWebKey; at: number } | null;
    const sealed = params.get('p');
    if (!pending || !sealed || params.get('state') !== pending.state || Date.now() - pending.at > MAX_AGE_MS) return false;
    localStorage.removeItem(PENDING_KEY);
    const { w, iv, c } = JSON.parse(new TextDecoder().decode(fromB64u(sealed))) as { w: string; iv: string; c: string };
    const privateKey = await crypto.subtle.importKey('jwk', pending.privateJwk, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
    const raw = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, fromB64u(w));
    const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64u(iv) }, aes, fromB64u(c));
    return keep(new TextDecoder().decode(plain));
  } catch {
    return false;
  }
}

/** Keeps the answer for the sign-in page and tells it. */
function keep(token: string): true {
  localStorage.setItem(RESULT_KEY, JSON.stringify({ token, at: Date.now() }));
  window.dispatchEvent(new Event(HANDOVER_EVENT));
  return true;
}

/**
 * The link for "Open the app, signed in" in an Android browser. Naming the package means Android gives it to the Pulse app only, so no
 * other app can receive the session.
 */
export function signedInAppLink(refreshToken: string): string {
  return `intent://auth?session=${encodeURIComponent(refreshToken)}#Intent;scheme=cloud.econz.pulse;package=cloud.econz.pulse;S.browser_fallback_url=${encodeURIComponent(`${window.location.origin}/downloads/Pulse.apk`)};end`;
}

/** The Google sign-in result received from the browser (once), or null. */
export function takeHandoverToken(): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(RESULT_KEY) ?? 'null') as { token: string; at: number } | null;
    localStorage.removeItem(RESULT_KEY);
    return saved && Date.now() - saved.at <= MAX_AGE_MS ? saved.token : null;
  } catch {
    return null;
  }
}

// ---- in the phone's browser: lock the answer for the app ---------------------------------------------------------------------

export interface HandoverRequest {
  state: string;
  key: string;
}

/** Present when this page was opened by the phone app for a sign-in (in the phone's browser, not in the app). */
export function handoverRequest(search = window.location.search): HandoverRequest | null {
  const p = new URLSearchParams(search);
  const state = p.get('state');
  const key = p.get('key');
  return p.get('native_signin') === '1' && state && key ? { state, key } : null;
}

/** Locks the Google token with the app's public key and returns the link that opens the app. */
export async function sealForApp(request: HandoverRequest, idToken: string): Promise<string> {
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', e: 'AQAB', alg: 'RSA-OAEP-256', ext: true, n: request.key },
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt'],
  );
  const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, new TextEncoder().encode(idToken));
  const w = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, await crypto.subtle.exportKey('raw', aes));
  const p = toB64u(new TextEncoder().encode(JSON.stringify({ w: toB64u(w), iv: toB64u(iv), c: toB64u(c) })));
  return `${HANDOVER_URL}?state=${encodeURIComponent(request.state)}&p=${p}`;
}
