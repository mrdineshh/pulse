import { useEffect, useRef } from 'react';
import { AlertTriangle, Trash2, Archive } from 'lucide-react';
import { Portal } from '../components/ui/Portal';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'default';
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Reusable confirmation dialog — replaces native window.confirm() calls.
 * Renders a modal with accessible focus trap, keyboard Escape handling,
 * and clear visual hierarchy for destructive vs. neutral actions.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'default',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onCancel();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const tone = variant === 'danger' ? '#dc2626' : variant === 'warning' ? '#0d59d2' : '#3d5bff';
  const Icon = variant === 'danger' ? Trash2 : variant === 'warning' ? Archive : AlertTriangle;

  return (
    <Portal><div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 animate-fade-in"
      style={{ background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(6px)' }}
      onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-sm rounded-2xl p-6 animate-pop-in" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}>
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full" style={{ background: `color-mix(in srgb, ${tone} 13%, var(--surface))`, color: tone }}>
            <Icon className="h-6 w-6" />
          </div>
          <h3 id="confirm-dialog-title" className="mt-4 text-lg font-bold" style={{ color: 'var(--text-primary)' }}>{title}</h3>
          <p className="mt-1.5 text-sm leading-relaxed" style={{ color: 'var(--text-muted)' }}>{message}</p>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button ref={cancelRef} type="button" onClick={onCancel} className="btn-neu justify-center">{cancelLabel}</button>
          <button
            type="button"
            onClick={onConfirm}
            title={variant === 'danger' ? 'Press and hold to confirm' : undefined}
            className={`${variant === 'danger' ? 'holds ' : ''}inline-flex items-center justify-center rounded-full px-4 py-2 text-sm font-bold text-white transition-transform hover:-translate-y-px`}
            style={{ background: tone, boxShadow: `0 8px 18px -8px ${tone}` }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div></Portal>
  );
}
