import { useEffect, useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { Portal } from '../components/ui/Portal';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'default';
}

let lastYesAt = 0;
let unusedYesAt = 0;
/** A yes pays for one delete only: true if there is one not yet used, and uses it up. */
export function takeYes(): boolean {
  const fresh = Date.now() - unusedYesAt < 3000;
  unusedYesAt = 0;
  return fresh;
}
/** True when the person said yes to a pop-up a moment ago (the same click is not asked about twice). */
export function recentlyConfirmed(): boolean {
  return Date.now() - lastYesAt < 3000;
}
export function markConfirmed() {
  lastYesAt = unusedYesAt = Date.now();
}

export interface ChoiceOptions {
  title: string;
  message: string;
  choices: { value: string; label: string; tone?: 'primary' | 'danger' | 'neutral' }[];
  cancelLabel?: string;
}
type ChoiceListener = (req: { options: ChoiceOptions; resolve: (value: string | null) => void } | null) => void;
let choiceListener: ChoiceListener | null = null;

/** A pop-up with several answers (for example "Delete and keep the marks" / "Delete without marks"). Resolves the chosen value, or null when cancelled. */
export function appChoose(options: ChoiceOptions): Promise<string | null> {
  return new Promise((resolve) => {
    if (!choiceListener) { resolve(null); return; }
    choiceListener({ options, resolve: (v) => { if (v !== null) markConfirmed(); resolve(v); } });
  });
}

type Listener = (req: { options: ConfirmOptions; resolve: (ok: boolean) => void } | null) => void;
let listener: Listener | null = null;

/**
 * In-app replacement for window.confirm(): opens the app's own dialog and resolves with the answer.
 *   if (!(await appConfirm({ title: 'Delete task?', message: '…', variant: 'danger' }))) return;
 */
export function appConfirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!listener) {
      // Host not mounted (should not happen inside the app shell): refuse rather than act unconfirmed.
      resolve(false);
      return;
    }
    listener({ options, resolve: (ok) => { if (ok) markConfirmed(); resolve(ok); } });
  });
}

/** Mount once near the app root; renders whichever confirmation is currently asked. */
export function ConfirmHost() {
  const [req, setReq] = useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null);
  const [choice, setChoice] = useState<{ options: ChoiceOptions; resolve: (value: string | null) => void } | null>(null);

  useEffect(() => {
    listener = setReq;
    choiceListener = setChoice;
    return () => {
      listener = null;
      choiceListener = null;
    };
  }, []);

  if (choice) {
    const done = (v: string | null) => { choice.resolve(v); setChoice(null); };
    return (
      <Portal><div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 animate-fade-in" style={{ background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(6px)' }} onClick={(e) => { if (e.target === e.currentTarget) done(null); }} role="dialog" aria-modal="true" aria-label={choice.options.title}>
        <div className="w-full max-w-sm rounded-2xl p-6 animate-pop-in" >
          <h3 className="text-lg font-bold text-center" style={{ color: 'var(--text-primary)' }}>{choice.options.title}</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-center" style={{ color: 'var(--text-muted)' }}>{choice.options.message}</p>
          <div className="mt-5 flex flex-col gap-2.5">
            {choice.options.choices.map((c) => (
              <button key={c.value} type="button" onClick={() => done(c.value)} className={`${c.tone === 'danger' ? 'btn-danger holds' : c.tone === 'neutral' ? 'btn-neu' : 'btn-primary'} justify-center w-full`}>{c.label}</button>
            ))}
            <button type="button" onClick={() => done(null)} className="btn-neu justify-center">{choice.options.cancelLabel ?? 'Cancel'}</button>
          </div>
        </div>
      </div></Portal>
    );
  }

  if (!req) return null;
  const close = (ok: boolean) => {
    req.resolve(ok);
    setReq(null);
  };
  return <ConfirmDialog {...req.options} onConfirm={() => close(true)} onCancel={() => close(false)} />;
}
