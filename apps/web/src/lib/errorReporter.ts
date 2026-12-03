/**
 * Tells system health about problems in this browser that nobody reports: a page that crashes, an error that flashes by for a moment, a call that
 * could not reach the server, a page that takes very long. Everything is small, sent in batches, de-duplicated and thrown away on failure: this
 * file can never make the app slower or worse. No typed text and no field values are ever read; only the label of the last few buttons clicked.
 */
type Kind = 'error' | 'render' | 'rejection' | 'request' | 'slow';
export interface ClientEvent {
  kind: Kind;
  message: string;
  stack?: string;
  page?: string;
  route?: string;
  component_stack?: string;
  status?: number;
  duration_ms?: number;
  request_id?: string;
  breadcrumbs?: string[];
}
type Sender = (events: ClientEvent[]) => Promise<unknown>;

/** Things that are not problems: browser quirks, extensions, a new version loading, a person saying no to a confirmation. */
const IGNORE = /ResizeObserver loop|^Script error\.?$|Loading chunk|ChunkLoadError|dynamically imported module|importing a module script|CANCELLED|AbortError|The operation was aborted|NetworkError when attempting to fetch|Load failed$/i;

const crumbs: string[] = [];
const addCrumb = (c: string) => {
  crumbs.push(`${new Date().toISOString().slice(11, 19)} ${c}`.slice(0, 110));
  if (crumbs.length > 10) crumbs.shift();
};

let send: Sender | null = null;
let queue: ClientEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const seen = new Map<string, number>();
let sentThisMinute = 0;
let minuteStart = Date.now();

const page = () => location.pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id');

/** Queues one problem. Never throws. */
export function reportClientError(e: ClientEvent): void {
  try {
    if (!send || IGNORE.test(e.message)) return;
    const now = Date.now();
    if (now - minuteStart > 60_000) {
      minuteStart = now;
      sentThisMinute = 0;
    }
    if (sentThisMinute >= 20) return; // a runaway loop must not flood the server
    const key = `${e.kind}|${e.message}|${page()}`;
    if (now - (seen.get(key) ?? 0) < 60_000) return; // the same problem on the same page once a minute is plenty
    seen.set(key, now);
    if (seen.size > 200) seen.clear();
    sentThisMinute++;
    // every text is cut to what the server accepts: one long one (a crash's component list) used to get the whole report refused
    queue.push({ ...e, message: e.message.slice(0, 900), stack: e.stack?.slice(0, 5000), component_stack: e.component_stack?.slice(0, 2900), page: (e.page ?? page()).slice(0, 290), route: e.route?.slice(0, 190), duration_ms: e.duration_ms === undefined ? undefined : Math.min(600_000, Math.round(e.duration_ms)), request_id: e.request_id?.slice(0, 80), breadcrumbs: [...crumbs] });
    if (!timer) timer = setTimeout(flush, 4000);
  } catch {
    /* reporting must never break the app */
  }
}

function flush() {
  timer = null;
  const batch = queue.splice(0, 10);
  if (!batch.length || !send) return;
  send(batch).catch(() => undefined); // dropped on failure: the next problem will try again
  if (queue.length) timer = setTimeout(flush, 4000);
}

/** The api-client calls this for a call that went wrong in a way only the browser can see. */
export function reportRequestIssue(i: { method: string; path: string; status: number; code: string; message: string; durationMs: number; requestId: string | null; kind: 'request' | 'slow' }) {
  reportClientError({ kind: i.kind, message: i.message, route: `${i.method} /api/v1${i.path.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')}`, status: i.status, duration_ms: i.durationMs, request_id: i.requestId ?? undefined });
}

/** Starts watching. Called once, with the function that sends a batch to the server. */
export function initErrorReporter(sender: Sender): void {
  if (send) return;
  send = sender;

  window.addEventListener('error', (ev) => {
    // errors from browser extensions and other websites' scripts are not ours
    if (ev.filename && !ev.filename.startsWith(location.origin)) return;
    reportClientError({ kind: 'error', message: ev.message || 'Unknown error', stack: ev.error instanceof Error ? ev.error.stack : undefined });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev.reason as { message?: string; stack?: string; code?: string; status?: number } | string | null;
    const message = typeof r === 'string' ? r : r?.message ?? 'Unhandled promise rejection';
    // a refused or failed call is already in the server's log (or is a normal "no access"): only real code errors matter here
    if (typeof r === 'object' && r && (r.code || r.status)) return;
    reportClientError({ kind: 'rejection', message, stack: typeof r === 'object' && r ? r.stack : undefined });
  });

  // what the person did just before: pages opened and the label of buttons clicked (never anything typed)
  const mark = () => addCrumb(`page ${page()}`);
  mark();
  const push = history.pushState.bind(history);
  history.pushState = (...a: Parameters<History['pushState']>) => {
    const r = push(...a);
    mark();
    return r;
  };
  window.addEventListener('popstate', mark);
  document.addEventListener(
    'click',
    (ev) => {
      const el = (ev.target as HTMLElement | null)?.closest?.('button, a, [role="button"], [role="tab"]') as HTMLElement | null;
      if (!el) return;
      const label = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (label) addCrumb(`clicked "${label}"`);
    },
    true,
  );
  // leaving the page flushes what is waiting
  window.addEventListener('pagehide', () => {
    if (queue.length && send) void send(queue.splice(0, 10)).catch(() => undefined);
  });
}
