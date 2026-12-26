import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarOff, Plus, X } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { fmtYmd, localYmd } from '../../lib/utils/dates';
import { useSessionStore } from '../../lib/auth/session-store';
import { Portal } from '../../components/ui/Portal';

/**
 * "I will be on leave": only tells the team. Nobody has to approve it. Scoring is paused for those working days.
 * Not shown to Management or an admin who is nothing else (they are not scored).
 */
/** Not shown to a Viewer, who only looks. */
export function LeaveButton(props: { compact?: boolean; label?: string } = {}) {
  return useViewOnly() ? null : <LeaveButtonBody {...props} />;
}

function LeaveButtonBody({ compact = false, label }: { compact?: boolean; label?: string } = {}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const today = localYmd(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [note, setNote] = useState('');
  const currentUser = useSessionStore((st) => st.currentUser);
  // the roles the person holds (not the one they are "viewing as"): an admin who is also a head or an employee may still tell their team
  const names = new Set((currentUser?.roles ?? []).map((r) => r.name));
  const hidden = !(names.has('Employee') || names.has('Manager') || names.has('Head'));
  const mine = useQuery({ queryKey: ['leave', 'mine'], queryFn: () => apiClient.leave.mine(), enabled: open && !hidden });
  const tell = useMutation({
    mutationFn: () => apiClient.leave.tell({ from_date: from, to_date: to, note: note.trim() || undefined }),
    onSuccess: () => { toast.success('Your team has been told'); setNote(''); qc.invalidateQueries({ queryKey: ['leave'] }); qc.invalidateQueries({ queryKey: ['scorecards'] }); },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not tell your team'),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => apiClient.leave.cancel(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['leave'] }); qc.invalidateQueries({ queryKey: ['scorecards'] }); },
  });
  if (hidden) return null;
  return (
    <>
      {label
        ? <button type="button" className="btn small" onClick={() => setOpen(true)}><Plus className="i" />{label}</button>
        : compact
        ? <button type="button" className="icon-btn" title="I will be on leave" aria-label="I will be on leave" onClick={() => setOpen(true)}><CalendarOff className="w-4 h-4" /></button>
        : <button type="button" className="btn-neu !text-sm gap-2" onClick={() => setOpen(true)}><CalendarOff className="w-4 h-4" /> I will be on leave</button>}
      {open && (
        <Portal><div className="fixed inset-0 z-[9999] flex items-center justify-center p-4" style={{ background: 'rgba(15,23,42,0.45)' }} onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }} role="dialog" aria-modal="true" aria-label="Tell your team about leave">
          <div className="w-full max-w-md rounded-2xl p-6 space-y-4" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold" style={{ color: 'var(--text-primary)' }}>Tell your team you will be away</h2>
                <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>No approval needed. Your team is told.</p>
              </div>
              <button type="button" className="nav-icon-btn w-8 h-8" aria-label="Close" onClick={() => setOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="section-label">First day *</label><NeuDatePicker value={from} onChange={(v) => { setFrom(v); if (v > to) setTo(v); }} compact style={{ width: '100%' }} /></div>
              <div><label className="section-label">Last day *</label><NeuDatePicker value={to} onChange={setTo} min={from} compact style={{ width: '100%' }} /></div>
            </div>
            <div>
              <label className="section-label">Note (optional)</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className="neu-input w-full text-sm" placeholder="For example: back on Monday, reachable on phone" />
            </div>
            {(mine.data?.length ?? 0) > 0 && (
              <ul className="space-y-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                <li className="font-bold uppercase tracking-wide" style={{ color: 'var(--text-faint)' }}>Already told</li>
                {mine.data!.slice(0, 5).map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-2">
                    <span>{fmtYmd(l.from_date.slice(0, 10))}{l.to_date.slice(0, 10) !== l.from_date.slice(0, 10) ? ` to ${fmtYmd(l.to_date.slice(0, 10))}` : ''}{l.note ? `, ${l.note}` : ''}</span>
                    <button type="button" className="font-semibold hover:underline" style={{ color: 'var(--t-coral)' }} onClick={() => cancel.mutate(l.id)}>Cancel</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn-neu !text-sm" onClick={() => setOpen(false)}>Close</button>
              <button type="button" className="btn-primary !text-sm disabled:opacity-50" disabled={tell.isPending || !from || !to} onClick={() => tell.mutate()}>Tell my team</button>
            </div>
          </div>
        </div></Portal>
      )}
    </>
  );
}
