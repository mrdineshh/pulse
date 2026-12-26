import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Check, CircleDashed, Eye, Pause, Play, X, XCircle } from 'lucide-react';
import { endOf } from '../../lib/utils/overdue';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { shortDay, shortHours, stageLabel, stageOf, type Stage } from '../../lib/utils/stage';
import { Avatar } from '../../components/ui/Avatar';
import { prefetchTask } from './hooks';

export const STAGE_ICON: Record<Stage, typeof Check> = { todo: CircleDashed, in_progress: Play, in_review: Eye, on_hold: Pause, blocked: XCircle, done: Check, cancelled: X };
const nameOf = (full: string) => full.split(' ')[0];

/** A task by name; a subtask names its main task. */
export function Named({ t, title }: { t: any; title?: string }) {
  const main = t.parent_task?.title ?? t.parent_title;
  return (
    <>
      <Link className="name" to={taskPath({ id: t.task_id ?? t.id, title: t.title })} state={taskState({ id: t.task_id ?? t.id })} onMouseEnter={() => prefetchTask(t.task_id ?? t.id)}>{title ?? t.title}</Link>
      {main && <span className="subof"> (subtask of {main})</span>}
    </>
  );
}

/** A task as a card. On the board (`board`) the column says the status, so the foot names the owner and the card can be dragged. */
export function WorkCard({ t, board, canOpen = true, root, children }: { t: any; board?: boolean; canOpen?: boolean; root?: HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement> }; children?: ReactNode }) {
  const project: any[] = t.work_mode === 'group' ? (t.collaborators ?? []).filter((c: any) => (c.status ?? 'accepted') === 'accepted') : [];
  const owners = project.length ? project.map((c) => ({ id: c.user_id, name: c.full_name })) : t.assignee?.full_name ? [{ id: t.assignee.id ?? t.assignee_id, name: t.assignee.full_name }] : [];
  const stage = stageOf(t.status);
  const Icon = STAGE_ICON[stage];
  const logged: number = t.total_logged_minutes ?? t.totalLoggedMinutes ?? 0;
  const plan: number = t.estimate_minutes ?? 0;
  const pct = plan ? Math.min(100, Math.round((logged / plan) * 100)) : 0;
  const due = endOf(t);
  const hold = stage === 'on_hold' ? [t.on_hold_reason?.label, t.on_hold_waiting_on].filter(Boolean).join(' · ') : '';
  return (
    <article {...root} className={`wcard s-${stage} ${root?.className ?? ''}`}>
      <div className="row between" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
        <span className={`sbadge s-${stage}`} title={stageLabel[stage]}><Icon className="i" /></span>
        <div style={{ flex: 1, minWidth: 0 }}>{canOpen ? <Named t={t} /> : <span className="name" title="Only the owner, people sharing it and managers can open this task">{t.title}</span>}<div className="small muted">{t.department?.name ?? (t.work_mode === 'group' ? 'Group project' : '')}</div></div>
        {stage !== 'done' && stage !== 'cancelled' && ((t.estimate_unit ?? t.estimateUnit) === 'hours' || logged > 0) && <span className="mini" style={{ ['--p' as string]: pct }} title="Time used"><i>{pct}%</i></span>}
      </div>
      <div className="row chips">{!board && <span className={`pill s-${stage} ${stage === 'in_progress' ? 'live' : ''}`}>{stageLabel[stage]}</span>}{hold && <span className="chip warn"><Pause className="i" />{hold}</span>}{!board && project.length > 0 && <span className="fan" tabIndex={0} aria-label={project.map((c) => c.full_name).join(', ')}>{project.slice(0, 7).map((c) => <Avatar key={c.user_id} name={c.full_name} userId={c.user_id} size={28} className="av" />)}</span>}</div>
      {(t.subtask_count ?? 0) > 0 && (
        <div className="subs">
          <div className="row between small"><span className="muted">Subtasks</span><b className="num">{t.subtask_done_count} of {t.subtask_count}</b></div>
          <div className="meter"><i style={{ width: `${Math.round((t.subtask_done_count / t.subtask_count) * 100)}%` }} /></div>
        </div>
      )}
      <div className="row between foot">
        {board && owners.length > 0
          ? <span className="row small"><span className="owners" title={owners.map((p) => p.name).join(', ')}><span className="faces">{owners.slice(0, 3).map((p) => <Avatar key={p.id} name={p.name} userId={p.id} size={24} />)}</span><span>{owners.length > 2 ? `${nameOf(owners[0].name)} +${owners.length - 1}` : owners.map((p) => nameOf(p.name)).join(', ')}</span></span></span>
          : <span className="small muted num">{logged ? `${shortHours(logged)}${plan ? ` of ${shortHours(plan)}` : ''}` : (t.estimate_unit ?? t.estimateUnit) === 'days' && t.estimate_value ? `${t.estimate_value} day${Number(t.estimate_value) === 1 ? '' : 's'} planned` : 'Counted by the day'}</span>}
        {due ? <span className="chip"><Calendar className="i" />{shortDay(due)}</span> : <span className="chip">No end date</span>}
      </div>
      {children && <div className="rowacts">{children}</div>}
    </article>
  );
}
