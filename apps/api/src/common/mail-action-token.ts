import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Links inside an email that let a person do one thing without opening Pulse: mark a task complete, or move its date. Each link carries a
 * signed token (task, person, action, expiry). Opening the link only shows a confirmation page: nothing changes until the person presses
 * the button there, so a mail scanner that opens every link cannot complete anyone's task.
 */
export type MailAction = 'complete' | 'extend';

const DEFAULT_TTL_MS = 3 * 24 * 60 * 60 * 1000;

function secret(): string {
  return process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || 'pulse-dev-mail-actions';
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

export function signMailAction(input: { taskId: string; userId: string; action: MailAction }, ttlMs = DEFAULT_TTL_MS, now = Date.now()): string {
  const body = b64(JSON.stringify({ t: input.taskId, u: input.userId, a: input.action, e: now + ttlMs }));
  const sig = createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyMailAction(token: string | undefined, now = Date.now()): { taskId: string; userId: string; action: MailAction } | null {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { t: string; u: string; a: MailAction; e: number };
    if (!data.t || !data.u || (data.a !== 'complete' && data.a !== 'extend') || !(data.e > now)) return null;
    return { taskId: data.t, userId: data.u, action: data.a };
  } catch {
    return null;
  }
}

/** The same mail buttons signed for another person: a link must always act as the person who received it. One that cannot be read is left out. */
export function mailActionsFor<T extends { url: string }>(actions: T[], userId: string): T[] {
  return actions.flatMap((a) => {
    const [address, token] = a.url.split('?t=');
    const v = token ? verifyMailAction(decodeURIComponent(token)) : null;
    return v ? [{ ...a, url: `${address}?t=${encodeURIComponent(signMailAction({ taskId: v.taskId, userId, action: v.action }))}` }] : [];
  });
}

/** The public address of one of these links (the web app proxies /api to the API). */
export function mailActionUrl(origin: string, action: MailAction, token: string): string {
  return `${origin.replace(/\/$/, '')}/api/v1/mail-actions/${action}?t=${encodeURIComponent(token)}`;
}
