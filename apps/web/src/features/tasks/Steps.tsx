import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bell, Check, Clock, Eye, Pause, Play } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { showOneTaskNoticeIfApplicable } from '../../lib/toast/one-task-notice';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { stageOf, type Stage } from '../../lib/utils/stage';
import { useClockIn, useClockOut, useWorkflowStatuses, useWorkflows } from './hooks';

type Move = 'start' | 'review' | 'done' | 'hold' | 'resume' | 'approve' | 'changes' | 'remind' | 'reopen';
const STEP: Record<Move, [string, typeof Check]> = { start: ['Start work', Play], review: ['Send for review', Eye], done: ['Mark completed', Check], hold: ['Put on hold', Pause], resume: ['Resume work', Play], approve: ['Approve', Check], changes: ['Send back', ArrowLeft], remind: ['Remind reviewer', Bell], reopen: ['Reopen', ArrowLeft] };

/** The next steps of the default workflow for this person, most likely first. */
export function movesFor(stage: Stage, who: { mine: boolean; manager: boolean; canReview: boolean }): Move[] {
  if (!who.mine && !who.manager) return [];
  const by: Record<Stage, Move[]> = {
    todo: ['start', 'review', 'done'], in_progress: ['review', 'done', 'hold'], on_hold: ['resume', 'done'], blocked: ['resume', 'done'],
    in_review: who.canReview ? ['approve', 'changes'] : who.mine ? ['remind', 'done'] : [],
    done: who.manager ? ['reopen'] : [], cancelled: ['reopen'],
  };
  return by[stage];
}

/**
 * The step buttons of a task, to sit inside a row or card of buttons. Starting and resuming happen at once; a move that needs a reason,
 * a date, a file or a decision is finished on the task page.
 */
export function Steps({ t, mine, manager, only }: { t: any; mine: boolean; manager: boolean; only?: number }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: workflows } = useWorkflows();
  const workflow = workflows?.find((w) => w.is_default) ?? workflows?.[0];
  const { data: statuses = [] } = useWorkflowStatuses(workflow?.id);
  const [busy, setBusy] = useState(false);
  if (!workflow || t.workflow_id !== workflow.id) return null;
  const all = statuses as any[];
  const work = all.find((s) => s.category === 'in_progress' && !s.is_review_status && !s.requires_hold_reason);
  const review = all.find((s) => s.is_review_status);
  const done = all.find((s) => s.category === 'done');
  const hold = all.find((s) => s.requires_hold_reason);
  const to: Partial<Record<Move, any>> = { start: work, resume: work, reopen: work, review, done, approve: done, hold };
  const canReview = !!t.can_review || (manager && !mine);
  const list = movesFor(stageOf(t.status), { mine, manager, canReview }).slice(0, only);

  const run = async (move: Move) => {
    const target = to[move];
    if (move !== 'start' && move !== 'resume') { navigate(taskPath(t), { state: target ? { ...taskState(t), moveTo: target.id } : taskState(t) }); return; }
    const go = () => apiClient.tasks.transition(t.id, target.id);
    const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['tasks'] }), qc.invalidateQueries({ queryKey: ['dashboards'] })]);
    setBusy(true);
    try { await go(); toast.success('Status changed'); }
    catch (err) { if (!showOneTaskNoticeIfApplicable(err, () => go().finally(refresh))) toast.error(err instanceof Error ? err.message : 'Could not change the status'); }
    finally { setBusy(false); void refresh(); }
  };

  return (
    <>
      {list.map((move) => {
        const [label, Icon] = STEP[move];
        return <button key={move} type="button" className="btn small" disabled={busy} onClick={() => void run(move)}><Icon className="i" />{move === 'review' && canReview ? 'Move to review' : label}</button>;
      })}
    </>
  );
}

/** Clock in or out, for a task counted in hours that is running and is the person's own. */
export function ClockButton({ t }: { t: any }) {
  const clockIn = useClockIn(t.id);
  const clockOut = useClockOut(t.id);
  if ((t.estimate_unit ?? t.estimateUnit) !== 'hours' || stageOf(t.status) !== 'in_progress') return null;
  const running = Boolean(t.timerStartedAt ?? t.timer_started_at);
  return (
    <button type="button" className="btn small" disabled={clockIn.isPending || clockOut.isPending} onClick={() => (running ? clockOut.mutate() : clockIn.mutate())}>
      <Clock className="i" />{running ? 'Clock out' : 'Clock in'}
    </button>
  );
}
