import { useState } from 'react';
import { Plus, Check, X } from 'lucide-react';
import { Tbl } from '../../components/ui/AdminKit';
import { Popup } from '../../components/ui/Popup';
import { apiClient } from '../../lib/api-client/client';
import { useTableSort } from '../../components/SortableTable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appConfirm } from '../../components/ConfirmHost';
import { toast } from '../../lib/toast/toast-store';
import { ContentLoader } from '../../components/ui/ContentLoader';

function useOnHoldReasonsAdmin() {
  return useQuery({ queryKey: ['on-hold-reasons'], queryFn: () => apiClient.onHoldReasons.list() });
}
function useCreateOnHoldReason() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (label: string) => apiClient.onHoldReasons.create(label),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['on-hold-reasons'] }),
  });
}
function useToggleOnHoldReason() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => apiClient.onHoldReasons.update(id, { is_active: isActive }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['on-hold-reasons'] }),
  });
}
function useRemoveOnHoldReason() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.onHoldReasons.remove(id),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['on-hold-reasons'] });
      toast.success(res.mode === 'deleted' ? 'Reason deleted' : `Reason switched off, because ${res.used_by_tasks ?? 'some'} task(s) used it. They keep its wording.`);
    },
  });
}
function useUpdateOnHoldReasonLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, label }: { id: string; label: string }) => apiClient.onHoldReasons.update(id, { label }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['on-hold-reasons'] }),
  });
}

/** Admin-configurable On-Hold reasons — picked by the assignee
 * whenever a task moves into a status flagged "requires a hold reason" (e.g. On Hold). */
export function OnHoldReasonsAdminPage() {
  const { data: reasons, isLoading } = useOnHoldReasonsAdmin();
  const { sorted: sortedReasons, sort } = useTableSort<any>(reasons, { label: (r) => r.label, active: (r) => r.is_active });
  const createReason = useCreateOnHoldReason();
  const toggleReason = useToggleOnHoldReason();
  const removeReason = useRemoveOnHoldReason();
  const updateLabel = useUpdateOnHoldReasonLabel();
  // id '' is a new reason
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!editing?.label.trim()) return;
    if (editing.id) await updateLabel.mutateAsync({ id: editing.id, label: editing.label });
    else await createReason.mutateAsync(editing.label);
    setEditing(null);
  }

  return (
    <section className="card">
      <header>
        <h2 className="row">On-hold reasons</h2>
        <button type="button" className="btn small" onClick={() => setEditing({ id: '', label: '' })}><Plus className="i w-4 h-4" />Add reason</button>
      </header>
      <p className="small muted">On Hold asks for one of these. It pauses the clock and is never counted as overdue; the days on hold earn no marks, not even by finishing early. The assignee and whoever assigned it are reminded to resume or close it.</p>
      {isLoading ? <ContentLoader compact /> : (
        <Tbl<any>
          rows={sortedReasons}
          rowKey={(r) => r.id}
          sort={sort}
          none="No reasons yet."
          cols={[
            { label: 'Reason', k: 'label', cell: (r) => r.label },
            { label: 'Active', k: 'active', cell: (r) => (
              <label className="check"><input type="checkbox" checked={Boolean(r.is_active)} onChange={() => toggleReason.mutate({ id: r.id, isActive: !r.is_active })} /><span className="sr">{r.label} is active</span></label>
            ) },
            { label: '', cell: (r) => (
              <span className="row">
                <button type="button" className="btn small" onClick={() => setEditing({ id: r.id, label: r.label })}><Check className="i w-4 h-4" />Rename</button>
                <button type="button" className="btn small" onClick={() => toggleReason.mutate({ id: r.id, isActive: !r.is_active })}>{r.is_active ? <X className="i w-4 h-4" /> : <Check className="i w-4 h-4" />}{r.is_active ? 'Turn off' : 'Turn on'}</button>
                <button type="button" className="btn small danger" disabled={removeReason.isPending} onClick={async () => { if (await appConfirm({ title: `Delete “${r.label}”?`, message: 'If no task has used this reason it is deleted for good.', confirmLabel: 'Delete', variant: 'danger' })) removeReason.mutate(r.id); }}><X className="i w-4 h-4" />Delete</button>
              </span>
            ) },
          ]}
        />
      )}
      {editing && (
        <Popup title={editing.id ? 'Rename reason' : 'Add reason'} onClose={() => setEditing(null)}>
          <form className="stack" onSubmit={save}>
            <label className="stack" style={{ gap: 6 }}><b className="small">Reason</b><input autoFocus className="field" value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} placeholder="e.g. Waiting for Legal" /></label>
            <button type="submit" className="btn primary" disabled={!editing.label.trim() || createReason.isPending || updateLabel.isPending}>{editing.id ? 'Save' : 'Add reason'}</button>
          </form>
        </Popup>
      )}
    </section>
  );
}
