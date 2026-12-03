import { endOf } from '../../lib/utils/overdue';
import { Link, useNavigate } from 'react-router-dom';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { CheckCircle2, Clock, X } from 'lucide-react';
import { Avatar } from '../../components/ui/Avatar';
import { Badge } from '../../components/Badge';
import { usePermission } from '../../lib/permissions/usePermission';
import { isTaskOverdue } from '../../lib/utils/overdue';
import { fmtDate } from '../../lib/utils/dates';
import { SubtaskChange } from './SubtaskChange';
import { useState } from 'react';
import { useTransitionTask } from './hooks';
import { HoldDialog } from '../../components/HoldDialog';

interface Props {
  subtask: any;
  statuses?: any[];
  transitions?: any[];
  /** May the viewer move this subtask between stages? */
  canMove: boolean;
}

/**
 * One subtask, with the same facts as a main task (created, who, start to end, stage) and big buttons to move it on.
 * Anything that needs more than a click (a hold reason, or explaining a late finish) opens the subtask's own page.
 */
export function SubtaskRow({ subtask: s, statuses, transitions, canMove }: Props) {
  const navigate = useNavigate();
  const isAdmin = usePermission('role.manage');
  const isManagerOrAdmin = usePermission('task.delete'); // managers and above (the same line the API draws)
  const move = useTransitionTask(s.id);
  const [holdTo, setHoldTo] = useState<string | null>(null);
  const status = s.status;
  const isDone = status?.category === 'done' || status?.key === 'done';
  const isCancelled = status?.category === 'cancelled';

  const raw = (transitions ?? []).filter((t: any) => t.from_status_id === s.status_id);
  const doneStatus = statuses?.find((x: any) => x.category === 'done' || x.key === 'done');
  const allOptions: { to: string }[] = isDone
    ? (statuses ?? []).filter((x: any) => x.id !== s.status_id && x.category !== 'cancelled').map((x: any) => ({ to: x.id }))
    : raw.map((t: any) => ({ to: t.to_status_id }));
  // To Do is only for work that has not started: a started subtask cannot be sent back there by the person doing it.
  const options = allOptions.filter((o) => !(statuses?.find((x: any) => x.id === o.to)?.category === 'todo' && status?.category !== 'todo' && !isManagerOrAdmin));
  if (!isDone && doneStatus && !options.some((o) => o.to === doneStatus.id)) options.unshift({ to: doneStatus.id });
  const label = (id: string) => statuses?.find((x: any) => x.id === id);

  function go(to: string) {
    const target = label(to);
    // A subtask added after its end date only records work already done, so finishing it is never "late".
    const late = !!s.due_date && isTaskOverdue(s) && !(s.created_at && String(s.created_at).slice(0, 10) > String(s.due_date).slice(0, 10));
    if (target?.requires_hold_reason) {
      setHoldTo(to); // ask for the reason right here
      return;
    }
    if (target?.category === 'done' && late && !isAdmin) {
      navigate(taskPath(s), { state: taskState(s) });
      return;
    }
    move.mutate({ toStatusId: to });
  }

  return (
    <li className="rounded-2xl p-4 space-y-3" style={{ background: 'var(--neu-card)', border: '1px solid var(--line)', opacity: isCancelled ? 0.65 : 1 }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <Link to={taskPath(s)} state={taskState(s)} className={`inline-block max-w-full text-base font-bold break-words hover:underline ${isDone ? 'line-through' : ''}`} style={{ color: isDone ? 'var(--text-faint)' : 'var(--text-primary)' }}>{s.title}</Link>
          {s.description && <p className="mt-0.5 text-xs line-clamp-2 break-words" style={{ color: 'var(--text-muted)' }}>{String(s.description).replace(/<[^>]+>/g, ' ')}</p>}
        </div>
        {status && <Badge label={status.label} color={status.color} />}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
        {s.assignee ? (
          <span className="inline-flex items-center gap-1.5"><Avatar name={s.assignee.full_name} size={20} /><strong style={{ color: 'var(--text-primary)' }}>{s.assignee.full_name}</strong></span>
        ) : <span>Unassigned</span>}
        <span>Created <strong style={{ color: 'var(--text-primary)' }}>{fmtDate(s.created_at)}</strong></span>
        <span>Start <strong style={{ color: 'var(--text-primary)' }}>{s.start_date ? fmtDate(s.start_date) : '—'}</strong> → End <strong style={{ color: !isDone && !isCancelled && s.due_date && isTaskOverdue(s) ? '#dc2626' : 'var(--text-primary)' }}>{endOf(s) ? fmtDate(endOf(s)!) : '—'}</strong></span>
      </div>
      {!isCancelled && <SubtaskChange subtask={s} />}

      {canMove && options.length > 0 && !isCancelled && (
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {options.map((o) => {
            const t = label(o.to);
            const done = t?.category === 'done' || t?.key === 'done';
            const review = t?.key === 'in_review' || t?.is_review_status || String(t?.label ?? '').toLowerCase().includes('review');
            const cancel = t?.category === 'cancelled';
            const color = done ? '#093e92' : review ? '#3d5bff' : cancel ? '#dc2626' : 'var(--text-primary)';
            return (
              <button
                key={o.to}
                type="button"
                disabled={move.isPending}
                onClick={() => go(o.to)}
                className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition-all hover:-translate-y-0.5 disabled:opacity-50"
                style={{ background: done ? 'color-mix(in srgb,#093e92 14%,var(--neu-bg))' : review ? 'color-mix(in srgb,#3d5bff 12%,var(--neu-bg))' : cancel ? 'color-mix(in srgb,#dc2626 10%,var(--neu-bg))' : 'var(--neu-bg)', border: `2px solid ${color}`, color }}
              >
                {done && <CheckCircle2 className="w-4 h-4" />}{review && <Clock className="w-4 h-4" />}{cancel && <X className="w-4 h-4" />}
                {isDone ? `Back to ${t?.label ?? ''}` : t?.label ?? ''}
              </button>
            );
          })}
        </div>
      )}
      {holdTo && (
        <HoldDialog
          taskTitle={s.title}
          pending={move.isPending}
          onConfirm={(reasonId, note) => move.mutate({ toStatusId: holdTo, onHoldReasonId: reasonId, onHoldNote: note }, { onSuccess: () => setHoldTo(null) })}
          onClose={() => setHoldTo(null)}
        />
      )}
    </li>
  );
}
