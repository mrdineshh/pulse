import { prefetchTask } from '../../features/tasks/hooks';
import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, ListTree, PauseCircle, PlayCircle, Users, XCircle } from 'lucide-react';
import { WORK_DAY_MINUTES } from '@taskapp/shared-types';
import { Avatar } from '../../components/ui/Avatar';
import { PickMenu, type PickOption } from '../../components/ui/PickMenu';
import { CompletedTimeChip, WorkSessionTimer } from '../../features/tasks/WorkSessionTimer';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { showOneTaskNoticeIfApplicable } from '../../lib/toast/one-task-notice';
import { fmtDate } from '../../lib/utils/dates';
import { dueBadge } from '../../lib/utils/dueBadge';
import { endOf, isTaskOverdue } from '../../lib/utils/overdue';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { HoldNote } from '../../components/ui/HoldNote';
import { isDoing } from '../../lib/utils/isDoing';
import { FirstName } from '../../components/ui/FirstName';
import { PhoneTaskRow } from '../../components/ui/PhoneTaskRow';
import { useIsMobile } from '../../lib/useIsMobile';

/** The columns of the task list, in order. */
export const LIST_COLUMNS = [
  { key: 'status', label: 'Status', width: '8.5rem' },
  { key: 'priority', label: 'Priority', width: '7rem' },
  { key: 'owner', label: 'Owner', width: '13rem' },
  { key: 'due', label: 'Dates', width: '9.75rem' },
  { key: 'time', label: 'Time', width: '8.5rem' },
] as const;
export type ListColumnKey = (typeof LIST_COLUMNS)[number]['key'];
export const DEFAULT_COLUMNS: ListColumnKey[] = LIST_COLUMNS.map((c) => c.key);

/** The grid of one list row: a tick box, the task, then the columns the person chose. */
export function listTemplate(columns: ListColumnKey[]): string {
  return `1.25rem minmax(14rem,1fr) ${columns.map((k) => LIST_COLUMNS.find((c) => c.key === k)!.width).join(' ')}`;
}

interface RowProps {
  t: any;
  columns: ListColumnKey[];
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

const stageHint = (s: any) => (s.requires_hold_reason || s.category === 'done' || s.category === 'cancelled' || s.is_review_status ? 'opens the task' : undefined);
/** Moves that need more than a click (a reason, a finish date, a review) are done on the task page. */
const needsTaskPage = (s: any) => !!s.requires_hold_reason || s.category === 'done' || s.category === 'cancelled' || !!s.is_review_status;

export function TaskListRow({ t, columns, selected, canSelect, canOpen, onToggle, currentUserId, isManagerOrAdmin, statuses, workflowId, prioritiesFor, members }: RowProps) {
  const viewOnly = useViewOnly();
  const isMobile = useIsMobile();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const compact = false;
  const isSelf = isDoing(t, currentUserId);
  const hasTimer = Boolean(t.timerStartedAt ?? t.timer_started_at);
  const loggedMins = t.totalLoggedMinutes ?? t.total_logged_minutes ?? 0;
  const isDayBased = !((t.estimate_unit ?? t.estimateUnit) === 'hours' && Number(t.estimate_value ?? t.estimateValue ?? 0) > 0);
  const category = t.status?.category ?? t.status?.key;
  const isDone = category === 'done';
  const isClosed = isDone || category === 'cancelled';
  const StatusIcon = isDone ? CheckCircle2 : category === 'cancelled' ? XCircle : category === 'in_progress' ? (t.status?.requires_hold_reason ? PauseCircle : PlayCircle) : Circle;
  const onHoldNow = category === 'in_progress' && !!t.status?.requires_hold_reason;
  const holdWhy = [t.on_hold_reason?.label, t.on_hold_waiting_on].filter(Boolean).join(' · ');
  const due = endOf(t);
  const finishedAt: string | null = isDone ? (t.completed_at ?? t.completedAt ?? null) : null;
  const isLate = !!due && !isClosed && !t.on_hold_since && isTaskOverdue(t);
  const badge = dueBadge(due, { closed: isClosed || !!t.on_hold_since, late: isLate, lateDays: t.working_days_late });
  const statusTone = isLate ? 'chip-coral' : isDone ? 'chip-green' : category === 'cancelled' ? '' : onHoldNow ? 'chip-amber' : t.status?.is_review_status ? 'chip-violet' : category === 'in_progress' ? 'chip-blue' : 'chip-teal';
  const tileTone = statusTone.replace('chip-', 'tile-') || 'tile-blue';
  const prioLabel = t.priority?.label ?? '';
  const prioTone = /urgent|critical/i.test(prioLabel) ? 'chip-coral' : /high/i.test(prioLabel) ? 'chip-amber' : /low/i.test(prioLabel) ? 'chip-teal' : 'chip-blue';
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

  const statusOptions: PickOption[] = statuses.map((s: any) => ({ value: s.id, label: s.label, hint: stageHint(s) }));
  const pickStatus = (id: string) => {
    const target = statuses.find((s: any) => s.id === id);
    if (!target) return;
    if (needsTaskPage(target) || isDone) { toast.info(`Open the task to move it to ${target.label}.`); open(); return; }
    void change('Status', () => apiClient.tasks.transition(t.id, id));
  };

  const cell = (key: ListColumnKey) => {
    switch (key) {
      case 'status':
        return (
          <span key={key} className="hidden xl:inline-flex">
            {t.status && (canChangeStatus ? (
              <PickMenu options={statusOptions} value={t.status_id ?? t.status.id} onPick={pickStatus} heading="Move to" title="Change the status">
                <span className={`chip ${statusTone}`}>{t.status.label}</span>
              </PickMenu>
            ) : <span className={`chip ${statusTone}`}>{t.status.label}</span>)}
          </span>
        );
      case 'priority': {
        const chip = prioLabel ? <span className={`chip ${prioTone}`}>{prioLabel}</span> : <span style={{ color: 'var(--ink-3)' }}>—</span>;
        return (
          <span key={key} className="hidden xl:inline-flex">
            {canChangePriority ? (
              <PickMenu options={priorities.map((p: any) => ({ value: p.id, label: p.label }))} value={t.priority_id ?? t.priority?.id} onPick={(id) => change('Priority', () => apiClient.tasks.update(t.id, { priority_id: id }))} heading="Priority" title="Change the priority">{chip}</PickMenu>
            ) : chip}
          </span>
        );
      }
      case 'owner': {
        // a group project belongs to everyone on it: their faces, and their first names
        const project = t.work_mode === 'group' ? ((t.collaborators ?? []) as { user_id: string; full_name: string; status: string }[]).filter((c) => c.status === 'accepted') : [];
        // one pointer text for the whole cell (face, name and "by"), so it never depends on which part the mouse is over
        const maker = t.created_by?.full_name ?? t.createdBy?.full_name;
        const ownerHint = [project.length > 1 ? project.map((c) => c.full_name).join(', ') : t.group ? 'Group' : t.assignee?.full_name, maker && `created by ${maker}`].filter(Boolean).join(' · ');
        const body = (
          <span className="flex min-w-0 items-center gap-2 text-left" title={ownerHint}>
            {project.length > 1
              ? <span className="team-faces">{project.slice(0, 3).map((c) => <Avatar key={c.user_id} name={c.full_name} userId={c.user_id} size={compact ? 24 : 28} />)}</span>
              : t.group ? <span className="tile tile-blue !h-7 !w-7"><Users className="h-3.5 w-3.5" /></span> : <Avatar name={t.assignee?.full_name} size={compact ? 24 : 28} />}
            <span className="min-w-0 leading-tight">
              <span className="block break-words text-sm font-semibold" style={{ color: 'var(--ink)' }}>{project.length > 1 ? <FirstName bare name={project.map((c) => c.full_name).join(', ')} /> : t.group ? `Group · ${t.group.done}/${t.group.total}` : <FirstName bare name={t.assignee?.full_name} fallback="Unassigned" />}</span>
              {!compact && <span className="block break-words text-[11px]" style={{ color: 'var(--ink-3)' }}>by <FirstName bare name={maker} fallback="—" /></span>}
            </span>
          </span>
        );
        return (
          <span key={key} className="hidden min-w-0 xl:flex">
            {canChangeOwner && t.work_mode !== 'group' ? (
              <PickMenu
                options={members.map((m: any) => ({ value: m.id, label: m.full_name }))}
                value={t.assignee_id ?? t.assignee?.id}
                onPick={(id) => change('Owner', () => apiClient.tasks.assign(t.id, id))}
                heading="Give to"
                title="Change the owner"
              >{body}</PickMenu>
            ) : body}
          </span>
        );
      }
      case 'due':
        return (
          <span key={key} className="hidden text-sm font-semibold tabular-nums xl:block" style={{ color: isLate ? 'var(--t-coral)' : 'var(--ink-2)' }}>
            <span className="block text-[11.5px]" style={{ color: 'var(--ink-3)' }}>Start {fmtDate(t.start_date ?? t.startDate ?? null)}</span>
            <span className="block text-[11.5px]">End {fmtDate(due)}</span>
            {finishedAt && <span className="block text-[11.5px]" style={{ color: 'var(--t-green, var(--ink-2))' }}>Finished {fmtDate(finishedAt)}</span>}
            {badge && <span className="block text-[10.5px] font-extrabold" style={{ color: badge.tone === 'late' ? 'var(--t-coral)' : badge.tone === 'soon' ? 'var(--t-amber)' : 'var(--ink-3)' }}>{badge.text}</span>}
          </span>
        );
      case 'time':
        return (
          <div key={key} className="col-span-2 flex xl:col-span-1 xl:justify-end">
            {category === 'cancelled' ? (
              <span className="chip"><XCircle className="h-3.5 w-3.5 opacity-70" /> Cancelled</span>
            ) : isDone ? (
              <CompletedTimeChip dueDate={t.due_date ?? t.dueDate ?? null} capToDue={!!t.parent_task_id || !!t.overdue_waived} startDate={t.start_date ?? t.startDate ?? null} completedAt={t.completed_at ?? t.completedAt ?? null} loggedMinutes={isDayBased && t.worked_minutes ? t.worked_minutes : loggedMins} fallbackDays={isDayBased ? t.estimate_value : null} />
            ) : isDayBased ? (
              <WorkSessionTimer timerStartedAt={null} totalLoggedMinutes={0} size="chip" estimateUnit="days" paused={!!t.status?.requires_hold_reason} estimateMinutes={t.estimate_value ? t.estimate_value * WORK_DAY_MINUTES : null} dueDate={t.effective_due_date ?? t.due_date ?? t.dueDate ?? null} startDate={t.start_date ?? t.startDate ?? null} completedAt={null} halfDay={!!t.day_portion} overdueWaived={!!(t.overdue_waived ?? t.overdueWaived)} overdue={typeof t.is_overdue === 'boolean' ? t.is_overdue : null} />
            ) : (hasTimer || loggedMins > 0) ? (
              <WorkSessionTimer timerStartedAt={t.timerStartedAt ?? t.timer_started_at ?? null} totalLoggedMinutes={loggedMins} size="chip" />
            ) : null}
          </div>
        );
    }
  };

  if (isMobile) return <PhoneTaskRow t={t} canOpen={canOpen} selected={selected} canSelect={canSelect} onToggle={viewOnly ? undefined : onToggle} showOwner={!isSelf} extra={cell('time')} />;

  const titleText = <span className="break-words leading-snug">{t.title}</span>;
  return (
    <div
      data-task-row={t.id}
      className={`task-row grid items-center transition-colors hover:bg-[var(--surface-2)] ${selected ? '!bg-[var(--brand-soft)]' : ''}`}
      style={{ ['--task-cols' as any]: listTemplate(columns), borderTop: '1px solid var(--line)' }}
    >
      {viewOnly ? <span className="h-4 w-4 shrink-0" aria-hidden="true" /> : <input type="checkbox" checked={selected} disabled={!canSelect} onChange={onToggle} aria-label={`Select "${t.title}"`} className={`h-4 w-4 shrink-0 rounded ${canSelect ? 'cursor-pointer' : 'cursor-not-allowed opacity-20'}`} />}
      <div className="flex min-w-0 items-center gap-3">
        <span className={`tile tile-solid ${tileTone} ${compact ? '!h-7 !w-7 !rounded-lg' : '!h-9 !w-9 !rounded-xl'} shrink-0`}><StatusIcon className={compact ? 'h-4 w-4' : 'h-[1.05rem] w-[1.05rem]'} /></span>
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            {canOpen ? (
              <Link to={taskPath(t)} state={taskState(t)} onMouseEnter={() => prefetchTask(t.id)} className="font-bold hover:underline" style={{ color: 'var(--ink)' }}>{titleText}</Link>
            ) : (
              <span className="font-bold" style={{ color: 'var(--ink-2)' }}>{titleText}</span>
            )}
            {t.parent_task && !t.parent_task.is_group && (
              <Link to={taskPath({ id: t.parent_task.id, title: t.parent_task.title })} state={taskState(t.parent_task)} className="chip chip-wrap !py-0 !text-[10px] hover:underline" title="Part of a bigger task. Open the main task.">Part of {t.parent_task.title}</Link>
            )}
            {(t.subtask_count ?? 0) > 0 && <Link to={taskPath(t) + '#subtasks'} state={taskState(t)} className="chip !py-0 !text-[10px] hover:underline"><ListTree className="h-3 w-3" /> {t.subtask_done_count}/{t.subtask_count}</Link>}
            {(t.collaborators?.length ?? 0) > 1 && <span className="chip !py-0 !text-[10px]" title={`Shared with ${t.collaborators.map((c: any) => c.full_name).join(', ')}`}><Users className="h-3 w-3" /> {t.work_mode === 'group' ? 'Group project' : t.work_mode === 'relay' ? 'Collaborators' : ''} {t.collaborators.length}</span>}
            {t.group && <span className="chip !py-0 !text-[10px]">Group {t.group.done}/{t.group.total}</span>}
          </div>
          {onHoldNow && holdWhy && <HoldNote text={holdWhy} />}
          {!compact && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: 'var(--ink-3)' }}>
              <span className="font-semibold">{t.department?.name ?? '—'}</span>
              {/* the columns, folded into the line on narrow screens */}
              <span className="inline-flex flex-wrap items-center gap-1.5 xl:hidden">
                {t.status && <span className={`chip !text-[10px] ${statusTone}`}>{t.status.label}</span>}
                {prioLabel && <span className={`chip !text-[10px] ${prioTone}`}>{prioLabel}</span>}
                <span style={isLate ? { color: 'var(--t-coral)', fontWeight: 700 } : undefined}>{badge?.tone === 'late' ? badge.text : `${fmtDate(t.start_date ?? t.startDate ?? null)} to ${fmtDate(due)}`}</span>
                {finishedAt && <span>Finished {fmtDate(finishedAt)}</span>}
              </span>
            </div>
          )}
        </div>
      </div>
      {columns.map((k) => cell(k))}
    </div>
  );
}
