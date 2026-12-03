import { create } from 'zustand';
import type { LucideIcon } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'info';

/** One message bubble in the corner of the screen. Everything the app says by itself uses this one shape. */
export interface Bubble {
  id: string;
  kind: ToastKind;
  message: string;
  /** A second, quieter line. */
  detail?: string;
  /** Colour and picture. Without them they follow the kind. */
  tone?: string;
  icon?: LucideIcon;
  action?: { label: string; run: () => void };
  /** How long it stays, in milliseconds. 0 stays until it is closed or taken away. */
  ms: number;
  /** About something that is still going on: it cannot be closed by hand. */
  fixed?: boolean;
  /** Shows a turning ring instead of the picture. */
  busy?: boolean;
  at: number;
  leaving?: boolean;
}

export type BubbleInput = Omit<Bubble, 'id' | 'at' | 'leaving' | 'ms' | 'kind'> & { id?: string; ms?: number; kind?: ToastKind };

interface ToastState {
  toasts: Bubble[];
  show: (input: BubbleInput) => string;
  dismiss: (id: string) => void;
  /** The bubble stays while the pointer rests on it. */
  pause: (id: string) => void;
  resume: (id: string) => void;
}

const STAYS_MS: Record<ToastKind, number> = { success: 4000, info: 5000, error: 7000 };
/** Two "done" messages this close together come from one action (a save, then the page that asked for it): only the later one is shown. */
const SAME_ACTION_MS = 600;
/** The time a bubble takes to leave (see .bubble.is-leaving). */
const LEAVE_MS = 220;
const MOST = 4;

const timers = new Map<string, number>();
const stop = (id: string) => {
  const t = timers.get(id);
  if (t !== undefined) window.clearTimeout(t);
  timers.delete(id);
};

/**
 * App-wide message queue (docs/10-OPEN-DECISIONS.md §M9) — a plain Zustand store rather than a
 * new dependency, matching the existing session-store pattern. `toast.success(...)` is the
 * shared entry point every create/update/delete form calls on success/failure; notifications and
 * notices about the app itself come in through `toast.show(...)`.
 */
export const useToastStore = create<ToastState>((set, get) => {
  const start = (id: string, ms: number) => {
    stop(id);
    if (ms > 0) timers.set(id, window.setTimeout(() => get().dismiss(id), ms));
  };
  return {
    toasts: [],
    show: (input) => {
      const kind = input.kind ?? 'info';
      const now = Date.now();
      const list = get().toasts.filter((t) => !t.leaving);
      // the same bubble again, or a second word about the same action, takes the place of the first
      const same = list.find(
        (t) =>
          (input.id && t.id === input.id) ||
          (!input.id && !input.action && !t.action && t.kind === kind && (t.message === input.message || (kind === 'success' && now - t.at < SAME_ACTION_MS))),
      );
      const id = same?.id ?? input.id ?? crypto.randomUUID();
      const bubble: Bubble = { ...input, id, kind, ms: input.ms ?? STAYS_MS[kind], at: now };
      set((s) => {
        let toasts = s.toasts.some((t) => t.id === id) ? s.toasts.map((t) => (t.id === id ? bubble : t)) : [...s.toasts, bubble];
        // never a tall pile: the oldest passing ones make room
        while (toasts.length > MOST) {
          const oldest = toasts.find((t) => t.ms > 0 && t.id !== id);
          if (!oldest) break;
          stop(oldest.id);
          toasts = toasts.filter((t) => t !== oldest);
        }
        return { toasts };
      });
      start(id, bubble.ms);
      return id;
    },
    dismiss: (id) => {
      stop(id);
      const found = get().toasts.find((t) => t.id === id);
      if (!found || found.leaving) return;
      set((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
      // (a bubble that was shown again in the meantime stays)
      window.setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => !(t.id === id && t.leaving)) })), LEAVE_MS);
    },
    pause: (id) => stop(id),
    resume: (id) => {
      const found = get().toasts.find((t) => t.id === id);
      if (found && !found.leaving) start(id, found.ms);
    },
  };
});

export const toast = {
  success: (message: string) => useToastStore.getState().show({ kind: 'success', message }),
  error: (message: string) => useToastStore.getState().show({ kind: 'error', message }),
  info: (message: string) => useToastStore.getState().show({ kind: 'info', message }),
  show: (input: BubbleInput) => useToastStore.getState().show(input),
  dismiss: (id: string) => useToastStore.getState().dismiss(id),
};
