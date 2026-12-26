import { dayMonthYear } from '../../lib/locale';
import { fmtMinutes } from '../../lib/utils/duration';
import { atMost } from '../../lib/utils/atMost';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Moon, Paperclip, Send, XCircle } from 'lucide-react';
import type { OvertimeRequest } from '@taskapp/api-client';
import { getOrgHolidays } from '@taskapp/shared-types';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { FirstName } from '../../components/ui/FirstName';

const STATUS: Record<OvertimeRequest['status'], { label: string; color: string }> = {
  pending: { label: 'Waiting for your manager', color: 'var(--t-blue)' },
  approved: { label: 'Approved', color: 'var(--t-blue)' },
  rejected: { label: 'Declined', color: 'var(--t-coral)' },
};

const hoursText = fmtMinutes;
const dmy = (d: string) => dayMonthYear(new Date(d), true);

/**
 * "I worked overtime": weekends, holidays and the hours before or after the working day are not counted unless the manager approves them.
 * The person says which day, how long, what they did and gives a proof. The manager approves or declines; an approved day adds the
 * outside-hours bonus to the scorecard at once, a declined one adds nothing.
 */
/** The days from first to last (at most 14), as YYYY-MM-DD. */
function daysBetween(first: string, last: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${first}T00:00:00Z`);
  const end = new Date(`${last || first}T00:00:00Z`);
  for (let n = 0; cur <= end && n < 14; n++) { out.push(cur.toISOString().slice(0, 10)); cur.setUTCDate(cur.getUTCDate() + 1); }
  return out;
}
const isOffDay = (k: string) => new Date(`${k}T00:00:00Z`).getUTCDay() % 6 === 0 || getOrgHolidays().has(k);

export function OvertimeCard({ taskId, canAsk: canAskIn, canDecide, startDay, endDay, dueDay, dayBased = false }: { taskId: string; canAsk: boolean; canDecide: boolean; startDay?: string | null; endDay?: string | null; /** The planned end date of the task. */ dueDay?: string | null; dayBased?: boolean }) {
  const qc = useQueryClient();
  const { data: list } = useQuery({ queryKey: ['tasks', taskId, 'overtime'], queryFn: () => apiClient.tasks.overtime(taskId), refetchInterval: 30_000 });
  const today = new Date().toLocaleDateString('en-CA');
  // planned entirely on weekend or holiday days: counted as overtime by itself, nothing to ask
  const autoCounted = dayBased && !!startDay && !!dueDay && dueDay >= startDay && daysBetween(startDay, dueDay).every(isOffDay);
  const canAsk = canAskIn && !autoCounted;
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(today);
  const [untilDay, setUntilDay] = useState('');
  const [hours, setHours] = useState('1');
  const [note, setNote] = useState('');
  const [proof, setProof] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [declining, setDeclining] = useState<{ id: string; reason: string } | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['tasks', taskId, 'overtime'] }); qc.invalidateQueries({ queryKey: ['scorecards'] }); qc.invalidateQueries({ queryKey: ['tasks', taskId, 'marks-tracker'] }); };
  // a day-based task has no clock: a claim for weekend or holiday days counts every day as a whole working day, so no hours are asked
  const wholeDays = dayBased && !!day && daysBetween(day, untilDay && untilDay >= day ? untilDay : day).every(isOffDay);
  const ask = useMutation({
    mutationFn: async () => {
      const r = await apiClient.tasks.requestOvertime(taskId, { day, end_day: untilDay && untilDay !== day ? untilDay : undefined, ...(wholeDays ? {} : { minutes: Math.round(Number(hours) * 60) }), note: note.trim(), proof: proof.trim() });
      if (file) { try { await apiClient.tasks.uploadOvertimeProof(r.id, file); } catch { toast.error('Your request was sent, but the file could not be attached'); } }
      return r;
    },
    onSuccess: () => { toast.success('Sent. Your manager has been told'); setOpen(false); setNote(''); setProof(''); setFile(null); setUntilDay(''); refresh(); },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not send it'),
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: 'approved' | 'rejected'; note?: string }) => apiClient.tasks.decideOvertime(v.id, v.decision, v.note),
    onSuccess: (_r, v) => { toast.success(v.decision === 'approved' ? 'Approved. The score is updated' : 'Declined'); setDeclining(null); refresh(); },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save it'),
  });
  const rows = list ?? [];
  if (!canAsk && rows.length === 0 && !autoCounted) return null;
  const claimDays = day ? daysBetween(day, untilDay && untilDay >= day ? untilDay : day) : [];
  const valid = (wholeDays || Number(hours) >= 1) && note.trim().length >= 10 && !!day;
  return (
    <section className="space-y-3 p-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="tile tile-violet !w-9 !h-9 !rounded-xl"><Moon className="h-4 w-4" /></span>
          <div>
            <p className="text-sm font-extrabold" style={{ color: 'var(--ink)' }}>Worked outside working hours?</p>
            <p className="text-xs" style={{ color: 'var(--ink-2)' }}>{dayBased ? 'Tell your manager the day and what you did.' : 'Tell your manager the day, the hours and what you did.'}</p>
          </div>
        </div>
        {autoCounted && <span className="chip chip-blue shrink-0">Counted automatically</span>}
        {canAsk && !open && <button type="button" onClick={() => setOpen(true)} className="btn-primary !text-xs gap-1.5"><Moon className="h-3.5 w-3.5" /> I worked overtime</button>}
      </div>

      {autoCounted && (
        <p className="m-0 rounded-2xl px-3.5 py-2.5 text-xs font-semibold" style={{ background: 'var(--violet-soft)', color: 'var(--ink)' }}>
          Weekend or holiday task: counted as overtime by itself.
        </p>
      )}

      {open && canAsk && (
        <div className="space-y-2.5 rounded-2xl p-3.5" style={{ background: 'var(--surface-2)' }}>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>The day you worked
              <span className="mt-1 block"><NeuDatePicker value={day} min={startDay ?? undefined} max={endDay && endDay < today ? endDay : today} onChange={setDay} style={{ width: '100%' }} /></span>
            </label>
            <label className="text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>Until (optional)
              <span className="mt-1 block"><NeuDatePicker value={untilDay} min={day} max={today} onChange={setUntilDay} style={{ width: '100%' }} /></span>
            </label>
            {wholeDays ? (
              <p className="m-0 self-end rounded-xl px-3 py-2 text-xs font-semibold" style={{ background: 'var(--violet-soft)', color: 'var(--ink)' }}>
                {claimDays.length === 1 ? 'This weekend or holiday counts as a whole working day (8 hours).' : `These ${claimDays.length} weekend or holiday days count as whole working days (${claimDays.length * 8} hours).`} No hours to enter.
              </p>
            ) : (
              <label className="text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>Hours outside working hours
                <input type="number" min={1} max={16} step="any" value={hours} onChange={(e) => setHours(atMost(e.target.value, 16))} className="neu-input mt-1 w-full text-sm" />
              </label>
            )}
          </div>
          <label className="block text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>What did you do?
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} className="neu-input mt-1 w-full text-sm" placeholder="For example: fixed the login problem for the customer" />
          </label>
          <label className="block text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>Proof (optional)
            <input value={proof} onChange={(e) => setProof(e.target.value)} maxLength={1000} className="neu-input mt-1 w-full text-sm" placeholder="A link, a ticket, or who can confirm it" />
          </label>
          <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--ink-2)' }}>
            <input ref={fileRef} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0] ?? null; if (f && f.size > 25 * 1024 * 1024) { toast.error('That file is larger than 25 MB'); e.target.value = ''; return; } setFile(f); }} />
            <button type="button" className="btn-neu !py-1 !text-xs gap-1.5" onClick={() => fileRef.current?.click()}><Paperclip className="h-3 w-3" /> {file ? 'Change file' : 'Attach a file (optional)'}</button>
            {file && <span className="font-semibold">{file.name} <button type="button" className="underline" onClick={() => { setFile(null); if (fileRef.current) fileRef.current.value = ''; }}>remove</button></span>}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-neu !text-xs" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" disabled={!valid || ask.isPending} onClick={() => ask.mutate()} className="btn-primary !text-xs !py-1.5 gap-1.5 disabled:opacity-50"><Send className="h-3 w-3" /> Send to my manager</button>
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((r) => {
            const st = STATUS[r.status];
            return (
              <li key={r.id} className="rounded-xl px-3 py-2 text-sm" style={{ background: 'var(--surface-2)', color: 'var(--ink)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">{canDecide && r.requester_name ? <><FirstName name={r.requester_name} />: </> : ''}{dmy(r.day)}{r.end_day ? ` to ${dmy(r.end_day)}` : ''} · {hoursText(r.minutes)} · {r.kind === 'weekend_or_holiday' ? 'weekend or holiday' : 'before or after working hours'}</span>
                  <span className="inline-flex items-center gap-1 text-xs font-bold" style={{ color: st.color }}>
                    {r.status === 'approved' ? <CheckCircle2 className="h-3.5 w-3.5" /> : r.status === 'rejected' ? <XCircle className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />} {r.status === 'pending' && canDecide ? 'Waiting for your decision' : st.label}
                  </span>
                </div>
                <p className="mt-1 text-xs" style={{ color: 'var(--ink-2)' }}><strong>Did:</strong> {r.note}</p>
                <p className="text-xs break-words" style={{ color: 'var(--ink-2)' }}><strong>Proof:</strong> {!r.proof ? (r.proof_file ? 'See the file below' : 'None given') : /^https?:\/\//i.test(r.proof) ? <a href={r.proof} target="_blank" rel="noreferrer" className="underline">{r.proof}</a> : r.proof}</p>
                {r.proof_file && <p className="text-xs break-words" style={{ color: 'var(--ink-2)' }}><strong>File:</strong> <a href={apiClient.resolveUrl(r.proof_file.download_url)} target="_blank" rel="noreferrer" className="underline">{r.proof_file.name}</a></p>}
                {r.reviewer_note && <p className="text-xs" style={{ color: 'var(--ink-2)' }}><strong>{r.reviewer_name ?? 'Manager'}:</strong> {r.reviewer_note}</p>}
                {canDecide && r.status === 'pending' && (
                  declining?.id === r.id ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input value={declining.reason} onChange={(e) => setDeclining({ id: r.id, reason: e.target.value })} className="neu-input min-w-[12rem] flex-1 text-sm" placeholder="Why is it declined?" />
                      <button type="button" disabled={!declining.reason.trim() || decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'rejected', note: declining.reason })} className="btn-neu !py-1 !text-xs">Decline</button>
                      <button type="button" className="text-xs font-semibold" style={{ color: 'var(--text-faint)' }} onClick={() => setDeclining(null)}>Cancel</button>
                    </div>
                  ) : (
                    <div className="mt-2 flex gap-2">
                      <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'approved' })} className="btn-primary !py-1 !text-xs">Approve</button>
                      <button type="button" disabled={decide.isPending} onClick={() => setDeclining({ id: r.id, reason: '' })} className="btn-neu !py-1 !text-xs">Decline</button>
                    </div>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
