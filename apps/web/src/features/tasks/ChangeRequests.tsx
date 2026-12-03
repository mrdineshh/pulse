import { taskPath, taskState } from '../../lib/utils/taskPath';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, MessageSquarePlus, X } from 'lucide-react';
import type { ChangeRequestItem } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { fmtYmd } from '../../lib/utils/dates';
import { Popup, AttentionChip } from '../../components/ui/Popup';

function useChangeRequests() {
  return useQuery({ queryKey: ['change-requests', 'pending'], queryFn: () => apiClient.tasks.pendingChangeRequests(), refetchInterval: 30_000 });
}

/** One request to change a subtask's dates or owner, with the buttons to approve or decline it. */
export function ChangeRequestRow({ r, onDone, showTask = true, bare = false }: { r: ChangeRequestItem; onDone?: () => void; showTask?: boolean; bare?: boolean }) {
  const qc = useQueryClient();
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const decide = useMutation({
    mutationFn: (v: { decision: 'approved' | 'rejected'; extraMarks?: boolean }) => apiClient.tasks.decideChangeRequest(r.id, v.decision, v.decision === 'rejected' ? reason.trim() : undefined, v.extraMarks),
    onSuccess: (res, v) => {
      toast.success(v.decision === 'approved' ? (res.applied ? 'Approved: the change has been made' : 'Approved') : 'Declined');
      for (const key of ['change-requests', 'tasks', 'declined-requests', 'scorecard', 'scorecards']) qc.invalidateQueries({ queryKey: [key] });
      onDone?.();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save the decision'),
  });
  const change = (label: string, from: string | null, to: string | null) => (to ? (
    <p className="text-xs" style={{ color: 'var(--text-muted)' }}><strong>{label}:</strong> {from || 'none'} <ArrowRight className="mx-1 inline h-3 w-3" /> <strong style={{ color: 'var(--text-primary)' }}>{to}</strong></p>
  ) : null);
  return (
    <div className={bare ? 'space-y-2' : 'rounded-2xl p-3.5 space-y-2'} style={bare ? undefined : { background: 'var(--neu-card)', border: '1px solid var(--line)' }}>
      {!bare && <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {showTask && <Link to={taskPath({ id: r.task_id, title: r.task_title, parent_title: r.parent_title })} state={taskState({ id: r.task_id })} className="text-sm font-semibold hover:underline">{r.task_title}</Link>}
          {showTask && r.parent_title && <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Part of {r.parent_title}</p>}
          <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Asked by {r.requester ?? 'someone'}</p>
        </div>
      </div>}
      {!bare && <>
        {change('Start', r.current_start_date ? fmtYmd(r.current_start_date) : null, r.proposed_start_date ? fmtYmd(r.proposed_start_date) : null)}
        {change('End', r.current_due_date ? fmtYmd(r.current_due_date) : null, r.proposed_due_date ? fmtYmd(r.proposed_due_date) : null)}
        {change('Owner', r.current_owner, r.proposed_owner)}
        {change('Measured in', r.current_unit ? (r.current_unit === 'hours' ? `${r.current_hours ?? ''} hours a day` : 'days') : null, r.proposed_unit ? (r.proposed_unit === 'hours' ? `${r.proposed_hours ?? ''} hours a day` : 'days') : null)}
      </>}
      {!bare && r.note && <p className="text-xs" style={{ color: 'var(--text-muted)' }}><strong>Reason:</strong> {r.note}</p>}
      {!r.proposed_start_date && !r.proposed_due_date && !r.proposed_owner && !r.proposed_unit && (
        <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>No exact change given. Make it from the task.</p>
      )}
      {r.raises_bonus && (
        <p className="rounded-xl px-2.5 py-1.5 text-xs" style={{ background: 'color-mix(in srgb, #3d5bff 12%, var(--surface))', color: 'var(--text-primary)' }}>
          <strong>Subtask marks go up</strong> from {r.bonus_old_pct}% to {r.bonus_new_pct}%. Choose whether to give them.
        </p>
      )}
      {declining && <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (shown to them)" className="neu-input !py-1 w-full text-xs" />}
      <div className="flex flex-wrap items-center gap-2">
        {!declining && !r.raises_bonus && <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ decision: 'approved' })} className="btn-primary !py-1 !px-3 !text-xs gap-1 whitespace-nowrap"><Check className="w-3 h-3" /> Approve</button>}
        {!declining && r.raises_bonus && (
          <>
            <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ decision: 'approved', extraMarks: true })} className="btn-primary !py-1 !px-3 !text-xs gap-1 whitespace-nowrap"><Check className="w-3 h-3" /> Approve with the extra marks</button>
            <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ decision: 'approved', extraMarks: false })} className="btn-neu !py-1 !px-3 !text-xs gap-1 whitespace-nowrap"><Check className="w-3 h-3" /> Approve without the extra marks</button>
          </>
        )}
        {declining ? (
          <>
            <button type="button" disabled={!reason.trim() || decide.isPending} onClick={() => decide.mutate({ decision: 'rejected' })} className="btn-neu !py-1 !px-3 !text-xs gap-1 whitespace-nowrap"><X className="w-3 h-3" /> Decline</button>
            <button type="button" onClick={() => setDeclining(false)} className="text-xs font-semibold" style={{ color: 'var(--text-faint)' }}>Back</button>
          </>
        ) : (
          <button type="button" onClick={() => setDeclining(true)} className="btn-neu !py-1 !px-3 !text-xs gap-1 whitespace-nowrap"><X className="w-3 h-3" /> Decline</button>
        )}
      </div>
    </div>
  );
}

/** Settings inbox: every change request waiting for this manager. */
export function ChangeRequestsInbox() {
  const { data } = useChangeRequests();
  if (!data || data.length === 0) return null;
  return (
    <section className="neu-card">
      <div className="mb-3 flex items-center gap-3">
        <MessageSquarePlus className="h-5 w-5" style={{ color: 'var(--t-blue)' }} />
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Change requests</h2>
        <span className="inline-flex items-center justify-center rounded-full border-2 border-amber-500 bg-white px-2 py-0.5 text-xs font-bold">{data.length}</span>
      </div>
      <p className="mb-4 text-xs" style={{ color: 'var(--text-muted)' }}>Requests to change dates or owner.</p>
      <div className="grid gap-3 md:grid-cols-2">{data.map((r) => <ChangeRequestRow key={r.id} r={r} />)}</div>
    </section>
  );
}

/** On a task's page: a small button for the change requests waiting on that task; it opens a pop-up with the buttons to decide. */
export function TaskChangeRequests({ taskId }: { taskId: string }) {
  const { data } = useChangeRequests();
  const [open, setOpen] = useState(false);
  const mine = (data ?? []).filter((r) => r.task_id === taskId);
  if (mine.length === 0) return null;
  return (
    <>
      <AttentionChip label="Waiting for your decision" tone="blue" icon={<MessageSquarePlus className="h-3.5 w-3.5" />} count={mine.length} onClick={() => setOpen(true)} />
      {open && (
        <Popup title="Waiting for your decision" subtitle="Approve a change, or decline it and write the reason." icon={<MessageSquarePlus className="h-5 w-5" />} onClose={() => setOpen(false)} wide>
          {mine.map((r) => <ChangeRequestRow key={r.id} r={r} showTask={false} onDone={() => { if (mine.length <= 1) setOpen(false); }} />)}
        </Popup>
      )}
    </>
  );
}
