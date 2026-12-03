import { taskPath, taskState } from '../../lib/utils/taskPath';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, RotateCcw } from 'lucide-react';
import type { DeclinedRequest } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { usePermission } from '../../lib/permissions/usePermission';
import { toast } from '../../lib/toast/toast-store';

function Row({ r }: { r: DeclinedRequest }) {
  const qc = useQueryClient();
  const approve = useMutation({
    mutationFn: () => apiClient.declinedRequests.approve(r.kind, r.id),
    onSuccess: () => {
      toast.success('Approved');
      for (const key of ['declined-requests', 'marks-approvals', 'time-requests', 'action-requests', 'scorecard', 'scorecards', 'tasks', 'calls']) qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not approve it'),
  });
  return (
    <tr>
      <td className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>{r.label}</td>
      <td>
        {r.task_id ? <Link to={taskPath({ id: r.task_id, title: r.title })} state={taskState({ id: r.task_id })} className="text-sm font-semibold hover:underline">{r.title}</Link> : <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{r.title}</span>}
        {r.requester && <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Asked by {r.requester}</p>}
        {r.detail && <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>{r.detail}</p>}
      </td>
      <td className="text-xs" style={{ color: 'var(--text-muted)' }}>
        Declined{r.decided_by ? ` by ${r.decided_by}` : ''}{r.decided_at ? ` on ${r.decided_at.slice(8, 10)}-${r.decided_at.slice(5, 7)}-${r.decided_at.slice(0, 4)}` : ''}
        {r.reason && <p className="text-[11px]">Reason: {r.reason}</p>}
      </td>
      <td className="text-right">
        <button type="button" disabled={approve.isPending} onClick={() => approve.mutate()} className="btn-primary !py-1 !px-2.5 !text-xs gap-1 whitespace-nowrap"><Check className="w-3 h-3" /> Approve</button>
      </td>
    </tr>
  );
}

/** Admin only: every declined request in one list. Declining is never final for an admin, but once approved it stays approved. */
export function DeclinedRequests() {
  const isAdmin = usePermission('role.manage');
  const { data } = useQuery({ queryKey: ['declined-requests'], queryFn: () => apiClient.declinedRequests.list(), enabled: isAdmin, refetchInterval: 60_000 });
  if (!isAdmin || !data || data.length === 0) return null;
  return (
    <section className="neu-card">
      <div className="mb-3 flex items-center gap-3">
        <RotateCcw className="h-5 w-5" style={{ color: 'var(--t-coral)' }} />
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Declined requests</h2>
        <span className="inline-flex items-center justify-center rounded-full border-2 border-red-500 bg-white px-2 py-0.5 text-xs font-bold">{data.length}</span>
      </div>
      <p className="mb-4 text-xs" style={{ color: 'var(--text-muted)' }}>
        Requests and approvals that a manager or an admin declined.
      </p>
      <div className="overflow-x-auto">
        <table className="neu-table">
          <thead><tr><th>Kind</th><th>Request</th><th>Decision</th><th className="text-right">Action</th></tr></thead>
          <tbody>{data.map((r) => <Row key={`${r.kind}-${r.id}`} r={r} />)}</tbody>
        </table>
      </div>
    </section>
  );
}
