import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { fmtYmd } from '../../lib/utils/dates';
import { useTask } from './hooks';
import { PAST_ENTRY_WINDOW_DAYS } from './backdate';

const ymd = (iso?: string | null) => (iso ? String(iso).slice(0, 10) : '');
const dayBefore = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const dayAfter = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Anyone on a task can ask for a later end date (more time) or an earlier start date. Up to 2 working days back the start date can be changed
 * without asking (Change my dates); anything further back, and every later end date beyond what a person may add alone, is decided by a manager.
 * The request is saved and reaches the manager and the Admins in the app; when it is approved the dates are changed for the task.
 */
export function AskMoreTime({ task, onDone }: { task: any; onDone: () => void }) {
  const qc = useQueryClient();
  const start = ymd(task.start_date);
  const end = ymd(task.effective_due_date ?? task.due_date);
  const { data: parent } = useTask(task.parent_task_id);
  const parentEnd = ymd((parent as any)?.effective_due_date ?? (parent as any)?.due_date);
  const [newEnd, setNewEnd] = useState('');
  const [newStart, setNewStart] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const send = useMutation({
    mutationFn: () => apiClient.tasks.requestChange(task.id, { note: reason.trim(), due_date: newEnd || undefined, start_date: newStart || undefined }),
    onSuccess: () => {
      toast.success('Request sent to your manager and the Admins');
      for (const key of ['request-reminders', 'change-requests']) qc.invalidateQueries({ queryKey: [key] });
      qc.invalidateQueries({ queryKey: ['tasks', task.id, 'activity'] });
      onDone();
    },
    onError: (e) => setError(e instanceof Error ? e.message : 'Could not send the request'),
  });

  const ready = (!!newEnd || !!newStart) && reason.trim().length >= 5;

  return (
    <div className="space-y-4" onClick={(e) => e.stopPropagation()}>
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
        Ask your manager for more time or an earlier start. They decide, and the dates change as soon as they approve.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="section-label">New end date{end ? ` (now ${fmtYmd(end)})` : ''}</label>
          <NeuDatePicker value={newEnd} onChange={setNewEnd} min={end ? dayAfter(end) : undefined} max={parentEnd || undefined} placeholder="Leave empty to keep it" style={{ width: '100%' }} />
        </div>
        <div>
          <label className="section-label">Earlier start date{start ? ` (now ${fmtYmd(start)})` : ''}</label>
          <NeuDatePicker value={newStart} onChange={setNewStart} max={start ? dayBefore(start) : undefined} placeholder="Leave empty to keep it" style={{ width: '100%' }} />
        </div>
      </div>
      <div>
        <label className="section-label">Why do you need it? *</label>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} className="neu-input w-full text-sm" placeholder="For example: the customer asked for more, or I could not start earlier" />
      </div>
      <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
        Up to {PAST_ENTRY_WINDOW_DAYS} working days back you can move the start date yourself, with Change my dates. Anything earlier is decided here.
        {parentEnd ? ` The end date cannot be later than the main task's (${fmtYmd(parentEnd)}).` : ''}
      </p>
      {error && <p className="text-xs font-semibold" style={{ color: 'var(--t-coral)' }}>{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-neu !py-1.5 !text-xs" onClick={onDone}>Cancel</button>
        <button type="button" disabled={!ready || send.isPending} onClick={() => { setError(''); send.mutate(); }} className="btn-primary !py-1.5 !text-xs gap-1.5 disabled:opacity-50">
          <Send className="h-3.5 w-3.5" /> {send.isPending ? 'Sending…' : 'Send request'}
        </button>
      </div>
    </div>
  );
}
