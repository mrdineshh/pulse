import { useViewOnly } from '../lib/permissions/useViewOnly';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { toast } from '../lib/toast/toast-store';

/** The Approve / Decline buttons for one request. Used only in the To answer list on the Settings page; the other place is the task or call itself. Approve / decline buttons for one request, with a short reason when declining. */
/** Not shown to a Viewer, who only looks. */
export function DecisionBar(props: { needsReason: boolean; run: (decision: 'approved' | 'rejected', reason?: string) => Promise<unknown>; onDone: () => void; approveLabel?: string; declineLabel?: string }) {
  return useViewOnly() ? null : <DecisionBarBody {...props} />;
}

function DecisionBarBody({ needsReason, run, onDone, approveLabel = 'Approve', declineLabel = 'Decline' }: { needsReason: boolean; run: (decision: 'approved' | 'rejected', reason?: string) => Promise<unknown>; onDone: () => void; approveLabel?: string; declineLabel?: string }) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: (d: 'approved' | 'rejected') => run(d, reason.trim() || undefined),
    onSuccess: (_r, d) => { toast.success(d === 'approved' ? 'Approved' : 'Declined'); onDone(); },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save the decision'),
  });
  return (
    <div className="space-y-2">
      {declining && <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={needsReason ? 'Reason (shown to them)' : 'Note (optional)'} className="neu-input !py-1 w-full text-xs" />}
      <div className="flex flex-wrap items-center gap-2">
        {!declining && <button type="button" disabled={m.isPending} onClick={() => m.mutate('approved')} className="btn-primary !py-1 !px-3 !text-xs gap-1 whitespace-nowrap"><Check className="w-3 h-3" /> {approveLabel}</button>}
        {declining ? (
          <>
            <button type="button" disabled={(needsReason && !reason.trim()) || m.isPending} onClick={() => m.mutate('rejected')} className="btn-neu !py-1 !px-3 !text-xs gap-1 whitespace-nowrap"><X className="w-3 h-3" /> {declineLabel}</button>
            <button type="button" onClick={() => setDeclining(false)} className="text-xs font-semibold" style={{ color: 'var(--text-faint)' }}>Back</button>
          </>
        ) : (
          <button type="button" onClick={() => setDeclining(true)} className="btn-neu !py-1 !px-3 !text-xs gap-1 whitespace-nowrap"><X className="w-3 h-3" /> {declineLabel}</button>
        )}
      </div>
    </div>
  );
}
