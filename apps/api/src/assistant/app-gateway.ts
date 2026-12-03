import { ForbiddenException } from '@nestjs/common';
import { checkPath, redact } from './app-catalog';

export interface GatewayResult {
  ok: boolean;
  status: number;
  path: string;
  data?: unknown;
  truncated?: boolean;
  error?: string;
}

/** Only plain filter values, with sensible names, are passed on. */
export function cleanQuery(query: unknown): URLSearchParams {
  const out = new URLSearchParams();
  // filters may come as text written like a web address query (a=1&b=2)
  if (typeof query === 'string') {
    const parsed: Record<string, string> = {};
    for (const [k, v] of new URLSearchParams(query.replace(/^\?/, '')).entries()) parsed[k] = v;
    query = parsed;
  }
  if (!query || typeof query !== 'object' || Array.isArray(query)) return out;
  for (const [k, v] of Object.entries(query as Record<string, unknown>).slice(0, 12)) {
    if (!/^[a-z][a-z0-9_]{0,40}$/i.test(k)) continue;
    if (typeof v === 'string' && v.length <= 200) out.set(k, v);
    else if (typeof v === 'number' && Number.isFinite(v)) out.set(k, String(v));
    else if (typeof v === 'boolean') out.set(k, v ? 'true' : 'false');
  }
  return out;
}

const messageOf = (body: unknown): string => {
  const e = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof e === 'string' ? e : '';
};

/**
 * Reads one page of the app's own data as the person who asked, by calling the app's API with their own login. Every permission rule of the
 * app (roles, departments, grants, ownership) therefore applies exactly as it does on screen: nothing here decides who may see what.
 * Reads only, only paths in the catalog, with secrets removed and the size limited.
 */
export async function readApp(token: string | undefined, path: unknown, query: unknown, port = process.env.PORT ?? '3000'): Promise<GatewayResult> {
  const checked = checkPath(path);
  if (!checked.ok) return { ok: false, status: 400, path: String(path ?? ''), error: checked.error };
  const clean = String(path).replace(/^\/api\/v1/, '').replace(/\/+$/, '');
  if (!token) return { ok: false, status: 401, path: clean, error: 'There is no signed-in session to read with.' };
  const qs = cleanQuery(query).toString();
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${port}/api/v1${clean}${qs ? `?${qs}` : ''}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'x-assistant-read': '1' },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    return { ok: false, status: 0, path: clean, error: `The app did not answer in time (${(e as Error).message}).` };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* an empty or non-JSON answer */
  }
  if (res.status === 401) return { ok: false, status: 401, path: clean, error: 'The session has ended. Ask the person to sign in again.' };
  if (res.status === 403) return { ok: false, status: 403, path: clean, error: messageOf(body) || 'You do not have permission to see this.' };
  if (res.status === 404) return { ok: false, status: 404, path: clean, error: messageOf(body) || 'Nothing exists at that address.' };
  if (res.status >= 400 && res.status < 500) return { ok: false, status: res.status, path: clean, error: messageOf(body) || 'The request was not valid.' };
  if (!res.ok) return { ok: false, status: res.status, path: clean, error: 'The app had a problem answering that.' };
  const budget = { left: 14_000, cut: false };
  const data = redact(body, 0, budget);
  return { ok: true, status: res.status, path: clean, data, truncated: budget.cut };
}

/** The tool's answer: data for the model, or a thrown refusal that the assistant records as "no access". */
export function gatewayAnswer(r: GatewayResult): Record<string, unknown> {
  if (r.ok) return { path: r.path, ...(r.truncated ? { note: 'Large: only the first part is shown. Narrow it with filters (department, person, dates) or ask for a page.' } : {}), data: r.data };
  if (r.status === 403) throw new ForbiddenException(`That is not available to you: ${r.error}`);
  if (r.status === 404) return { path: r.path, error: `Not found: ${r.error}` };
  if (r.status >= 500 || r.status === 0) throw new Error(r.error ?? 'The app had a problem answering that.');
  return { path: r.path, error: `The request was not valid: ${r.error}` };
}
