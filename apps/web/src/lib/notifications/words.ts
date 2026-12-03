import type { Notification } from '@taskapp/shared-types';

/**
 * The words of a notification come from the server (apps/api/src/notifications/messages.ts), so the bell, the bubble, the full view,
 * the e-mail and the desktop alert always say the same thing.
 */
export function headline(n: Notification): string {
  return n.title ?? (typeof n.payload?.title === 'string' ? n.payload.title : 'New notification');
}

/** The first whole sentences of the text, as many as fit a small space (a sentence is never cut). */
export function shortText(body: string | undefined, room = 170): string {
  const words = (body ?? '').trim().split('\n')[0];
  if (words.length <= room) return words;
  const sentences = words.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [words];
  let out = sentences[0];
  for (const next of sentences.slice(1)) {
    if ((out + next).length > room) break;
    out += next;
  }
  return out.trim();
}
