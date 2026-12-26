import { prefetchTask } from '../../features/tasks/hooks';
import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Calendar, Check, ChevronRight, CircleDashed, Eye, Flag, Pause, Play, UserRound, X, XCircle } from 'lucide-react';
import { WORK_DAY_MINUTES } from '@taskapp/shared-types';
import { Avatar } from '../../components/ui/Avatar';
import { Popup } from '../../components/ui/Popup';
import { Steps } from '../../features/tasks/Steps';
import { shortDay, shortHours, stageLabel, stageOf, type Stage } from '../../lib/utils/stage';
import { CompletedTimeChip, WorkSessionTimer } from '../../features/tasks/WorkSessionTimer';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { showOneTaskNoticeIfApplicable } from '../../lib/toast/one-task-notice';
import { endOf, isTaskOverdue } from '../../lib/utils/overdue';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { isDoing } from '../../lib/utils/isDoing';
import { useShortName } from '../../lib/names';
import { PhoneTaskRow } from '../../components/ui/PhoneTaskRow';
import { useIsMobile } from '../../lib/useIsMobile';

/** Moves that need more than a click (a reason, a finish date, a review) are done on the task page. */
export const needsTaskPage = (s: any) => !!s.requires_hold_reason || s.category === 'done' || s.category === 'cancelled' || !!s.is_review_status;

interface RowProps {
  t: any;
  selected: boolean;
  canSelect: boolean;
  canOpen: boolean;
  onToggle: () => void;
  currentUserId?: string;
  isManagerOrAdmin: boolean;
  /** The statuses of the default workflow, the priorities and the people the person may pick from. */
  statuses: any[];
  workflowId?: string;
  /** The priorities of a department (each department has its own). */
  prioritiesFor: (departmentId: string | null | undefined) => any[];
  members: any[];
}

const STAGE_ICON: Record<Stage, typeof Check> = { todo: CircleDashed, in_progress: Play, in_review: Eye, on_hold: Pause, blocked: XCircle, done: Check, cancelled: X };
const HINT: Record<Stage, string> = { todo: 'Not started yet', in_progress: 'Being worked on', on_hold: 'Pause it, with a reason', in_review: 'Waiting for a reviewer', blocked: 'Waiting on something', done: 'The work is finished', cancelled: 'It will not be done' };

export function TaskListRow({ t, selected, canSelect, canOpen, onToggle, currentUserId, isManagerOrAdmin, statuses, workflowId, prioritiesFor, members }: RowProps) {
  const viewOnly = useViewOnly();
  const isMobile = useIsMobile();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const short = useShortName();
  const [moving, setMoving] = useState<null | 'stage' | 'priority' | 'owner'>(null);
  const isSelf = isDoing(t, currentUserId);
  const hasTimer = Boolean(t.timerStartedAt ?? t.timer_started_at);
  const loggedMins: number = t.totalLoggedMinutes ?? t.total_logged_minutes ?? 0;
  const isDayBased = !((t.estimate_unit ?? t.estimateUnit) === 'hours' && Number(t.estimate_value ?? t.estimateValue ?? 0) > 0);
  const category = t.status?.category ?? t.status?.key;
  const stage = stageOf(t.status);
  const isDone = category === 'done';
  const isClosed = isDone || category === 'cancelled';
  const holdWhy = [t.on_hold_reason?.label, t.on_hold_waiting_on].filter(Boolean).join(', ');
  const due = endOf(t);
  const startDay: string | null = t.start_date ?? t.startDate ?? null;
  const finishedAt: string | null = isDone ? (t.completed_at ?? t.completedAt ?? null) : null;
  const isLate = !!due && !isClosed && !t.on_hold_since && isTaskOverdue(t);
  const open = () => navigate(taskPath(t), { state: taskState(t) });

  // ---- change one thing from the row ---------------------------------------------------------------------------------------------
  async function change(what: string, run: () => Promise<unknown>) {
    try {
      await run();
      toast.success(`${what} changed`);
    } catch (err) {
      if (!showOneTaskNoticeIfApplicable(err, () => run().finally(() => qc.invalidateQueries({ queryKey: ['tasks'] })))) toast.error(err instanceof Error ? err.message : `Could not change the ${what.toLowerCase()}`);
    } finally {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
    }
  }
  const canChangeStatus = (isManagerOrAdmin || isSelf) && !!workflowId && t.workflow_id === workflowId && statuses.length > 0 && !(isDone && !isManagerOrAdmin);
  const priorities = prioritiesFor(t.department_id ?? t.department?.id);
  const canChangePriority = isManagerOrAdmin && !isClosed && priorities.length > 0;
  const canChangeOwner = isManagerOrAdmin && !isClosed && members.length > 0 && !t.group;

  const pickStatus = (id: string) => {
    const target = statuses.find((s: any) => s.id === id);
    if (!target) return;
    if (needsTaskPage(target) || isDone) { toast.info(`Open the task to move it to ${target.label}.`); open(); return; }
    void change('Status', () => apiClient.tasks.transition(t.id, id));
  };

  // the end of the task, in one chip: late, ending today or tomorrow, else just the day
  const daysLeft = due ? Math.round((Date.parse(due.slice(0, 10)) - Date.parse(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10))) / 86_400_000) : null;
  const working = stage === 'todo' || stage === 'in_progress';
  const endChip = !due ? <span className="chip">No end date</span>
    : isLate ? <span className="pill s-overdue">{t.working_days_late ? `${t.working_days_late} working day${t.working_days_late === 1 ? '' : 's'} late` : 'Overdue'}</span>
    : working && daysLeft! < 0 && !(t.overdue_waived ?? t.overdueWaived) ? <span className="pill s-on_hold">Ended {shortDay(due)}</span>
    : working && daysLeft! >= 0 && daysLeft! <= 1 ? <span className="pill s-on_hold">Due {daysLeft ? 'tomorrow' : 'today'}</span>
    : <span className="chip"><Calendar className="i" />{shortDay(due)}</span>;

  // time: a running clock stays live; otherwise the hours used (of the plan), or the days planned
  const planMins: number = t.estimate_minutes ?? (t.estimate_value ? t.estimate_value * WORK_DAY_MINUTES : 0);
  const time = category === 'cancelled' ? '–'
    : hasTimer ? <WorkSessionTimer timerStartedAt={t.timerStartedAt ?? t.timer_started_at ?? null} totalLoggedMinutes={loggedMins} size="chip" />
    : isDayBased && !loggedMins ? (t.estimate_value ? `${t.estimate_value} day${Number(t.estimate_value) === 1 ? '' : 's'} planned` : 'Counted by the day')
    : (
      <>
        {shortHours(loggedMins)}{planMins ? ` of ${shortHours(planMins)}` : ''}
        {planMins ? <div className={`meter ${loggedMins > planMins * 1.25 ? 'over' : ''}`} role="meter" aria-label="Time used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((loggedMins / planMins) * 100))}><i style={{ width: `${Math.min(100, Math.round((loggedMins / planMins) * 100))}%` }} /></div> : null}
      </>
    );

  if (isMobile) {
    const phoneTime = category === 'cancelled' ? <span className="chip">Cancelled</span>
      : isDone ? <CompletedTimeChip dueDate={t.due_date ?? t.dueDate ?? null} capToDue={!!t.parent_task_id || !!t.overdue_waived} startDate={startDay} completedAt={finishedAt} loggedMinutes={isDayBased && t.worked_minutes != null ? t.worked_minutes : loggedMins} usedNone={isDayBased && t.worked_minutes === 0} fallbackDays={isDayBased ? t.estimate_value : null} halfDay={!!t.day_portion} />
      : <span className="small muted">{time}</span>;
    return <PhoneTaskRow t={t} canOpen={canOpen} selected={selected} canSelect={canSelect} onToggle={viewOnly ? undefined : onToggle} showOwner={!isSelf} extra={phoneTime} />;
  }

  // a group project belongs to everyone on it
  const project = t.work_mode === 'group' ? ((t.collaborators ?? []) as { user_id: string; full_name: string; status: string }[]).filter((c) => c.status === 'accepted') : [];
  const owners = project.length ? project.map((c) => ({ id: c.user_id, name: c.full_name })) : t.assignee?.full_name ? [{ id: t.assignee_id ?? t.assignee.id, name: t.assignee.full_name }] : [];
  const names = owners.map((p) => short(p.name));
  const maker = t.created_by?.full_name ?? t.createdBy?.full_name;

  const meta = [
    t.department?.name,
    startDay && `from ${shortDay(startDay)}`,
    finishedAt && `finished ${shortDay(finishedAt)}`,
    (t.subtask_count ?? 0) > 0 && `${t.subtask_done_count} of ${t.subtask_count} subtasks`,
    t.work_mode === 'group' ? 'group project' : (t.collaborators?.length ?? 0) > 1 && `shared by ${t.collaborators.length}`,
    t.group && `group ${t.group.done} of ${t.group.total} done`,
    stage === 'on_hold' && holdWhy,
    t.priority?.label && `${t.priority.label} priority`,
  ].filter(Boolean).join(' · ');

  const line = (key: string, s: string, Icon: typeof Check, label: string, hint: string, now: boolean, act: () => void) => (
    <button key={key} type="button" className={`moveopt s-${s}`} disabled={now} aria-current={now ? 'step' : undefined} onClick={act}>
      <span className="mi"><Icon className="i h-4 w-4" /></span><span><b>{label}</b><small>{hint}</small></span>{now ? <em>Now</em> : <ChevronRight className="i h-3.5 w-3.5" />}
    </button>
  );
  const pick = (run: () => void) => () => { setMoving(null); run(); };

  return (
    <div data-task-row={t.id} data-stage={stage} className={`item trow s-${stage} ${selected ? 'picked' : ''}`}>
      <div className="what">
        {viewOnly ? null : <input type="checkbox" data-sel checked={selected} disabled={!canSelect} onChange={onToggle} aria-label={`Select "${t.title}"`} />}
        <div>
          {canOpen
            ? <Link className="name" to={taskPath(t)} state={taskState(t)} onMouseEnter={() => prefetchTask(t.id)}>{t.title}</Link>
            : <span className="name locked" title="A teammate’s task">{t.title}</span>}
          {t.parent_task && <span className="subof"> (subtask of {t.parent_task.title})</span>}
          <div className="small muted meta" title={meta}>{meta}</div>
        </div>
      </div>
      <div className="st">{t.status && <span className={`pill s-${stage} ${stage === 'in_progress' ? 'live' : ''}`}>{stageLabel[stage]}</span>}</div>
      <div className="wide row small who-col">
        {owners.length ? (
          <span className="owners" title={[owners.map((p) => p.name).join(', '), maker && `created by ${maker}`].filter(Boolean).join(' · ')}>
            <span className="faces">{owners.slice(0, 3).map((p) => <Avatar key={p.id} name={p.name} userId={p.id} size={24} />)}</span>
            <span>{names.length > 2 ? `${names[0]} +${names.length - 1}` : names.join(', ')}</span>
          </span>
        ) : <span className="muted">No one yet</span>}
      </div>
      <div className="wide small muted num">{time}</div>
      <div className="endcol">{endChip}</div>
      {canOpen && !viewOnly && (
        <div className="rowacts">
          <Steps t={t} mine={isSelf} manager={isManagerOrAdmin} only={2} />
          {canChangeStatus && <button type="button" className="btn small" onClick={() => setMoving('stage')}><ChevronRight className="i" />Move to…</button>}
        </div>
      )}
      {moving && (
        <Popup title={moving === 'stage' ? 'Move to' : moving === 'priority' ? 'Priority' : 'Give to'} subtitle={t.title} onClose={() => setMoving(null)}>
          <div className="movelist">
            {moving === 'stage' && statuses.map((s: any) => {
              const at = stageOf(s);
              return line(s.id, at, STAGE_ICON[at], s.label, HINT[at], s.id === (t.status_id ?? t.status?.id), pick(() => pickStatus(s.id)));
            })}
            {moving === 'stage' && (canChangePriority || canChangeOwner) && <p className="small muted">Also change</p>}
            {moving === 'stage' && canChangePriority && line('priority', 'more', Flag, 'Priority', t.priority?.label ? `Now ${t.priority.label}` : 'Not set', false, () => setMoving('priority'))}
            {moving === 'stage' && canChangeOwner && line('owner', 'more', UserRound, 'Give to…', t.assignee ? `Now ${t.assignee.full_name}` : 'No one yet', false, () => setMoving('owner'))}
            {moving === 'priority' && priorities.map((p: any) => line(p.id, 'more', Flag, p.label, 'Priority', p.id === (t.priority_id ?? t.priority?.id), pick(() => void change('Priority', () => apiClient.tasks.update(t.id, { priority_id: p.id })))))}
            {moving === 'owner' && members.map((m: any) => line(m.id, 'more', UserRound, m.full_name, 'Person', m.id === (t.assignee_id ?? t.assignee?.id), pick(() => void change('Owner', () => apiClient.tasks.assign(t.id, m.id)))))}
          </div>
        </Popup>
      )}
    </div>
  );
}
