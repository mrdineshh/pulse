import { taskPath, taskState } from '../../lib/utils/taskPath';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { useCollaboratorInvites } from '../../features/tasks/collaboration';

/** Invitations to share a task (take turns on it) sent to this person by a teammate. It is an invitation to this person only, never an approval for a manager. Answering happens on the task. */
export function CollaboratorInvitesBanner() {
  const { data } = useCollaboratorInvites();
  const rows = data ?? [];
  if (rows.length === 0) return null;
  return (
    <div className="rounded-2xl p-4 animate-fade-in" style={{ background: 'color-mix(in srgb, #3a7fed 7%, var(--neu-bg))', border: '1px solid color-mix(in srgb, #3a7fed 26%, var(--surface))' }}>
      <div className="flex items-center gap-2 mb-2.5">
        <Users className="w-4 h-4" style={{ color: 'var(--t-blue)' }} />
        <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{rows.length === 1 ? 'A teammate invited you to share a task' : `${rows.length} teammates invited you to share a task`}</p>
      </div>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.task_id} className="flex flex-wrap items-center gap-2 rounded-xl px-3 py-1.5" style={{ background: 'var(--neu-bg)' }}>
            <span className="text-sm font-semibold min-w-0 flex-1 break-words" style={{ color: 'var(--text-primary)' }}>{r.task_title}</span>
            <span className="text-xs" style={{ color: 'var(--text-faint)' }}>invited by {r.invited_by} · {r.department}</span>
            <Link to={taskPath({ id: r.task_id, title: (r as any).task_title ?? (r as any).title })} state={taskState({ id: r.task_id })} className="btn-primary !py-1 !px-3 !text-xs">View invitation</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
