import type { NextFunction, Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';

export const PROXY_HEADER = 'x-pulse-proxy';

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Decides which entry of X-Forwarded-For is the real caller, before Express reads it (req.ip).
 * - The web server (which holds PROXY_SECRET) already cut the header down to the real address, so its first entry is right.
 * - Anyone else may have written fake entries in front; Google's front end adds the real address LAST, so only the last is kept.
 * Without PROXY_SECRET (local work) nothing is changed.
 */
export function trustedClientAddress(secret = process.env.PROXY_SECRET) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (secret) {
      const sent = req.headers[PROXY_HEADER];
      const fromWeb = typeof sent === 'string' && same(sent, secret);
      const entries = String(req.headers['x-forwarded-for'] ?? '').split(',').map((a) => a.trim()).filter(Boolean);
      if (entries.length) req.headers['x-forwarded-for'] = fromWeb ? entries[0] : entries[entries.length - 1];
    }
    next();
  };
}
