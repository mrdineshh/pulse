import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Moon, Send, XCircle } from 'lucide-react';
import type { CallOvertimeRequest } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { FirstName } from '../../components/ui/FirstName';

const STATUS: Record<CallOvertimeRequest['status'], { label: string; color: string }> = {
  pending: { label: 'Waiting for the manager', color: 'var(--t-blue)' },
  approved: { label: 'Approved', color: 'var(--t-blue)' },
  rejected: { label: 'Declined', color: 'var(--t-coral)' },
};

/**
 * A call is never given the outside-hours extra on its own. The person who made it says it was outside working hours (or logged it the next day for the
 * day before) and a manager approves or declines. An approved call earns a tenth more, at once.
 */
export function CallOvertimeCard({ callId }: { callId: string }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['calls', callId, 'overtime'], queryFn: () => apiClient.calls.overtime(callId), refetchInterval: 30_000 });
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [proof, setProof] = useState('');
  const [declining, setDeclining] = useState<{ id: string; reason: string } | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['calls', callId, 'overtime'] }); qc.invalidateQueries({ queryKey: ['scorecards'] }); };
  const ask = useMutation({
    mutationFn: () => apiClient.calls.requestOvertime(callId, { note: note.trim(), proof: proof.trim() || undefined }),
    onSuccess: () => { toast.success('Sent. Your manager has been told'); setOpen(false); setNote(''); setProof(''); refresh(); },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not send it'),
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: 'approved' | 'rejected'; note?: string }) => apiClient.calls.decideOvertime(v.id, v.decision, v.note),
    onSuccess: (_r, v) => { toast.success(v.decision === 'approved' ? 'Approved. The score is updated' : 'Declined'); setDeclining(null); refresh(); },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save it'),
  });
  const rows = data?.requests ?? [];
  const canAsk = !!data?.can_ask && !rows.some((r) => r.status === 'pending' || r.status === 'approved');
  if (!data || (!canAsk && rows.length === 0)) return null;
  return (
    <section className="mt-5 space-y-3 rounded-2xl p-4" style={{ background: 'var(--neu-card)' }}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl" style={{ background: 'color-mix(in srgb, #093e92 14%, var(--surface))', color: 'var(--t-blue)' }}><Moon className="h-4 w-4" /></span>
        <div className="min-w-0">
          <p className="text-sm font-extrabold" style={{ color: 'var(--text-primary)' }}>Attended outside working hours?</p>
          <p className="text-xs" style={{ color: 'var(--ink-2)' }}>Was this call outside working hours? Tell your manager. If they approve it, it counts.</p>
        </div>
      </div>
      {canAsk && !open && <button type="button" onClick={() => setOpen(true)} className="btn-neu !py-1.5 !text-xs gap-1.5"><Moon className="h-3.5 w-3.5" /> Outside working hours</button>}
      {open && canAsk && (
        <div className="space-y-2">
          <label className="block text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>What time was the call, and why was it outside working hours?
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} className="neu-input mt-1 w-full text-sm" placeholder="For example: the customer could only meet at 8 PM, so the call was after working hours" />
          </label>
          <label className="block text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>Proof (optional: a link, a message, or who can confirm it)
            <input value={proof} onChange={(e) => setProof(e.target.value)} maxLength={1000} className="neu-input mt-1 w-full text-sm" />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-neu !text-xs" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" disabled={note.trim().length < 10 || ask.isPending} onClick={() => ask.mutate()} className="btn-primary !text-xs !py-1.5 gap-1.5 disabled:opacity-50"><Send className="h-3 w-3" /> Send to my manager</button>
          </div>
        </div>
      )}
      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((r) => {
            const st = STATUS[r.status];
            return (
              <li key={r.id} className="rounded-xl px-3 py-2 text-sm" style={{ background: 'var(--neu-bg)', color: 'var(--text-primary)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">{data.can_decide && r.requester_name ? <FirstName name={r.requester_name} /> : 'Your request'}</span>
                  <span className="inline-flex items-center gap-1 text-xs font-bold" style={{ color: st.color }}>
                    {r.status === 'approved' ? <CheckCircle2 className="h-3.5 w-3.5" /> : r.status === 'rejected' ? <XCircle className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />} {st.label}
                  </span>
                </div>
                <p className="mt-1 text-xs" style={{ color: 'var(--ink-2)' }}>{r.note}</p>
                <p className="text-xs break-words" style={{ color: 'var(--ink-2)' }}><strong>Proof:</strong> {r.proof || 'None given'}</p>
                {r.reviewer_note && <p className="text-xs" style={{ color: 'var(--ink-2)' }}><strong>{r.reviewer_name ?? 'Manager'}:</strong> {r.reviewer_note}</p>}
                {data.can_decide && r.status === 'pending' && (
                  declining?.id === r.id ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input value={declining.reason} onChange={(e) => setDeclining({ id: r.id, reason: e.target.value })} className="neu-input min-w-[10rem] flex-1 text-sm" placeholder="Why is it declined?" />
                      <button type="button" disabled={!declining.reason.trim() || decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'rejected', note: declining.reason })} className="btn-neu !py-1 !text-xs">Decline</button>
                      <button type="button" className="btn-neu !py-1 !text-xs" onClick={() => setDeclining(null)}>Cancel</button>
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
