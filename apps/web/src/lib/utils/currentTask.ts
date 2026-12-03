import { useSyncExternalStore } from 'react';

/** The task page that is open right now, so the breadcrumb can show its real name (the address only holds a lower-case version). */
export interface CurrentTask {
  id: string;
  title: string;
  parentTitle: string | null;
}

let current: CurrentTask | null = null;
const listeners = new Set<() => void>();

export function setCurrentTask(next: CurrentTask | null) {
  if (current?.id === next?.id && current?.title === next?.title && current?.parentTitle === next?.parentTitle) return;
  current = next;
  listeners.forEach((l) => l());
}

export function useCurrentTask(): CurrentTask | null {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => current,
    () => null,
  );
}
