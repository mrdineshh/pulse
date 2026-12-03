import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ListChecks, PauseCircle, Undo2 } from 'lucide-react';
import { useOneTaskNoticeStore, showOneTaskNoticeIfApplicable } from '../lib/toast/one-task-notice';
import { taskPath, taskState } from '../lib/utils/taskPath';
import { apiClient } from '../lib/api-client/client';
import { queryClient } from '../app/queryClient';
import { toast } from '../lib/toast/toast-store';
import { HoldReasonFields, useHoldReasonForm } from './HoldDialog';
import { Portal } from '../components/ui/Portal';

const overlay = { background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(6px)' } as const;

/** "A task that has started cannot go back to To Do" — explains what to do instead. */
function ReturnToTodoDialog() {
  const notice = useOneTaskNoticeStore((s) => s.returnToTodo);
  const close = useOneTaskNoticeStore((s) => s.closeReturnToTodo);
  useEffect(() => {
    if (!notice) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [notice, close]);
  if (!notice) return null;
  return (
    <Portal><div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 animate-fade-in" style={overlay} onClick={(e) => { if (e.target === e.currentTarget) close(); }} role="dialog" aria-modal="true" aria-labelledby="no-todo-title">
      <div className="neu-card w-full max-w-md space-y-4 animate-pop-in">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: 'color-mix(in srgb, #3d5bff 14%, var(--surface))', color: 'var(--t-blue)' }}><Undo2 className="h-5 w-5" /></span>
          <div className="min-w-0">
            <h2 id="no-todo-title" className="text-base font-extrabold" style={{ color: 'var(--text-primary)' }}>A started task cannot go back to To Do</h2>
            <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>A started task cannot go back to To Do.</p>
          </div>
        </div>
        <div className="rounded-2xl p-3.5 text-xs leading-relaxed" style={{ background: 'var(--neu-card)', color: 'var(--text-muted)' }}>
          <p className="font-bold" style={{ color: 'var(--text-primary)' }}>What you can do instead</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            <li><strong>Pause it:</strong> put it on hold with a reason, and resume when you are ready.</li>
            <li><strong>Need it redone or re-planned?</strong> Send it for review. Your manager can send it back to To Do from there.</li>
          </ul>
        </div>
        <div className="flex justify-end"><button type="button" className="btn-primary" onClick={close}>Got it</button></div>
      </div>
    </div></Portal>
  );
}

/** Pop-up explaining why a second task cannot be started, with a one-step way to put the other task on hold. Mounted once in the app shell. */
export function OneTaskAtATimeDialog() {
  const notice = useOneTaskNoticeStore((s) => s.notice);
  const close = useOneTaskNoticeStore((s) => s.close);
  const navigate = useNavigate();
  const form = useHoldReasonForm();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!notice) return;
    form.reset();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice, close]);

  if (!notice) {
    return <ReturnToTodoDialog />;
  }
  const who = notice.assigneeIsYou ? 'You' : notice.assigneeName ?? 'The assignee';
  const verb = notice.assigneeIsYou ? 'have' : 'has';
  const canHold = notice.holdTargets.length > 0;

  async function holdAndStart() {
    if (!notice || notice.holdTargets.length === 0 || !form.valid) return;
    setBusy(true);
    try {
      // a task and its subtasks are one piece of work: pause everything running in it
      for (const t of notice.holdTargets) await apiClient.tasks.transition(t.task_id, t.hold_status_id, form.reasonId, form.note.trim());
      close();
      if (notice.retry) {
        try {
          await notice.retry();
          toast.success(`“${notice.otherTask.title}” is on hold and this task is now in progress.`);
        } catch (err) {
          // e.g. a second task was also running: the pop-up comes back for that one
          if (!showOneTaskNoticeIfApplicable(err, notice.retry)) toast.error(err instanceof Error ? err.message : 'Could not start the task');
        }
      } else {
        toast.success(`“${notice.otherTask.title}” is on hold. You can start the other task now.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not put the task on hold');
    } finally {
      setBusy(false);
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['dashboards'] });
    }
  }

  return (
    <>
      <Portal><div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 animate-fade-in" style={overlay} onClick={(e) => { if (e.target === e.currentTarget && !busy) close(); }} role="dialog" aria-modal="true" aria-labelledby="one-task-title">
        <div className="neu-card w-full max-w-md space-y-4 animate-pop-in">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: 'color-mix(in srgb, #3d5bff 14%, var(--surface))', color: 'var(--t-blue)' }}>
              <ListChecks className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 id="one-task-title" className="text-base font-extrabold" style={{ color: 'var(--text-primary)' }}>One task in progress at a time</h2>
              <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
                {who} {verb} <strong style={{ color: 'var(--text-primary)' }}>“{notice.otherTask.title}”</strong> in progress already, so this task cannot be started yet.
              </p>
            </div>
          </div>

          <div className="rounded-2xl p-3.5 text-xs leading-relaxed" style={{ background: 'var(--neu-card)', color: 'var(--text-muted)' }}>
            <p className="font-bold" style={{ color: 'var(--text-primary)' }}>Why?</p>
            <p className="mt-1">
              Keep one task in progress at a time, so every hour is counted once.
            </p>
          </div>

          {canHold ? (
            <div className="space-y-2.5">
              <p className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--text-primary)' }}><PauseCircle className="h-4 w-4 text-amber-600" /> Put “{notice.otherTask.title}” on hold and start this one</p>
              <HoldReasonFields reasonId={form.reasonId} note={form.note} onReason={form.setReasonId} onNote={form.setNote} />
              {form.needsNote && <p className="text-xs font-semibold" style={{ color: 'var(--t-blue)' }}>Please say what it is waiting on: “Other” needs an explanation.</p>}
            </div>
          ) : (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>To start this one, finish the other task, send it for review or put it on hold first.</p>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-neu" disabled={busy} onClick={close}>Cancel</button>
            <button type="button" className="btn-neu" disabled={busy} onClick={() => { close(); navigate(taskPath(notice.otherTask), { state: taskState(notice.otherTask) }); }}>Open that task</button>
            {canHold && (
              <button type="button" className="btn-primary disabled:opacity-50" disabled={!form.valid || busy} onClick={holdAndStart}>
                {busy ? 'Working…' : 'Put it on hold & start this task'}
              </button>
            )}
          </div>
        </div>
      </div></Portal>
      <ReturnToTodoDialog />
    </>
  );
}
