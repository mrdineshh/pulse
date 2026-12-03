import { taskPath, taskState } from '../../lib/utils/taskPath';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Check, X } from 'lucide-react';
import type { PendingMarksTask } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { fmtYmd } from '../../lib/utils/dates';
import { FirstName } from '../../components/ui/FirstName';

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

function Row({ r }: { r: PendingMarksTask }) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const [refusing, setRefusing] = useState(false);
  const refused = r.marks_status === 'rejected';
  const decide = useMutation({
    mutationFn: (decision: 'approved' | 'rejected') =>
      apiClient.tasks.decideMarks(r.id, {
        decision,
        note: note.trim() || undefined,
      }),
    onSuccess: (_d, decision) => {
      toast.success(decision === 'approved' ? 'Marks approved: they are worked out by the usual scorecard rules' : 'No marks given');
      qc.invalidateQueries({ queryKey: ['marks-approvals'] });
      qc.invalidateQueries({ queryKey: ['scorecard'] });
      qc.invalidateQueries({ queryKey: ['scorecards'] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save the decision'),
  });
  return (
    <tr>
      <td><span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}><FirstName name={r.assignee?.full_name} fallback="Unassigned" /></span></td>
      <td>
        <Link to={taskPath({ id: r.id, title: r.title })} state={taskState({ id: r.id })} className="text-sm font-semibold hover:underline">{r.title}</Link>
        {r.parent_task && !r.parent_task.is_group && <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Part of {r.parent_task.title}</p>}
        <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>{r.start_date ? fmtYmd(day(r.start_date)) : '?'} to {r.due_date ? fmtYmd(day(r.due_date)) : '?'} · {r.status.label}</p>
      </td>
      <td className="max-w-xs text-xs" style={{ color: 'var(--text-muted)' }}>
        {refused && <strong className="block" style={{ color: 'var(--t-coral)' }}>Refused{r.marks_decision_note ? `: ${r.marks_decision_note}` : ''}. As an admin you can still give the marks.</strong>}
        {r.marks_pending_reason === 'past_dates' ? 'Entered for past dates.' : r.marks_pending_reason === 'under_plan' ? 'Finished having used much less than the time it planned.' : 'Finished without being moved to In Progress: no recorded work.'}
      </td>
      <td className="min-w-[17rem]">
        {refused ? null : refusing && <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (shown to them)" className="neu-input !py-1 mt-2 w-full text-xs" />}
        {!refused && !refusing && <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className="neu-input !py-1 mt-2 w-full text-xs" />}
      </td>
      <td className="text-right">
        <div className="inline-flex items-center gap-2">
          <button type="button" disabled={decide.isPending} onClick={() => decide.mutate('approved')} className="btn-primary !py-1 !px-2.5 !text-xs gap-1 whitespace-nowrap"><Check className="w-3 h-3" /> Give marks</button>
          {refused ? null : refusing ? (
            <button type="button" disabled={!note.trim() || decide.isPending} onClick={() => decide.mutate('rejected')} className="btn-neu !py-1 !px-2.5 !text-xs gap-1 whitespace-nowrap"><X className="w-3 h-3" /> Refuse</button>
          ) : (
            <button type="button" onClick={() => setRefusing(true)} className="btn-neu !py-1 !px-2.5 !text-xs gap-1 whitespace-nowrap"><X className="w-3 h-3" /> No marks</button>
          )}
        </div>
      </td>
    </tr>
  );
}

/** Finished-without-work and past-dated tasks wait here for a manager to give (or refuse) their marks. */
export function MarksApprovals() {
  const { data } = useQuery({ queryKey: ['marks-approvals', 'pending'], queryFn: () => apiClient.tasks.pendingMarks(), refetchInterval: 60_000 });
  if (!data || data.length === 0) return null;
  return (
    <section className="neu-card">
      <div className="mb-3 flex items-center gap-3">
        <Award className="h-5 w-5" style={{ color: 'var(--t-blue)' }} />
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Marks to decide</h2>
        <span className="inline-flex items-center justify-center rounded-full border-2 border-amber-500 bg-white px-2 py-0.5 text-xs font-bold">{data.length}</span>
      </div>
      <p className="mb-4 text-xs" style={{ color: 'var(--text-muted)' }}>
        These need your decision before they count.
      </p>
      <div className="overflow-x-auto">
        <table className="neu-table">
          <thead>
            <tr><th>Person</th><th>Task</th><th>Why it waits</th><th>Note</th><th className="text-right">Decision</th></tr>
          </thead>
          <tbody>{data.map((r) => <Row key={r.id} r={r} />)}</tbody>
        </table>
      </div>
    </section>
  );
}
