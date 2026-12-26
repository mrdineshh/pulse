import { useEffect, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { WORKDAY_BLOCKS, WORKDAY_END_MINUTE, getOrgHolidays } from '@taskapp/shared-types';
import { NeuDatePicker } from './NeuDatePicker';
import { Portal } from './ui/Portal';
import { earliestPastDate } from '../features/tasks/backdate';
import { usePermission } from '../lib/permissions/usePermission';

/** India time now, as a day (YYYY-MM-DD) and the minute of that day. */
function indiaNow() {
  const iso = new Date(Date.now() + 330 * 60_000).toISOString();
  return { day: iso.slice(0, 10), minute: Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16)) };
}

/** Is it working time (9:30 AM to 6:30 PM on a working day)? */
export function isWorkingNow(): boolean {
  const { day, minute } = indiaNow();
  return new Date(`${day}T00:00:00Z`).getUTCDay() % 6 !== 0 && !getOrgHolidays().has(day) && minute >= WORKDAY_BLOCKS[0][0] && minute < WORKDAY_END_MINUTE;
}

type Answer = { finished_now?: boolean; finished_on?: string; finished_time?: string; finish_note?: string };
let listener: ((resolve: (a: Answer | null) => void) => void) | null = null;

/** Asks when the task was really finished. Resolves null when the person cancels. */
export function askFinishTime(): Promise<Answer | null> {
  return new Promise((resolve) => { if (listener) listener(resolve); else resolve(null); });
}

/** Mount once near the app root. */
export function FinishTimeHost() {
  const [req, setReq] = useState<{ resolve: (a: Answer | null) => void } | null>(null);
  useEffect(() => {
    listener = (resolve) => setReq({ resolve });
    return () => { listener = null; };
  }, []);
  if (!req) return null;
  return <FinishTimeDialog onDone={(a) => { req.resolve(a); setReq(null); }} />;
}

function FinishTimeDialog({ onDone }: { onDone: (a: Answer | null) => void }) {
  const today = indiaNow().day;
  const [earlier, setEarlier] = useState<boolean | null>(null);
  const [day, setDay] = useState(today);
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  // like every past date, at most 2 working days back (an admin can go further)
  const isAdmin = usePermission('role.manage');
  const now = indiaNow();
  const inFuture = day === today && !!time && Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) > now.minute;
  const ready = earlier === false || (earlier === true && !!time && !inFuture);

  return (
    <Portal><div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 animate-fade-in" style={{ background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(6px)' }} onClick={(e) => { if (e.target === e.currentTarget) onDone(null); }} role="dialog" aria-modal="true" aria-label="When did you finish it?">
      <div className="w-full max-w-md rounded-2xl p-6 animate-pop-in" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}>
        <div className="flex items-start justify-between gap-3">
          <span className="icon-box"><CheckCircle2 className="w-5 h-5" /></span>
          <button type="button" onClick={() => onDone(null)} aria-label="Close" className="nav-icon-btn !w-8 !h-8"><X className="w-4 h-4" /></button>
        </div>
        <h3 className="mt-3 text-lg font-bold" style={{ color: 'var(--text-primary)' }}>When did you finish it?</h3>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>It is outside working hours now.</p>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="When did you finish it">
          <button type="button" aria-pressed={earlier === false} onClick={() => setEarlier(false)} className={`pill ${earlier === false ? 'active' : ''}`}>Just now</button>
          <button type="button" aria-pressed={earlier === true} onClick={() => setEarlier(true)} className={`pill ${earlier === true ? 'active' : ''}`}>Earlier</button>
        </div>
        {earlier && (
          <div className="mt-3 space-y-2.5">
            <label className="block text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Date finished
              <NeuDatePicker value={day} onChange={setDay} min={isAdmin ? undefined : earliestPastDate()} max={today} compact style={{ width: '100%' }} />
            </label>
            <label className="block text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Time finished
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="neu-input mt-1 w-full text-sm" />
            </label>
            {inFuture && <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>That time has not come yet.</p>}
            {day < today && <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything your reviewer should know? (optional)" aria-label="Note for your reviewer" className="neu-input w-full text-xs" maxLength={500} />}
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2.5">
          <button type="button" onClick={() => onDone(null)} className="btn-neu">Cancel</button>
          <button type="button" disabled={!ready} onClick={() => onDone(earlier ? { finished_on: day, finished_time: time, finish_note: (day < today && note.trim()) || undefined } : { finished_now: true })} className="btn-primary disabled:opacity-50">Complete task</button>
        </div>
      </div>
    </div></Portal>
  );
}
