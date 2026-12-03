import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Heart, Send } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';

/**
 * A manager, head or administrator appreciates the person for finishing this task. It is shown on the person's scorecard and as a count in the
 * team leaderboard (it never changes marks), and the person is told.
 */
export function AppreciateTask({ taskId, assigneeId, assigneeName }: { taskId: string; assigneeId: string; assigneeName?: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const give = useMutation({
    mutationFn: () => apiClient.recognition.give(assigneeId, message.trim(), taskId),
    onSuccess: () => {
      toast.success('Appreciation sent');
      setMessage('');
      setOpen(false);
      qc.invalidateQueries({ queryKey: ['recognition'] });
      qc.invalidateQueries({ queryKey: ['scorecards'] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not send it'),
  });
  return (
    <section className="neu-card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-extrabold" style={{ color: 'var(--text-primary)' }}>Appreciate this work</p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Thank {assigneeName ?? 'the owner'}. The team sees it on the Scorecard.</p>
        </div>
        {!open && <button type="button" onClick={() => setOpen(true)} className="btn-neu !py-1.5 !text-xs gap-1.5"><Heart className="h-3.5 w-3.5" /> Appreciate</button>}
      </div>
      {open && (
        <div className="space-y-2">
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} maxLength={300} className="neu-input w-full text-sm" placeholder="What did they do well?" />
          <div className="flex justify-end gap-2">
            <button type="button" className="text-xs font-semibold" style={{ color: 'var(--text-faint)' }} onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" disabled={give.isPending || message.trim().length < 3} onClick={() => give.mutate()} className="btn-primary !text-xs !py-1.5 gap-1.5 disabled:opacity-50"><Send className="h-3 w-3" /> Send appreciation</button>
          </div>
        </div>
      )}
    </section>
  );
}
