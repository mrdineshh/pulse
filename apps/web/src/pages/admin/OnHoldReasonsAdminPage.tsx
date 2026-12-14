import { useEffect, useState } from 'react';
import { useOrganizationSettings, useUpdateOrganizationSettings } from '../../features/admin/hooks';
import { apiClient } from '../../lib/api-client/client';
import { SortTh, useTableSort, SortChips } from '../../components/SortableTable';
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

/** Admin-configurable On-Hold reasons (docs/10-OPEN-DECISIONS.md §H1) — picked by the assignee
 * whenever a task moves into a status flagged "requires a hold reason" (e.g. On Hold). */
export function OnHoldReasonsAdminPage() {
  const { data: org } = useOrganizationSettings();
  const updateOrg = useUpdateOrganizationSettings();
  const [reminderDays, setReminderDays] = useState('3');
  useEffect(() => {
    if (org) setReminderDays(String((org as any).on_hold_reminder_days ?? 3));
  }, [org]);
  const { data: reasons, isLoading } = useOnHoldReasonsAdmin();
  const { sorted: sortedReasons, sort } = useTableSort<any>(reasons, { label: (r) => r.label, active: (r) => r.is_active });
  const createReason = useCreateOnHoldReason();
  const toggleReason = useToggleOnHoldReason();
  const removeReason = useRemoveOnHoldReason();
  const updateLabel = useUpdateOnHoldReasonLabel();
  const [label, setLabel] = useState('');
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [editLabel, setEditLabel] = useState('');

  async function saveEdit(id: string) {
    if (!editLabel.trim()) return;
    await updateLabel.mutateAsync({ id, label: editLabel });
    setEditingId(undefined);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim()) return;
    await createReason.mutateAsync(label);
    setLabel('');
  }

  return (
    <div className="space-y-4">
      <div className="neu-card !p-5 space-y-4">
        <div className="space-y-1.5">
          <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>How On Hold works</p>
          <ul className="space-y-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            <li>On Hold asks for one of these reasons.</li>
            <li>On hold pauses the clock and is never counted as overdue.</li>
            <li>The days on hold earn no marks, not even by finishing early.</li>
            <li>The assignee and whoever assigned it are reminded to resume or close it.</li>
          </ul>
        </div>
        <div className="m-inline flex flex-wrap items-center gap-2.5 rounded-2xl px-4 py-3 self-start" style={{ background: 'var(--neu-card)' }}>
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Remind every</span>
          <input type="number" min={1} max={60} value={reminderDays} onChange={(e) => setReminderDays(e.target.value)} className="neu-input !w-20 !py-1.5 text-center" />
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>days</span>
          <button
            type="button"
            disabled={updateOrg.isPending || !Number(reminderDays)}
            onClick={() => updateOrg.mutate({ on_hold_reminder_days: Number(reminderDays) } as never)}
            className="btn-primary !py-1.5 !px-4 !text-xs disabled:opacity-50"
          >
            Save
          </button>
        </div>
      </div>

      <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2.5 rounded-2xl p-2.5" style={{ background: 'var(--neu-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-soft)' }}>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="New reason, e.g. Waiting for Legal"
          className="neu-input !rounded-full !border-transparent flex-1 min-w-[14rem]"
          style={{ background: 'var(--neu-card)' }}
        />
        <button type="submit" disabled={createReason.isPending || !label.trim()} className="btn-primary !py-2 !px-5 disabled:opacity-50">
          Add reason
        </button>
      </form>

      <div className="min-w-0">
        <SortChips sort={sort} className="sticky left-0 px-4 py-2" />
        <table className="m-fold neu-table">
          <thead>
            <tr>
              <SortTh label="Reason" sortKey="label" sort={sort} />
              <SortTh label="Status" sortKey="active" sort={sort} />
              <th></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={3}><ContentLoader compact /></td>
              </tr>
            )}
            {sortedReasons.map((r) => {
              const isEditing = editingId === r.id;
              return (
                <tr key={r.id}>
                  <td className="font-semibold break-words leading-snug" style={{ color: 'var(--text-primary)' }}>
                    {isEditing ? (
                      <input value={editLabel} onChange={(e) => setEditLabel(e.target.value)} autoFocus className="neu-input !py-1.5 w-full max-w-sm" />
                    ) : (
                      r.label
                    )}
                  </td>
                  <td>
                    <span className="badge" style={r.is_active ? { background: 'color-mix(in srgb, #3d5bff 14%, var(--surface))', color: 'var(--t-blue)' } : { background: 'color-mix(in srgb, #64748b 14%, var(--surface))', color: 'var(--ink-3)' }}>
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'currentColor' }} />
                      {r.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="text-right">
                    <div className="inline-flex justify-end gap-2">
                      {isEditing ? (
                        <>
                          <button onClick={() => saveEdit(r.id)} className="btn-primary !py-1 !px-3 !text-xs">Save</button>
                          <button onClick={() => setEditingId(undefined)} className="btn-neu !py-1 !px-3 !text-xs">Cancel</button>
                        </>
                      ) : (
                        <>
                          <button onClick={() => { setEditingId(r.id); setEditLabel(r.label); }} className="btn-neu !py-1 !px-3 !text-xs">Edit</button>
                          <button onClick={() => toggleReason.mutate({ id: r.id, isActive: !r.is_active })} className="btn-neu !py-1 !px-3 !text-xs">
                            {r.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            disabled={removeReason.isPending}
                            onClick={async () => {
                              if (await appConfirm({ title: `Delete “${r.label}”?`, message: 'If no task has used this reason it is deleted for good.', confirmLabel: 'Delete', variant: 'danger' })) {
                                removeReason.mutate(r.id);
                              }
                            }}
                            className="btn-neu !py-1 !px-3 !text-xs !text-red-500 disabled:opacity-50"
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
