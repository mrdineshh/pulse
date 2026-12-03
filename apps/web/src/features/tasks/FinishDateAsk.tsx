import { useState } from 'react';
import { useCreateTaskActionRequest } from './hooks';

const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA');

type Task = { id: string; status?: { category?: string } | null; completed_at?: string | null; start_date?: string | null; due_date?: string | null; effective_due_date?: string | null; parent_task_id?: string | null };

/** Completed after its end date (the end date moved by any days on hold). A subtask is not judged by its own date. */
export function finishedLate(task: Task | undefined): boolean {
  const end = (task?.effective_due_date ?? task?.due_date)?.slice(0, 10);
  return !!task && !task.parent_task_id && task.status?.category === 'done' && !!task.completed_at && !!end && localDay(task.completed_at) > end;
}

/** The owner says which day the work was really finished; a manager approves it. */
export function FinishDateAsk({ task, onSent }: { task: Task; onSent: () => void }) {
  const send = useCreateTaskActionRequest();
  const end = (task.effective_due_date ?? task.due_date ?? '').slice(0, 10);
  const marked = task.completed_at ? localDay(task.completed_at) : '';
  const dayBefore = marked ? new Date(new Date(`${marked}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10) : '';
  const [day, setDay] = useState(end);
  const [note, setNote] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate({ taskId: task.id, actionType: 'finish_date', finishedOn: day, reason: note.trim() || undefined }, { onSuccess: onSent });
      }}
    >
      <label className="block">
        <span className="section-label">Finished on</span>
        <input type="date" required value={day} min={(task.start_date ?? '').slice(0, 10) || undefined} max={dayBefore} onChange={(e) => setDay(e.target.value)} className="neu-input w-full" />
      </label>
      <label className="block">
        <span className="section-label">Note (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="neu-input w-full" />
      </label>
      <div className="flex justify-end">
        <button type="submit" disabled={!day || send.isPending} className="btn-primary">Ask my manager</button>
      </div>
    </form>
  );
}
