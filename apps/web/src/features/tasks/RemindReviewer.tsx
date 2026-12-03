import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BellRing } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';

/** "Remind them": tells whoever has to answer (review, approval, request) that this task is waiting. In-app and desktop only, never email. */
/** Not shown to a Viewer, who only looks. */
export function RemindReviewer(props: Parameters<typeof RemindReviewerBody>[0]) {
  return useViewOnly() ? null : <RemindReviewerBody {...props} />;
}

function RemindReviewerBody({ taskId }: { taskId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const send = useMutation({
    mutationFn: () => apiClient.tasks.nudge(taskId, note.trim() || undefined),
    onSuccess: (r) => {
      toast.success(`Reminder sent to ${r.reminded} ${r.reminded === 1 ? 'person' : 'people'} (in the app and as a desktop alert)`);
      setOpen(false);
      setNote('');
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'activity'] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not send the reminder'),
  });
  return (
    <div className="flex flex-col items-end gap-2">
      <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg border-2 border-amber-500 bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-amber-700 dark:text-amber-300  transition-all hover:bg-amber-50 dark:hover:bg-amber-950/30">
        <BellRing className="w-3.5 h-3.5" /> Remind the reviewer
      </button>
      {open && (
        <div className="w-72 space-y-2">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} className="neu-input w-full text-xs" placeholder="Optional message, e.g. client is waiting" />
          <div className="flex justify-end gap-2">
            <button type="button" className="text-xs font-semibold" style={{ color: 'var(--text-faint)' }} onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" disabled={send.isPending} onClick={() => send.mutate()} className="rounded-lg border-2 border-amber-500 bg-[var(--surface)] px-3 py-1 text-xs font-bold text-amber-700 dark:text-amber-300 disabled:opacity-50">Send reminder</button>
          </div>
          <p className="text-[10px] text-right" style={{ color: 'var(--text-faint)' }}>Sent in the app and as a desktop alert. No email.</p>
        </div>
      )}
    </div>
  );
}
