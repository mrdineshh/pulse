import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { useTableSort } from '../../components/SortableTable';
import {
  useCreatePriority,
  useDeletePriority,
  usePrioritiesAdmin,
  useUpdatePriority,
  useCreateCustomField,
  useCustomFieldsAdmin,
  useDeleteCustomField,
  useDepartmentsAdmin,
  useUpdateCustomField,
} from '../../features/admin/hooks';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { Tbl } from '../../components/ui/AdminKit';
import { Popup } from '../../components/ui/Popup';
import { appConfirm } from '../../components/ConfirmHost';
import { toast } from '../../lib/toast/toast-store';
import { apiClient } from '../../lib/api-client/client';

const FIELD_TYPES = ['text', 'number', 'date', 'boolean', 'select', 'multi_select', 'user_reference'] as const;
const TYPE_NAME = { text: 'Text', number: 'Number', date: 'Date', boolean: 'Checkbox', select: 'Select', multi_select: 'Multi select', user_reference: 'Person' } as const;

export function PrioritiesAdminPage() {
  const qc = useQueryClient();
  // ── Priorities State & Mutations ──
  const { data: priorities } = usePrioritiesAdmin();
  const { sorted: sortedPriorities, sort: prioritySort } = useTableSort<any>(priorities, {
    label: (p) => p.label,
    key: (p) => p.key,
    order: (p) => p.display_order,
    default: (p) => p.is_default,
  });
  const createPriority = useCreatePriority();
  const updatePriority = useUpdatePriority();
  const deletePriority = useDeletePriority();

  const [priorityKey, setPriorityKey] = useState('');
  const [priorityLabel, setPriorityLabel] = useState('');
  const [priorityColor, setPriorityColor] = useState('#3b82f6');

  const [editingPriorityId, setEditingPriorityId] = useState<string | undefined>(undefined);
  const [editPriorityLabel, setEditPriorityLabel] = useState('');
  const [editPriorityColor, setEditPriorityColor] = useState('#3b82f6');

  function startEditPriority(p: { id: string; label: string; color: string | null }) {
    setEditingPriorityId(p.id);
    setEditPriorityLabel(p.label);
    setEditPriorityColor(p.color ?? '#3b82f6');
  }

  async function saveEditPriority(id: string) {
    if (!editPriorityLabel.trim()) return;
    await updatePriority.mutateAsync({ id, data: { label: editPriorityLabel, color: editPriorityColor } });
    setEditingPriorityId(undefined);
  }

  async function handleCreatePriority(e: React.FormEvent) {
    e.preventDefault();
    if (!priorityKey.trim() || !priorityLabel.trim()) return;
    await createPriority.mutateAsync({
      key: priorityKey,
      label: priorityLabel,
      color: priorityColor,
      display_order: priorities?.length ?? 0,
      department_id: null,
      is_default: false,
    });
    setPriorityKey('');
    setPriorityLabel('');
  }

  // ── Custom Fields State & Mutations ──
  const { data: departments } = useDepartmentsAdmin();
  const [departmentId, setDepartmentId] = useState('');
  const { data: fields } = useCustomFieldsAdmin(departmentId || 'org');
  const { sorted: sortedFields, sort: fieldSort } = useTableSort<any>(fields, {
    order: (f) => f.display_order,
    key: (f) => f.key,
    label: (f) => f.label,
    type: (f) => f.field_type,
    required: (f) => f.is_required,
  });
  const createField = useCreateCustomField();
  const updateField = useUpdateCustomField();
  const deleteField = useDeleteCustomField();

  const [fieldKey, setFieldKey] = useState('');
  const [fieldLabel, setFieldLabel] = useState('');
  const [fieldType, setFieldType] = useState<(typeof FIELD_TYPES)[number]>('text');
  const [options, setOptions] = useState('');
  const [required, setRequired] = useState(false);

  const [editingFieldId, setEditingFieldId] = useState<string | undefined>(undefined);
  const [editFieldLabel, setEditFieldLabel] = useState('');
  const [editFieldOptions, setEditFieldOptions] = useState('');
  const [editFieldRequired, setEditFieldRequired] = useState(false);
  const editingField = (fields as any[] | undefined)?.find((f) => f.id === editingFieldId);

  function startEditField(f: { id: string; label: string; options: string[] | null; is_required: boolean }) {
    setEditingFieldId(f.id);
    setEditFieldLabel(f.label);
    setEditFieldOptions((f.options ?? []).join(', '));
    setEditFieldRequired(f.is_required);
  }

  async function saveEditField(f: { id: string; field_type: string }) {
    if (!editFieldLabel.trim()) return;
    await updateField.mutateAsync({
      id: f.id,
      data: {
        label: editFieldLabel,
        options: ['select', 'multi_select'].includes(f.field_type) ? editFieldOptions.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        is_required: editFieldRequired,
      },
    });
    setEditingFieldId(undefined);
  }

  async function handleCreateField(e: React.FormEvent) {
    e.preventDefault();
    if (!fieldKey.trim() || !fieldLabel.trim()) return;
    await createField.mutateAsync({
      department_id: departmentId || null,
      key: fieldKey,
      label: fieldLabel,
      field_type: fieldType,
      options: ['select', 'multi_select'].includes(fieldType) ? options.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      is_required: required,
      display_order: fields?.length ?? 0,
    });
    setFieldKey('');
    setFieldLabel('');
    setOptions('');
    setRequired(false);
  }

  async function handleMoveField(index: number, direction: 'up' | 'down') {
    if (!fields) return;
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= fields.length) return;

    const currentField = fields[index];
    const targetField = fields[targetIndex];

    const currentOrder = currentField.display_order ?? index;
    const targetOrder = targetField.display_order ?? targetIndex;

    // one question for the swap, not one for each of its two saves
    if (!(await appConfirm({ title: 'Move this field?', message: 'It changes the task form for everyone.', confirmLabel: 'Move it' }))) return;
    await Promise.all([
      updateField.mutateAsync({ id: currentField.id, data: { display_order: targetOrder } }),
      updateField.mutateAsync({ id: targetField.id, data: { display_order: currentOrder } }),
    ]);
  }

  async function savePriorityOrder(ids: string[]) {
    // one question for the whole move; the saves that follow count as answered
    if (!(await appConfirm({ title: 'Save the new order?', message: 'It changes the order for everyone who picks priorities.', confirmLabel: 'Save the order' }))) return;
    await Promise.all(ids.map((id, i) => apiClient.priorities.update(id, { display_order: i })));
    await qc.invalidateQueries({ queryKey: ['priorities-admin'] });
    toast.success('Order saved');
  }

  const asks = async (title: string, run: () => void) => { if (await appConfirm({ title, message: 'This cannot be undone.', confirmLabel: 'Remove', variant: 'danger' })) run(); };

  return (
    <div className="stack">
      <section className="card">
        <header><h2 className="row">Task priorities</h2></header>
        {!priorities ? <ContentLoader compact /> : (
          <Tbl<any>
            rows={sortedPriorities}
            rowKey={(p) => p.id}
            sort={prioritySort}
            onReorder={savePriorityOrder}
            none="No priorities configured."
            cols={[
              { label: 'Priority', k: 'label', cell: (p) => <><span className="dot" style={{ background: p.color }} /> <b>{p.label}</b></> },
              { label: 'Key', k: 'key', cell: (p) => p.key ?? '–' },
              { label: 'Order', k: 'order', cell: (p) => p.display_order },
              { label: 'Default', k: 'default', cell: (p) => (
                <label className="check"><input type="checkbox" checked={Boolean(p.is_default)} onChange={() => updatePriority.mutate({ id: p.id, data: { is_default: !p.is_default } })} /><span className="sr">{p.label} is the default</span></label>
              ) },
              { label: '', cell: (p) => (
                <span className="row">
                  {!p.is_default && <button type="button" className="btn small" onClick={() => updatePriority.mutate({ id: p.id, data: { is_default: true } })}>Set default</button>}
                  <button type="button" className="btn small" onClick={() => startEditPriority(p)}>Edit</button>
                  <button type="button" className="btn small danger" onClick={() => asks(`Remove the priority ${p.label}?`, () => deletePriority.mutate(p.id))}>Remove</button>
                </span>
              ) },
            ]}
          />
        )}
      </section>

      <section className="card">
        <header><h2 className="row">Add a priority</h2><button type="submit" form="add-priority" className="btn small" disabled={createPriority.isPending || !priorityKey.trim() || !priorityLabel.trim()}><Plus className="i w-4 h-4" />Add priority</button></header>
        <form id="add-priority" onSubmit={handleCreatePriority}>
          <div className="formgrid">
            <label className="stack" style={{ gap: 6 }}><b className="small">Key</b><input className="field" value={priorityKey} onChange={(e) => setPriorityKey(e.target.value)} placeholder="key (e.g. urgent)" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Label</b><input className="field" value={priorityLabel} onChange={(e) => setPriorityLabel(e.target.value)} placeholder="Label (e.g. Urgent)" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Colour</b><input className="field" type="color" value={priorityColor} onChange={(e) => setPriorityColor(e.target.value)} /></label>
          </div>
        </form>
      </section>

      <section className="card">
        <header><h2 className="row">Custom fields</h2></header>
        <Tbl<any>
          rows={sortedFields}
          rowKey={(f) => f.id}
          sort={fieldSort}
          none="No custom fields yet."
          cols={[
            { label: 'Field', k: 'label', cell: (f) => <><b>{f.label}</b> <span className="small muted">{f.key}</span></> },
            { label: 'Type', k: 'type', cell: (f) => TYPE_NAME[f.field_type as keyof typeof TYPE_NAME] ?? f.field_type },
            { label: 'Required', k: 'required', cell: (f) => (
              <label className="check"><input type="checkbox" checked={Boolean(f.is_required)} disabled={updateField.isPending} onChange={() => updateField.mutate({ id: f.id, data: { is_required: !f.is_required } })} /><span className="sr">{f.label} is required</span></label>
            ) },
            { label: '', cell: (f) => {
              // Reordering always works on the saved order, whatever column the table is sorted by.
              const idx = (fields ?? []).findIndex((x: any) => x.id === f.id);
              return (
                <span className="row">
                  <button type="button" className="btn small" title="Move up" aria-label={`Move ${f.label} up`} onClick={() => handleMoveField(idx, 'up')} disabled={idx === 0 || updateField.isPending}><ArrowUp className="i w-4 h-4" /></button>
                  <button type="button" className="btn small" title="Move down" aria-label={`Move ${f.label} down`} onClick={() => handleMoveField(idx, 'down')} disabled={idx === (fields ?? []).length - 1 || updateField.isPending}><ArrowDown className="i w-4 h-4" /></button>
                  <button type="button" className="btn small" onClick={() => startEditField(f)}>Edit</button>
                  <button type="button" className="btn small danger" onClick={() => asks(`Remove the field ${f.label}?`, () => deleteField.mutate(f.id))}>Remove</button>
                </span>
              );
            } },
          ]}
        />
      </section>

      <section className="card">
        <header><h2 className="row">Add a field</h2><button type="submit" form="add-field" className="btn small" disabled={createField.isPending || !fieldKey.trim() || !fieldLabel.trim()}><Plus className="i w-4 h-4" />Add field</button></header>
        <form id="add-field" className="stack" onSubmit={handleCreateField}>
          <div className="formgrid">
            <label className="stack" style={{ gap: 6 }}><b className="small">For</b>
              <select className="field" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">Org-wide fields</option>
                {(departments ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Key</b><input className="field" value={fieldKey} onChange={(e) => setFieldKey(e.target.value)} placeholder="key (e.g. client_tier)" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Label</b><input className="field" value={fieldLabel} onChange={(e) => setFieldLabel(e.target.value)} placeholder="Label (e.g. Client Tier)" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Type</b>
              <select className="field" value={fieldType} onChange={(e) => setFieldType(e.target.value as typeof fieldType)}>
                {FIELD_TYPES.map((t) => <option key={t} value={t}>{TYPE_NAME[t]}</option>)}
              </select>
            </label>
            {['select', 'multi_select'].includes(fieldType) && (
              <label className="stack" style={{ gap: 6 }}><b className="small">Options (comma-separated)</b><input className="field" value={options} onChange={(e) => setOptions(e.target.value)} /></label>
            )}
          </div>
          <label className="check"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /><span><b>Required</b></span></label>
        </form>
      </section>

      {editingPriorityId && (
        <Popup title="Edit priority" onClose={() => setEditingPriorityId(undefined)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void saveEditPriority(editingPriorityId); }}>
            <label className="stack" style={{ gap: 6 }}><b className="small">Label</b><input autoFocus className="field" value={editPriorityLabel} onChange={(e) => setEditPriorityLabel(e.target.value)} /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Colour</b><input className="field" type="color" value={editPriorityColor} onChange={(e) => setEditPriorityColor(e.target.value)} /></label>
            <button type="submit" className="btn primary" disabled={!editPriorityLabel.trim() || updatePriority.isPending}>Save</button>
          </form>
        </Popup>
      )}

      {editingField && (
        <Popup title="Edit field" onClose={() => setEditingFieldId(undefined)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void saveEditField(editingField); }}>
            <label className="stack" style={{ gap: 6 }}><b className="small">Label</b><input autoFocus className="field" value={editFieldLabel} onChange={(e) => setEditFieldLabel(e.target.value)} /></label>
            {['select', 'multi_select'].includes(editingField.field_type) && (
              <label className="stack" style={{ gap: 6 }}><b className="small">Options, comma-separated</b><input className="field" value={editFieldOptions} onChange={(e) => setEditFieldOptions(e.target.value)} /></label>
            )}
            <label className="check"><input type="checkbox" checked={editFieldRequired} onChange={(e) => setEditFieldRequired(e.target.checked)} /><span><b>Required</b></span></label>
            <button type="submit" className="btn primary" disabled={!editFieldLabel.trim() || updateField.isPending}>Save</button>
          </form>
        </Popup>
      )}
    </div>
  );
}
