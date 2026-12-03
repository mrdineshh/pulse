/**
 * Cleaning and grouping of error reports.
 *  - scrub: nothing secret (tokens, passwords, email addresses, long numbers) is ever stored.
 *  - fingerprint: the same error always gets the same short code, whoever hit it and whichever release, so 500 identical errors become one issue.
 */
import { createHash } from 'crypto';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Removes anything that must never be kept and shortens the text. */
export function scrub(text: string | null | undefined, max = 2000): string {
  let t = String(text ?? '');
  t = t.replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '[token]'); // signed tokens
  t = t.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [token]');
  t = t.replace(/\b(password|passwd|secret|token|authorization|api[_-]?key|refresh[_-]?token|access[_-]?token)(["'\s]*[:=]\s*)(["']?)[^\s"',;&}]{3,}/gi, '$1$2$3[hidden]');
  t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
  t = t.replace(/(?<![\w-])\d{9,}(?![\w-])/g, '[number]'); // phone numbers, card numbers and the like (never a piece of an id)
  return t.length > max ? `${t.slice(0, max)}...` : t;
}

/** The address with ids and long numbers turned into :id, so /tasks/abc and /tasks/def are one route. */
export function normaliseRoute(path: string | null | undefined): string {
  return (
    String(path ?? '')
      .split('?')[0]
      .replace(UUID, ':id')
      .replace(/\/\d{2,}(?=\/|$)/g, '/:id')
      .replace(/\/+$/, '') || '/'
  );
}

/** A message with the changing parts (ids, numbers, quoted names) replaced, so two hits of one error read the same. */
export function normaliseMessage(message: string): string {
  return String(message ?? '')
    .replace(UUID, '<id>')
    .replace(/(['"`])(?:(?!\1).){1,80}\1/g, '<text>')
    .replace(/\b\d+(?:\.\d+)?\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/** The first line of a stack that belongs to our own code: its function and file, never its line number (that changes with every release). */
export function topFrame(stack: string | null | undefined): string {
  if (!stack) return '';
  for (const line of String(stack).split('\n')) {
    const l = line.trim();
    if (!l.startsWith('at ')) continue;
    if (/node_modules|node:internal|<anonymous>/i.test(l)) continue;
    const m = /^at\s+(?:(.+?)\s+\()?(?:.*[\\/])?([\w.-]+\.(?:ts|tsx|js|jsx|mjs))(?::\d+)*\)?$/.exec(l);
    if (m) return `${m[1] ?? ''}@${m[2]}`.replace(/^@/, '');
  }
  return '';
}

export function fingerprintOf(parts: { source: string; message: string; route?: string | null; stack?: string | null }): string {
  const basis = [parts.source, normaliseMessage(parts.message), normaliseRoute(parts.route), topFrame(parts.stack)].join('|');
  return createHash('sha1').update(basis).digest('hex').slice(0, 20);
}

/** The headline of an issue: a short, readable first line. */
export function titleOf(source: string, message: string, route?: string | null): string {
  const first = scrub(message, 400).split('\n')[0].trim() || 'Unknown error';
  const head = first.length > 140 ? `${first.slice(0, 137)}...` : first;
  if (source === 'slow') return head;
  return route && !head.includes(route) && source !== 'browser' ? `${head} (${normaliseRoute(route)})` : head;
}

export type Severity = 'critical' | 'high' | 'medium' | 'low';
const ORDER: Severity[] = ['low', 'medium', 'high', 'critical'];
export const severityRank = (s: string) => Math.max(0, ORDER.indexOf(s as Severity));

/** Starting severity by where the problem comes from; it rises when many people or many hits are involved. */
export function baseSeverity(source: string, statusCode?: number | null, message = ''): Severity {
  if (source === 'check') return 'critical';
  if (/database|reconnecting|ECONNREFUSED|too many connections|out of memory/i.test(message)) return 'critical';
  if (source === 'server') return (statusCode ?? 500) >= 500 ? 'high' : 'medium';
  if (source === 'job') return 'high';
  if (source === 'request') return (statusCode ?? 0) >= 500 ? 'high' : 'low'; // a dropped connection is usually the person's own network
  if (source === 'browser') return /render|boundary|chunk|is not a function|undefined|null/i.test(message) ? 'medium' : 'low';
  if (source === 'assistant') return 'medium';
  return 'low'; // slow
}

export function escalate(sev: Severity, usersAffected: number, occurrences: number): Severity {
  let i = severityRank(sev);
  if (usersAffected >= 3) i++;
  if (occurrences >= 50) i++;
  return ORDER[Math.min(ORDER.length - 1, i)];
}

/** Extra details of an event, cleaned: only plain values, at most 20 keys, every text scrubbed and short. */
export function cleanContext(value: unknown, depth = 0): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
    if (typeof v === 'string') out[k.slice(0, 40)] = scrub(v, 300);
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k.slice(0, 40)] = v;
    else if (Array.isArray(v)) out[k.slice(0, 40)] = v.slice(0, 12).map((x) => (typeof x === 'string' ? scrub(x, 120) : typeof x === 'number' || typeof x === 'boolean' ? x : String(x).slice(0, 60)));
    else if (depth < 1) out[k.slice(0, 40)] = cleanContext(v, depth + 1);
  }
  return out;
}
