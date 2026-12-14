import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, CheckCircle2, Circle, ListTree, PauseCircle, PlayCircle, Users, XCircle } from 'lucide-react';
import { endOf, isTaskOverdue } from '../../lib/utils/overdue';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { shortDate } from '../../lib/utils/shortDate';
import { Avatar } from './Avatar';
import { FirstName } from './FirstName';

interface Props {
  t: any;
  canOpen?: boolean;
  /** With onToggle the round picture at the left selects the task (as in a mail app). */
  onToggle?: () => void;
  selected?: boolean;
  canSelect?: boolean;
  showOwner?: boolean;
  /** time chip and clock button */
  extra?: ReactNode;
}

/** One task on a phone: a two to three line list item, edge to edge. The whole row opens the task. */
export function PhoneTaskRow({ t, canOpen = true, onToggle, selected, canSelect = true, showOwner, extra }: Props) {
  const category = t.status?.category ?? t.status?.key;
  const done = category === 'done';
  const cancelled = category === 'cancelled';
  const onHold = category === 'in_progress' && !!t.status?.requires_hold_reason;
  const due = endOf(t);
  const late = !!due && !done && !cancelled && !t.on_hold_since && isTaskOverdue(t);
  const tone = late ? 'coral' : done ? 'green' : cancelled ? 'grey' : onHold ? 'amber' : t.status?.is_review_status ? 'violet' : category === 'in_progress' ? 'blue' : 'teal';
  const Icon = done ? CheckCircle2 : cancelled ? XCircle : onHold ? PauseCircle : category === 'in_progress' ? PlayCircle : Circle;
  const priority: string = t.priority?.label ?? '';
  const holdWhy = onHold ? [t.on_hold_reason?.label, t.on_hold_waiting_on].filter(Boolean).join(' · ') : '';
  const owner: string | undefined = t.assignee?.full_name;

  return (
    <div className={`m-item tone-${tone} ${selected ? 'selected' : ''}`}>
      {onToggle && canSelect ? (
        <button type="button" className="m-item-lead" onClick={onToggle} aria-pressed={!!selected} aria-label={`Select "${t.title}"`}>
          {selected ? <span className="m-item-check"><Check className="h-5 w-5" /></span> : <Avatar name={owner} size={40} />}
          {!selected && <i><Icon className="h-3.5 w-3.5" /></i>}
        </button>
      ) : onToggle ? (
        <span className="m-item-lead"><Avatar name={owner} size={40} /><i><Icon className="h-3.5 w-3.5" /></i></span>
      ) : (
        <span className="m-item-lead m-item-status"><Icon className="h-5 w-5" /></span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          {canOpen ? <Link to={taskPath(t)} state={taskState(t)} className="m-item-title">{t.title}</Link> : <span className="m-item-title">{t.title}</span>}
          {due && <span className={`m-item-date ${late ? 'late' : ''}`}>{shortDate(due)}</span>}
        </div>
        <p className="m-item-meta">
          <b>{late ? 'Overdue' : t.status?.label}</b>
          {priority && <span className={/urgent|critical/i.test(priority) ? 'hot' : undefined}>{priority}</span>}
          {showOwner && <span><FirstName name={owner} fallback="Unassigned" /></span>}
          {(t.subtask_count ?? 0) > 0 && <span><ListTree className="h-3 w-3" /> {t.subtask_done_count}/{t.subtask_count}</span>}
          {(t.collaborators?.length ?? 0) > 1 && <span><Users className="h-3 w-3" /> {t.collaborators.length}</span>}
        </p>
        {t.parent_task && !t.parent_task.is_group && <p className="m-item-note">Part of {t.parent_task.title}</p>}
        {holdWhy && <p className="m-item-note">{holdWhy}</p>}
        {extra && <div className="m-item-extra">{extra}</div>}
      </div>
    </div>
  );
}
