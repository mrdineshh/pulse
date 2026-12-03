import { atMost } from '../../lib/utils/atMost';
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Moon, X } from 'lucide-react';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { Portal } from '../../components/ui/Portal';
import { usePermission } from '../../lib/permissions/usePermission';
import { earliestPastDate } from './backdate';

/**
 * Shown before completing a task when something would make the result unclear for scoring:
 *  - it is being finished after its due date  -> say when the work was really finished
 *  - it is hour-based and nothing was logged   -> add the time first (or confirm there is none)
 *  - it is being completed on a weekend or a holiday by the person who did the work -> ask whether it was worked outside working hours; if so
 *    the answer becomes an overtime request to the manager (marks only once approved)
 */
export interface OvertimeAnswer { hours?: number; note: string }

export function CompleteTaskDialog({
  late,
  dueDate,
  startDate,
  noTime,
  offDay = false,
  dayBased = false,
  onConfirm,
  onAddTime,
  onClose,
  busy,
}: {
  late: boolean;
  dueDate: string | null;
  startDate: string | null;
  noTime: boolean;
  /** Today is a weekend or a company holiday and the person completing it is the one who did the work. */
  offDay?: boolean;
  /** A day-based task has no clock: a weekend or holiday day counts as a whole working day, so no hours are asked. */
  dayBased?: boolean;
  onConfirm: (finish?: { finished_on: string; finish_note?: string }, overtime?: OvertimeAnswer) => void;
  onAddTime: () => void;
  onClose: () => void;
  busy?: boolean;
}) {
  const todayIso = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const [finishedOn, setFinishedOn] = useState(todayIso);
  // like every past date, the finish can be at most 2 working days back (an admin can go further)
  const isAdmin = usePermission('role.manage');
  const floor = earliestPastDate();
  const earliestFinish = [startDate?.slice(0, 10) ?? '', isAdmin ? '' : floor].filter(Boolean).sort().pop() || undefined;
  const [note, setNote] = useState('');
  const earlier = late && finishedOn < todayIso;
  const [worked, setWorked] = useState<boolean | null>(null);
  const [otHours, setOtHours] = useState('');
  const [otNote, setOtNote] = useState('');
  const overtimeReady = !offDay || worked === false || (worked === true && otNote.trim().length >= 10 && (dayBased || Number(otHours) >= 1));
  const overtime: OvertimeAnswer | undefined = offDay && worked ? { note: otNote.trim(), ...(dayBased ? {} : { hours: Number(otHours) }) } : undefined;

  return (
    <Portal><div className="fixed inset-0 z-[9998] flex items-center justify-center p-4 animate-fade-in" style={{ background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(6px)' }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-md rounded-2xl p-6 animate-pop-in" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}>
        <div className="flex items-start justify-between gap-3">
          <span className="icon-box"><CheckCircle2 className="w-5 h-5" /></span>
          <button type="button" onClick={onClose} aria-label="Close" className="nav-icon-btn !w-8 !h-8"><X className="w-4 h-4" /></button>
        </div>
        <h3 className="mt-3 text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Complete this task</h3>

        {noTime && (
          <div className="mt-3 rounded-2xl p-3.5 space-y-2" style={{ background: 'color-mix(in srgb, #0d59d2 8%, var(--neu-bg))', border: '1px solid color-mix(in srgb, #0d59d2 26%, var(--surface))' }}>
            <p className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}><Clock className="w-4 h-4 text-amber-600" /> No time is logged on this task</p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Add the time you worked first. Without it, your manager has to decide the marks.</p>
            <button type="button" onClick={onAddTime} className="btn-neu !py-1 !px-3 !text-xs">Add the time first</button>
          </div>
        )}

        {late && (
          <div className="mt-3 rounded-2xl p-3.5 space-y-2.5" style={{ background: 'color-mix(in srgb, var(--brand-tint) 6%, var(--neu-bg))', border: '1px solid color-mix(in srgb, var(--brand-tint) 22%, var(--surface))' }}>
            <p className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}><AlertTriangle className="w-4 h-4" style={{ color: 'var(--brand)' }} /> This is after the due date{dueDate ? ` (${dueDate})` : ''}</p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>When was it really finished?</p>
            <NeuDatePicker value={finishedOn} onChange={setFinishedOn} min={earliestFinish} max={todayIso} compact style={{ width: '100%' }} />
            {earlier && <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything your reviewer should know? (optional)" className="neu-input text-xs" maxLength={500} />}
            <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>{earlier ? 'It counts as finished on that day, and your manager is told.' : isAdmin ? 'Choose the day the work ended.' : 'For a day more than 2 working days back, complete it and then use Counted as late: finished earlier.'}</p>
          </div>
        )}

        {offDay && (
          <div className="mt-3 space-y-2.5 rounded-2xl p-3.5" style={{ background: 'var(--violet-soft)', border: '1px solid var(--violet-line)' }}>
            <p className="m-0 flex items-center gap-1.5 text-sm font-bold" style={{ color: 'var(--text-primary)' }}><Moon className="w-4 h-4" style={{ color: 'var(--violet)' }} /> Today is not a working day</p>
            <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>Worked outside working hours? Your manager approves the extra marks.</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Did you work outside working hours">
              <button type="button" aria-pressed={worked === false} onClick={() => setWorked(false)} className={`pill ${worked === false ? 'active' : ''}`}>No, I did not</button>
              <button type="button" aria-pressed={worked === true} onClick={() => setWorked(true)} className={`pill ${worked === true ? 'active' : ''}`}>Yes, I worked outside working hours</button>
            </div>
            {worked === true && (
              <div className="space-y-2">
                {dayBased
                  ? <p className="m-0 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>Counts as 8 hours once your manager approves.</p>
                  : (
                    <label className="block text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>How many hours outside working hours?
                      <input type="number" min={1} max={16} step="any" value={otHours} onChange={(e) => setOtHours(atMost(e.target.value, 16))} className="neu-input mt-1 w-full text-sm" />
                    </label>
                  )}
                <label className="block text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>What did you do? (a few words at least)
                  <textarea value={otNote} onChange={(e) => setOtNote(e.target.value)} rows={2} maxLength={1000} className="neu-input mt-1 w-full text-sm" placeholder="For example: fixed the login problem for the customer" />
                </label>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2.5">
          <button type="button" onClick={onClose} className="btn-neu">Cancel</button>
          <button
            type="button"
            disabled={busy || !overtimeReady}
            onClick={() => onConfirm(late && finishedOn !== todayIso ? { finished_on: finishedOn, finish_note: note.trim() || undefined } : undefined, overtime)}
            className="btn-primary disabled:opacity-50"
          >
            {busy ? 'Saving…' : worked ? 'Complete and send to my manager' : noTime ? 'Complete without time' : 'Complete task'}
          </button>
        </div>
      </div>
    </div></Portal>
  );
}
