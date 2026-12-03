import { useEffect, useState } from 'react';
import { PauseCircle } from 'lucide-react';
import { NeuSelect } from './NeuSelect';
import { useOnHoldReasons } from '../features/tasks/hooks';
import { Portal } from '../components/ui/Portal';

/** The reason picker used everywhere a task is put on hold: why it is paused, and what it is waiting on. */
export function HoldReasonFields({
  reasonId,
  note,
  onReason,
  onNote,
}: {
  reasonId: string;
  note: string;
  onReason: (id: string) => void;
  onNote: (note: string) => void;
}) {
  const { data: reasons } = useOnHoldReasons();
  const active = (reasons ?? []).filter((r) => r.is_active);
  return (
    <div className="space-y-2.5">
      <label className="block text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
        Why is it being put on hold? <span style={{ color: 'var(--t-coral)' }}>*</span>
        <div className="mt-1.5">
          <NeuSelect
            value={reasonId}
            onChange={onReason}
            options={[{ value: '', label: 'Select a reason…' }, ...active.map((r) => ({ value: r.id, label: r.label }))]}
            placeholder="Select a reason…"
            style={{ width: '100%' }}
          />
        </div>
      </label>
      <label className="block text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
        What is it waiting on? <span className="font-normal" style={{ color: 'var(--text-faint)' }}>(a person, team or thing)</span>
        <input value={note} onChange={(e) => onNote(e.target.value)} maxLength={500} placeholder="e.g. Customer to send the access details" className="neu-input mt-1.5 w-full" />
      </label>
    </div>
  );
}

/** "Other" is not an explanation: when it is chosen the note is required. */
export function useHoldReasonForm() {
  const { data: reasons } = useOnHoldReasons();
  const [reasonId, setReasonId] = useState('');
  const [note, setNote] = useState('');
  const label = (reasons ?? []).find((r) => r.id === reasonId)?.label ?? '';
  const valid = !!reasonId && (label.trim().toLowerCase() !== 'other' || note.trim().length > 0);
  return { reasonId, setReasonId, note, setNote, valid, needsNote: label.trim().toLowerCase() === 'other' && note.trim().length === 0, reset: () => { setReasonId(''); setNote(''); } };
}

/**
 * Pop-up for putting a task on hold. A hold always has a reason: it is added to the task's Work notes & updates, and while a task is on hold
 * its timer, SLA clock and scoring all stop.
 */
export function HoldDialog({
  taskTitle,
  pending,
  onConfirm,
  onClose,
}: {
  taskTitle: string;
  pending?: boolean;
  onConfirm: (reasonId: string, note: string) => void;
  onClose: () => void;
}) {
  const form = useHoldReasonForm();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <Portal><div
      className="fixed inset-0 z-[9998] flex items-center justify-center p-4 animate-fade-in"
      style={{ background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(6px)' }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="hold-title"
    >
      <div className="neu-card w-full max-w-md space-y-4 animate-pop-in">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: 'color-mix(in srgb, #0d59d2 14%, var(--surface))', color: 'var(--t-blue)' }}>
            <PauseCircle className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="hold-title" className="text-base font-extrabold" style={{ color: 'var(--text-primary)' }}>Put on hold</h2>
            <p className="mt-0.5 text-sm break-words" style={{ color: 'var(--text-muted)' }}>“{taskTitle}”</p>
          </div>
        </div>

        <HoldReasonFields reasonId={form.reasonId} note={form.note} onReason={form.setReasonId} onNote={form.setNote} />
        {form.needsNote && <p className="text-xs font-semibold" style={{ color: 'var(--t-blue)' }}>Please say what it is waiting on: “Other” needs an explanation.</p>}

        <p className="rounded-xl px-3 py-2 text-xs leading-relaxed" style={{ background: 'var(--neu-card)', color: 'var(--text-muted)' }}>
          On hold pauses the clock and the marks.
        </p>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn-neu" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary disabled:opacity-50" disabled={!form.valid || pending} onClick={() => onConfirm(form.reasonId, form.note.trim())}>
            {pending ? 'Putting on hold…' : 'Put on hold'}
          </button>
        </div>
      </div>
    </div></Portal>
  );
}
