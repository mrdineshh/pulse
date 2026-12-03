import { useState } from 'react';
import { CornerDownRight, Unlink } from 'lucide-react';
import { NeuSelect } from '../../components/NeuSelect';
import { useTasks, useUpdateTask } from './hooks';

/** Admin only: put a main task inside another main task (it becomes a start/end-date subtask), or take a subtask back out. */
export function AdminMoveTask({ task }: { task: any }) {
  const update = useUpdateTask(task.id);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const isSubtask = !!task.parent_task_id;
  const { data } = useTasks(open && !isSubtask ? { assignee_id: task.assignee?.id ?? task.assignee_id, limit: '200' } : undefined);

  const options = ((data?.items ?? []) as any[])
    .filter((t) => t.id !== task.id && !t.parent_task_id && !t.is_group && !['done', 'cancelled'].includes(t.status?.category))
    .map((t) => ({ value: t.id, label: t.title }));

  const btn = 'inline-flex items-center gap-1.5 rounded-lg border-2 border-blue-600 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ink)]  transition-all disabled:opacity-50';

  if (isSubtask) {
    return (
      <button type="button" className={btn} disabled={update.isPending} onClick={() => update.mutate({ parent_task_id: null } as any)}>
        <Unlink className="w-3.5 h-3.5" /> Make a main task
      </button>
    );
  }
  return (
    <>
      <button type="button" className={btn} onClick={() => setOpen((v) => !v)}>
        <CornerDownRight className="w-3.5 h-3.5" /> Move inside a task
      </button>
      {open && (
        <div className="flex items-center gap-2">
          <div className="w-64"><NeuSelect compact value={target} onChange={setTarget} placeholder="Choose the main task…" options={options} style={{ width: '100%' }} /></div>
          <button type="button" className={btn} disabled={!target || update.isPending} onClick={() => update.mutate({ parent_task_id: target } as any, { onSuccess: () => { setOpen(false); setTarget(''); } })}>Move</button>
        </div>
      )}
    </>
  );
}
