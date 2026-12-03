import { useLayoutEffect, useSyncExternalStore } from 'react';

/**
 * Who is waiting for a page right now. Anything may ask for the page loader (a page whose data is on the way, a page whose code is still
 * arriving); there is only ever ONE loader on screen (see PageLoaderHost), so it carries on without a jump when one asker hands over to
 * the next.
 */
let waiting = 0;
let words: string | undefined;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

export function holdPageLoader(label?: string): () => void {
  waiting += 1;
  if (label) words = label;
  tell();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    waiting -= 1;
    if (waiting === 0) words = undefined;
    tell();
  };
}

/** Ask for the page loader while `active` is true. */
export function usePageLoader(active: boolean, label?: string) {
  useLayoutEffect(() => (active ? holdPageLoader(label) : undefined), [active, label]);
}

export const usePageLoaderWanted = () => useSyncExternalStore(subscribe, () => waiting > 0);
export const usePageLoaderLabel = () => useSyncExternalStore(subscribe, () => words);
