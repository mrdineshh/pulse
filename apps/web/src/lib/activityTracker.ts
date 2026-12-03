import { useSessionStore } from './auth/session-store';

/**
 * Records what people do in Pulse, with the exact time: every button, link, menu choice, tab and checkbox they click, and every page they
 * open (with its filters in the address). It is sent to the server in small batches, never slows the page and never stops what the person
 * is doing if it fails. Typed text and values are never read: only the name of what was clicked and where.
 */
interface TrackedEvent {
  kind: 'click' | 'page';
  action: string;
  path: string;
  target?: string;
  at: string;
  detail?: Record<string, unknown>;
}

const MAX_QUEUE = 300;
const FLUSH_MS = 5000;
const CLICKABLE = 'button, a[href], [role="button"], [role="menuitem"], [role="option"], [role="tab"], [role="switch"], summary, label[for], input[type="checkbox"], input[type="radio"], [data-track]';

let queue: TrackedEvent[] = [];
let started = false;
let timer: number | undefined;

function sessionId(): string {
  try {
    let id = sessionStorage.getItem('pulse.session');
    if (!id) {
      id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      sessionStorage.setItem('pulse.session', id);
    }
    return id;
  } catch {
    return 'no-storage';
  }
}

const here = () => location.pathname + location.search;

/** The name of what was clicked: its label, or for an icon-only button the icon's name. */
function labelOf(el: Element): string {
  let text = el.getAttribute('aria-label') || el.getAttribute('title') || (el as HTMLElement).innerText || '';
  text = text.replace(/\s+/g, ' ').trim();
  if (!text && el instanceof HTMLInputElement) text = el.getAttribute('aria-label') || el.name || el.id || el.type;
  if (!text) {
    const icon = el.querySelector('svg')?.getAttribute('class')?.match(/lucide-([a-z0-9-]+)/)?.[1];
    text = icon ? `${icon} icon` : el.tagName.toLowerCase();
  }
  return text.slice(0, 80);
}

function kindOf(el: Element): string {
  const role = el.getAttribute('role');
  if (role) return role;
  if (el instanceof HTMLInputElement) return el.type;
  if (el instanceof HTMLAnchorElement) return 'link';
  return el.tagName.toLowerCase();
}

function push(e: TrackedEvent) {
  queue.push(e);
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
}

function onClick(ev: MouseEvent) {
  try {
    const t = ev.target as Element | null;
    const el = t?.closest?.(CLICKABLE);
    if (!el || el.closest('[data-no-track]')) return;
    if (el instanceof HTMLInputElement && (el.type === 'password' || el.type === 'file')) return;
    const detail: Record<string, unknown> = { element: kindOf(el) };
    if (el instanceof HTMLAnchorElement) {
      try { detail.to = new URL(el.href, location.origin).pathname; } catch { /* ignore */ }
    }
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) detail.checked = el.checked;
    if (el.getAttribute('aria-pressed') !== null) detail.pressed = el.getAttribute('aria-pressed');
    push({ kind: 'click', action: `Clicked "${labelOf(el)}"`, path: here(), target: labelOf(el), at: new Date().toISOString(), detail });
  } catch {
    /* tracking must never get in the way */
  }
}

async function flush(unloading = false) {
  const { accessToken } = useSessionStore.getState();
  if (!accessToken || queue.length === 0) return;
  const batch = queue.splice(0, 100);
  try {
    const base = import.meta.env.VITE_API_BASE_URL ?? '';
    const res = await fetch(`${base}/api/v1/audit/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ events: batch, session_id: sessionId() }),
      keepalive: unloading,
    });
    if (!res.ok && res.status >= 500) queue = [...batch, ...queue].slice(-MAX_QUEUE);
  } catch {
    queue = [...batch, ...queue].slice(-MAX_QUEUE);
  }
}

/** A page was opened (or its filters changed in the address). */
export function trackPage(path: string) {
  push({ kind: 'page', action: `Opened ${path.split('?')[0]}`, path, at: new Date().toISOString(), detail: path.includes('?') ? { query: path.split('?')[1] } : undefined });
}

export function startActivityTracking() {
  if (started || typeof document === 'undefined') return;
  started = true;
  document.addEventListener('click', onClick, true);
  timer = window.setInterval(() => void flush(), FLUSH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flush(true); });
  window.addEventListener('pagehide', () => void flush(true));
}

export function stopActivityTracking() {
  if (!started) return;
  started = false;
  document.removeEventListener('click', onClick, true);
  if (timer) window.clearInterval(timer);
  queue = [];
}
