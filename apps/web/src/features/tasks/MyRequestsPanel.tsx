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
    <section className="card reveal">
      <header>
        <h2 className="row"><span className="hicon hi-inbox"><Hourglass className="h-4 w-4" /></span>Waiting for an answer</h2>
        <span className="chip warn">{data.length} waiting</span>
      </header>
      <p className="small muted">Things you asked for that are waiting on your manager or a higher role.</p>
      <div className="list">
        {data.map((r) => (
          <div key={`${r.kind}-${r.id}`} className="item" style={{ ['--cols' as string]: 'minmax(0,1fr) auto' }}>
            <div className="min-w-0">
              <p className="break-words font-semibold">
                {r.task_id ? <Link to={taskPath({ id: r.task_id, title: r.title })} state={taskState({ id: r.task_id })} className="hover:underline">{r.title}</Link> : r.title}
              </p>
              <p className="small muted">{KIND_LABEL[r.kind] ?? r.kind} · {r.what} · asked {new Date(r.requested_at).toLocaleDateString('en-GB')}</p>
            </div>
            <RemindButton kind={r.kind} id={r.id} remindAt={r.remind_at} lastRemindedAt={r.last_reminded_at} compact />
          </div>
        ))}
      </div>
    </section>
  );
}
