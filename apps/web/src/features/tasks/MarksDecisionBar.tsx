import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';

/** Managers and heads: the two buttons that decide marks that are waiting, right on the task. */
export function MarksDecisionBar({ taskId, onlyRefuse = false }: { taskId: string; onlyRefuse?: boolean }) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const [refusing, setRefusing] = useState(onlyRefuse);
  const decide = useMutation({
    mutationFn: (decision: 'approved' | 'rejected') => apiClient.tasks.decideMarks(taskId, { decision, note: note.trim() || undefined }),
    onSuccess: (_d, decision) => {
      toast.success(decision === 'approved' ? 'Marks given: they are worked out by the usual rules' : 'No marks given');
      qc.invalidateQueries({ queryKey: ['marks-approvals'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['scorecards'] });
      qc.invalidateQueries({ queryKey: ['scorecard'] });
    },
    onError: (e) => { if (!(e instanceof Error && e.message === 'CANCELLED')) toast.error(e instanceof Error ? e.message : 'Could not save the decision'); },
  });
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={refusing ? 'Reason (shown to them)' : 'Note (optional)'} className="neu-input !py-1 text-xs min-w-[14rem] flex-1" />
      {!onlyRefuse && <button type="button" disabled={decide.isPending} onClick={() => decide.mutate('approved')} className="btn-primary !py-1.5 !px-3 !text-xs gap-1 whitespace-nowrap"><Check className="w-3.5 h-3.5" /> Give marks</button>}
      {refusing
        ? <button type="button" disabled={!note.trim() || decide.isPending} onClick={() => decide.mutate('rejected')} className="btn-neu !py-1.5 !px-3 !text-xs gap-1 whitespace-nowrap"><X className="w-3.5 h-3.5" /> No marks</button>
        : <button type="button" onClick={() => setRefusing(true)} className="btn-neu !py-1.5 !px-3 !text-xs gap-1 whitespace-nowrap"><X className="w-3.5 h-3.5" /> No marks</button>}
    </div>
  );
}
