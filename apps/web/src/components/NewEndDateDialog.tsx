import { dayMonthYear } from '../lib/locale';
import { useCallback, useState, type ReactNode } from 'react';
import { CalendarClock } from 'lucide-react';
import { NeuDatePicker } from './NeuDatePicker';
import { Portal } from '../components/ui/Portal';

export interface EndDateAnswer {
  new_due_date: string;
  date_reason: string;
  is_rework?: boolean;
}

export interface EndDatePromptOptions {
  title: string;
  message: string;
  confirmLabel: string;
  /** Show the "the work was not right" choice (when a finished task is reopened). */
  askRework?: boolean;
  /** The reworked choice starts ticked (the "work not satisfactory" button). */
  reworkDefault?: boolean;
  /** The latest day allowed (a subtask cannot end after its main task). */
  maxDate?: string | null;
}

const todayKey = () => new Date().toLocaleDateString('en-CA');

function NewEndDateDialog({ opts, onSubmit, onCancel }: { opts: EndDatePromptOptions; onSubmit: (a: EndDateAnswer) => void; onCancel: () => void }) {
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [rework, setRework] = useState(!!opts.reworkDefault);
  const valid = !!date && date >= todayKey() && reason.trim().length >= 3 && (!opts.maxDate || date <= opts.maxDate);
  return (
    <Portal><div className="fixed inset-0 z-[9999] flex items-center justify-center p-4" style={{ background: 'rgba(15,23,42,0.45)' }} onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }} role="dialog" aria-modal="true" aria-label={opts.title}>
      <div className="w-full max-w-md rounded-2xl p-6 space-y-4" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}>
        <div className="flex items-start gap-3">
          <span className="icon-box shrink-0"><CalendarClock className="w-5 h-5" /></span>
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold" style={{ color: 'var(--text-primary)' }}>{opts.title}</h2>
            <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>{opts.message}</p>
          </div>
        </div>
        <div>
          <label className="section-label">New end date *</label>
          <NeuDatePicker value={date} onChange={setDate} min={todayKey()} max={opts.maxDate ?? undefined} compact style={{ width: '100%' }} />
          {opts.maxDate && <p className="mt-1 text-[11px]" style={{ color: 'var(--text-faint)' }}>It cannot be later than the main task's end date ({dayMonthYear(new Date(opts.maxDate), true)}).</p>}
        </div>
        <div>
          <label className="section-label">Why *</label>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} className="neu-input w-full text-sm" placeholder="For example: the customer sent new details, or more work was found" />
          <p className="mt-1 text-[11px]" style={{ color: 'var(--text-faint)' }}>This is shown on the task, next to the end date, so everybody can see why it changed.</p>
        </div>
        {opts.askRework && (
          <label className="flex cursor-pointer items-start gap-2 text-sm" style={{ color: 'var(--text-primary)' }}>
            <input type="checkbox" className="mt-1" checked={rework} onChange={(e) => setRework(e.target.checked)} />
            <span>
              <strong>The work was not right and has to be redone.</strong>
              <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>Tick only if marks should be reduced for rework.</span>
            </span>
          </label>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-neu !text-sm" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn-primary !text-sm disabled:opacity-50" disabled={!valid} onClick={() => onSubmit({ new_due_date: date, date_reason: reason.trim(), ...(opts.askRework ? { is_rework: rework } : {}) })}>{opts.confirmLabel}</button>
        </div>
      </div>
    </div></Portal>
  );
}

/**
 * Asks for a new end date and the reason, as a promise: `const answer = await ask({...})` is the answer, or null when the person cancelled.
 * Render `dialog` somewhere in the page.
 */
export function useEndDatePrompt(): { ask: (opts: EndDatePromptOptions) => Promise<EndDateAnswer | null>; dialog: ReactNode } {
  const [state, setState] = useState<{ opts: EndDatePromptOptions; resolve: (a: EndDateAnswer | null) => void } | null>(null);
  const ask = useCallback((opts: EndDatePromptOptions) => new Promise<EndDateAnswer | null>((resolve) => setState({ opts, resolve })), []);
  const dialog = state ? (
    <NewEndDateDialog
      opts={state.opts}
      onSubmit={(a) => { state.resolve(a); setState(null); }}
      onCancel={() => { state.resolve(null); setState(null); }}
    />
  ) : null;
  return { ask, dialog };
}
