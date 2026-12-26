import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { useTableSort } from '../../components/SortableTable';
import { Check, Plus } from 'lucide-react';
import { BannerActions, Empty, Tbl } from '../../components/ui/AdminKit';
import { Popup } from '../../components/ui/Popup';
import { appConfirm } from '../../components/ConfirmHost';
import { toast } from '../../lib/toast/toast-store';
import { apiClient } from '../../lib/api-client/client';
import {
  useAddStatus,
  useAddTransition,
  useCreateWorkflow,
  useRemoveStatus,
  useRemoveTransition,
  useUpdateStatus,
  useUpdateTransition,
  useUpdateWorkflow,
  useWorkflowStatusesAdmin,
  useWorkflowTransitionsAdmin,
  useWorkflowsAdmin,
} from '../../features/admin/hooks';

const CATEGORIES = ['todo', 'in_progress', 'done', 'cancelled'] as const;
const CATEGORY_NAME = { todo: 'To do', in_progress: 'In progress', done: 'Done', cancelled: 'Cancelled' } as const;

/** Workflow builder: each workflow's statuses and the moves allowed between them (docs/06-FRONTEND-WEB.md §6). */
export function WorkflowsAdminPage() {
  const { data: workflows } = useWorkflowsAdmin();
  const createWorkflow = useCreateWorkflow();
  const [name, setName] = useState('');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    await createWorkflow.mutateAsync({ name: name.trim() });
    setName('');
  }

  if (!workflows) return <ContentLoader />;

  return (
    <div className="stack">
      <BannerActions>
        <form className="row" onSubmit={create}>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="New workflow name" aria-label="New workflow name" />
          <button type="submit" className="btn" disabled={!name.trim() || createWorkflow.isPending}><Plus className="i w-4 h-4" />Create workflow</button>
        </form>
      </BannerActions>
      {workflows.length === 0 && <Empty title="No workflows yet">Create the first one above.</Empty>}
      {[...workflows].sort((a, b) => Number(b.is_default) - Number(a.is_default)).map((w) => <Workflow key={w.id} workflow={w} />)}
    </div>
  );
}

function Workflow({ workflow }: { workflow: { id: string; name: string; is_default: boolean } }) {
  const workflowId = workflow.id;
  const qc = useQueryClient();
  const { data: statuses } = useWorkflowStatusesAdmin(workflowId);
  const { data: transitions } = useWorkflowTransitionsAdmin(workflowId);
  const addStatus = useAddStatus(workflowId);
  const updateStatus = useUpdateStatus(workflowId);
  const removeStatus = useRemoveStatus(workflowId);
  const addTransition = useAddTransition(workflowId);
  const removeTransition = useRemoveTransition(workflowId);
  const updateTransition = useUpdateTransition(workflowId);
  const updateWorkflow = useUpdateWorkflow();
  const ordered = useMemo(() => [...((statuses ?? []) as any[])].sort((a, b) => a.display_order - b.display_order), [statuses]);
  const { sorted, sort } = useTableSort<any>(ordered, {
    label: (st) => st.label,
    category: (st) => st.category,
    hold: (st) => st.requires_hold_reason,
    start: (st) => st.requires_estimate_before_entry,
    review: (st) => st.is_review_status,
  });

  const [statusKey, setStatusKey] = useState('');
  const [statusLabel, setStatusLabel] = useState('');
  const [statusCategory, setStatusCategory] = useState<(typeof CATEGORIES)[number]>('todo');
  const [fromStatus, setFromStatus] = useState('');
  const [toStatus, setToStatus] = useState('');
  const [requiredPermission, setRequiredPermission] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);

  async function rename(e: React.FormEvent) {
    e.preventDefault();
    if (!renaming?.label.trim()) return;
    await updateStatus.mutateAsync({ id: renaming.id, data: { label: renaming.label } });
    setRenaming(null);
  }

  async function handleAddStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!statusKey.trim() || !statusLabel.trim()) return;
    await addStatus.mutateAsync({ key: statusKey, label: statusLabel, category: statusCategory, display_order: statuses?.length ?? 0 });
    setStatusKey('');
    setStatusLabel('');
  }

  async function handleAddTransition(e: React.FormEvent) {
    e.preventDefault();
    if (!fromStatus || !toStatus) return;
    await addTransition.mutateAsync({ from_status_id: fromStatus, to_status_id: toStatus, required_permission: requiredPermission || null });
    setRequiredPermission('');
  }

  async function saveOrder(ids: string[]) {
    // one question for the whole move; the saves that follow count as answered
    if (!(await appConfirm({ title: 'Change the workflow?', message: 'The new order of the stages is what everyone sees.', confirmLabel: 'Save the order' }))) return;
    await Promise.all(ids.map((id, i) => apiClient.workflows.updateStatus(id, { display_order: i })));
    await qc.invalidateQueries({ queryKey: ['workflows', workflowId, 'statuses'] });
    toast.success('Order saved');
  }

  const labelOf = (id: string) => ordered.find((s) => s.id === id)?.label ?? id;
  const orphans = ordered.length > 1 && transitions ? ordered.filter((s) => !transitions.some((t) => t.to_status_id === s.id || t.from_status_id === s.id)) : [];
  const flag = (st: any, key: 'requires_hold_reason' | 'requires_estimate_before_entry' | 'is_review_status', name: string) => (
    <label className="check"><input type="checkbox" checked={Boolean(st[key])} onChange={(e) => updateStatus.mutate({ id: st.id, data: { [key]: e.target.checked } })} /><span className="sr">{st.label}: {name}</span></label>
  );

  return (
    <>
      <section className="card">
        <header>
          <h2 className="row">{workflow.name}{workflow.is_default ? ' (default)' : ''}</h2>
          {!workflow.is_default && (
            <button type="button" className="btn small" disabled={updateWorkflow.isPending} title="New tasks use the default workflow unless their department has its own" onClick={() => updateWorkflow.mutate({ id: workflowId, data: { is_default: true } })}><Check className="i w-4 h-4" />Make default</button>
          )}
        </header>
        {orphans.length > 0 && <p className="small muted">No move leads into or out of {orphans.map((s) => s.label).join(', ')}. Add one under Allowed moves.</p>}
        {!statuses ? <ContentLoader compact /> : (
          <Tbl<any>
            rows={sorted}
            rowKey={(s) => s.id}
            sort={sort}
            onReorder={saveOrder}
            none="No statuses yet."
            cols={[
              { label: 'Status', k: 'label', cell: (s) => <><span className="dot" style={{ background: s.color }} /> <b>{s.label}</b></> },
              { label: 'Category', k: 'category', cell: (s) => (
                <select className="field" aria-label={`${s.label}: category`} value={s.category} onChange={(e) => updateStatus.mutate({ id: s.id, data: { category: e.target.value } })}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_NAME[c]}</option>)}
                </select>
              ) },
              { label: 'Needs reason', k: 'hold', cell: (s) => flag(s, 'requires_hold_reason', 'needs a reason') },
              { label: 'Starts work', k: 'start', cell: (s) => flag(s, 'requires_estimate_before_entry', 'starts work') },
              { label: 'Review gate', k: 'review', cell: (s) => flag(s, 'is_review_status', 'review gate') },
              { label: '', cell: (s) => (
                <span className="row">
                  <button type="button" className="btn small" onClick={() => setRenaming({ id: s.id, label: s.label })}>Rename</button>
                  <button type="button" className="btn small danger" onClick={async () => { if (await appConfirm({ title: `Delete the status ${s.label}?`, message: 'A status that still holds tasks cannot be deleted.', confirmLabel: 'Delete', variant: 'danger' })) removeStatus.mutate(s.id); }}>Delete</button>
                </span>
              ) },
            ]}
          />
        )}
      </section>

      <section className="card">
        <header><h2 className="row">Add a status</h2><button type="submit" form={`status-${workflowId}`} className="btn small" disabled={!statusKey.trim() || !statusLabel.trim() || addStatus.isPending}><Plus className="i w-4 h-4" />Add status</button></header>
        <form id={`status-${workflowId}`} onSubmit={handleAddStatus}>
          <div className="formgrid">
            <label className="stack" style={{ gap: 6 }}><b className="small">Key</b><input className="field" value={statusKey} onChange={(e) => setStatusKey(e.target.value)} placeholder="key" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Label</b><input className="field" value={statusLabel} onChange={(e) => setStatusLabel(e.target.value)} placeholder="Label" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Group</b>
              <select className="field" value={statusCategory} onChange={(e) => setStatusCategory(e.target.value as typeof statusCategory)}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_NAME[c]}</option>)}
              </select>
            </label>
          </div>
        </form>
      </section>

      <section className="card">
        <header><h2 className="row">Allowed moves</h2><button type="submit" form={`move-${workflowId}`} className="btn small" disabled={!fromStatus || !toStatus || addTransition.isPending}><Plus className="i w-4 h-4" />Add move</button></header>
        <div className="row">
          {(transitions ?? []).map((t) => (
            <span key={t.id} data-note={t.id} className="row" style={{ flexWrap: 'nowrap' }}>
              <button type="button" className="chip holds" title="Press and hold to remove this move" onClick={() => removeTransition.mutate(t.id)}>
                {labelOf(t.from_status_id)} to {labelOf(t.to_status_id)}{t.required_permission ? ` · needs ${t.required_permission}` : ''} ×
              </button>
              <label className="check" title="This move needs approval">
                <input type="checkbox" checked={Boolean(t.requires_approval)} onChange={(e) => updateTransition.mutate({ id: t.id, data: { requires_approval: e.target.checked } })} />
                <span className="small muted">approval</span>
              </label>
            </span>
          ))}
        </div>
        <form id={`move-${workflowId}`} onSubmit={handleAddTransition}>
          <div className="formgrid" style={{ marginTop: 12 }}>
            {([['From', fromStatus, setFromStatus], ['To', toStatus, setToStatus]] as const).map(([name, value, set]) => (
              <label key={name} className="stack" style={{ gap: 6 }}><b className="small">{name}</b>
                <select className="field" value={value} onChange={(e) => set(e.target.value)}>
                  <option value="">Choose…</option>
                  {ordered.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
            ))}
            <label className="stack" style={{ gap: 6 }}><b className="small">Required permission (optional)</b><input className="field" value={requiredPermission} onChange={(e) => setRequiredPermission(e.target.value)} /></label>
          </div>
        </form>
      </section>

      {renaming && (
        <Popup title="Rename status" onClose={() => setRenaming(null)}>
          <form className="stack" onSubmit={rename}>
            <label className="stack" style={{ gap: 6 }}><b className="small">Label</b><input autoFocus className="field" value={renaming.label} onChange={(e) => setRenaming({ ...renaming, label: e.target.value })} /></label>
            <button type="submit" className="btn primary" disabled={!renaming.label.trim() || updateStatus.isPending}>Save</button>
          </form>
        </Popup>
      )}
    </>
  );
}
