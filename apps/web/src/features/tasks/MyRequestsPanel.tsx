import { taskPath, taskState } from '../../lib/utils/taskPath';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Hourglass } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { RemindButton } from '../../components/ui/RemindButton';

const KIND_LABEL: Record<string, string> = {
  task_action: 'Request',
  time: 'Time request',
  call_change: 'Call change',
  marks: 'Marks',
  review: 'In review',
};

/** Everything this person asked a higher role for that is still waiting, each with its "Remind" button (a day after asking, then once every 24 hours). */
export function MyRequestsPanel() {
  const { data } = useQuery({ queryKey: ['my-requests'], queryFn: () => apiClient.requestReminders.mine(), refetchInterval: 60_000 });
  if (!data || data.length === 0) return null;
  return (
    <section className="neu-card space-y-3">
      <div className="flex items-center gap-3">
        <Hourglass className="h-5 w-5" style={{ color: 'var(--t-blue)' }} />
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Waiting for an answer</h2>
        <span className="inline-flex items-center justify-center rounded-full border-2 border-amber-500 bg-white px-2 py-0.5 text-xs font-bold">{data.length}</span>
      </div>
      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Things you asked for that are waiting on your manager or a higher role.</p>
      <ul className="divide-y" style={{ borderColor: 'var(--line)' }}>
        {data.map((r) => (
          <li key={`${r.kind}-${r.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-faint)' }}>{KIND_LABEL[r.kind] ?? r.kind}</p>
              <p className="break-words text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {r.task_id ? <Link to={taskPath({ id: r.task_id, title: r.title })} state={taskState({ id: r.task_id })} className="hover:underline">{r.title}</Link> : r.title}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{r.what} · asked {new Date(r.requested_at).toLocaleDateString('en-GB')}</p>
            </div>
            <RemindButton kind={r.kind} id={r.id} remindAt={r.remind_at} lastRemindedAt={r.last_reminded_at} compact />
          </li>
        ))}
      </ul>
    </section>
  );
}
