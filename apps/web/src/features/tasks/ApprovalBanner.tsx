import { useApprovalSteps, useDecideApprovalStep } from './hooks';
import { usePermission } from '../../lib/permissions/usePermission';
import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Popup, AttentionChip } from '../../components/ui/Popup';

/** A status change waiting for approval: a small button on the task page that opens a pop-up with the buttons to decide (docs/05-FEATURES.md §2.5). */
export function ApprovalBanner({ taskId }: { taskId: string }) {
  const { data: steps } = useApprovalSteps(taskId);
  const decide = useDecideApprovalStep(taskId);
  const canApprove = usePermission('approval.approve');
  const [open, setOpen] = useState(false);

  const pending = steps?.filter((s) => s.status === 'pending') ?? [];
  if (pending.length === 0) return null;

  return (
    <>
      <AttentionChip label="A status change waits for approval" tone="amber" icon={<ShieldCheck className="h-3.5 w-3.5" />} onClick={() => setOpen(true)} />
      {open && (
        <Popup title="A status change is waiting for approval" subtitle={canApprove ? 'Approve it or reject it.' : 'Waiting on someone with approval rights.'} icon={<ShieldCheck className="h-5 w-5" />} onClose={() => setOpen(false)}>
          {canApprove ? (
            <div className="flex flex-wrap justify-end gap-2">
              {pending.map((step) => (
                <div key={step.id} className="flex gap-2">
                  <button onClick={() => decide.mutate({ stepId: step.id, decision: 'rejected' })} disabled={decide.isPending} className="btn-neu">Reject</button>
                  <button onClick={() => decide.mutate({ stepId: step.id, decision: 'approved' })} disabled={decide.isPending} className="btn-primary">Approve</button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>You will be told as soon as it is decided.</p>
          )}
        </Popup>
      )}
    </>
  );
}
