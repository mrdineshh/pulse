import { useState } from 'react';
import { useCreateDepartment, useDepartmentsAdmin, useRemoveDepartment, useUpdateDepartment, useUsersAdmin } from '../../features/admin/hooks';
import { appConfirm } from '../../components/ConfirmHost';
import { Toggle } from '../../components/Toggle';
import { useTableSort } from '../../components/SortableTable';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { Pencil, Plus, Users, X } from 'lucide-react';
import { BannerActions, FilterBox, Find, Tbl } from '../../components/ui/AdminKit';
import { Avatar } from '../../components/ui/Avatar';
import { Popup } from '../../components/ui/Popup';

export function DepartmentsAdminPage() {
  const { data: departments, isLoading } = useDepartmentsAdmin();
  const { data: users } = useUsersAdmin();
  const { sorted: sortedDepartments, sort } = useTableSort<any>(departments, {
    name: (d) => d.name,
    slug: (d) => d.slug,
    head: (d) => (users as any[] | undefined)?.find((u) => u.id === d.head_user_id)?.full_name,
    active: (d) => d.is_active,
  });
  const createDept = useCreateDepartment();
  const updateDept = useUpdateDepartment();
  const removeDept = useRemoveDepartment();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [headToAssign, setHeadToAssign] = useState('');
  const [headFor, setHeadFor] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [editName, setEditName] = useState('');
  const [editSlug, setEditSlug] = useState('');

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !slug.trim()) return;
    await createDept.mutateAsync({ name, slug });
    setName('');
    setSlug('');
  }

  function startEdit(d: { id: string; name: string; slug: string }) {
    setEditingId(d.id);
    setEditName(d.name);
    setEditSlug(d.slug);
  }

  async function saveEdit(id: string) {
    if (!editName.trim() || !editSlug.trim()) return;
    await updateDept.mutateAsync({ id, data: { name: editName, slug: editSlug } });
    setEditingId(undefined);
  }

  const everyone = ((users as any[]) ?? []).filter((u) => u.is_active !== false);
  const headName = (d: any) => everyone.find((u) => u.id === d.head_user_id)?.full_name as string | undefined;
  const q = query.trim().toLowerCase();
  const rows = sortedDepartments.filter((d) => !q || `${d.name} ${headName(d) ?? ''}`.toLowerCase().includes(q));
  // anyone active can head a department (they are added to it); members are listed first
  const isMember = (u: any, id: string) => u.primary_department_id === id || (u.department_ids ?? []).includes(id);
  const editing = sortedDepartments.find((d) => d.id === editingId);
  const heading = sortedDepartments.find((d) => d.id === headFor);

  return (
    <div className="stack">
      <BannerActions>
        <button type="button" className="btn" onClick={() => setAdding(true)}><Plus className="i w-4 h-4" />Add department</button>
      </BannerActions>
      <FilterBox><Find value={query} onChange={setQuery} placeholder="Search department or head" /></FilterBox>
      {isLoading ? <ContentLoader compact /> : (
        <Tbl
          rows={rows}
          rowKey={(d: any) => d.id}
          sort={sort}
          none="No department matches."
          dim={(d: any) => !d.is_active}
          cols={[
            { label: 'Department', k: 'name', cell: (d: any) => <><b>{d.name}</b><div className="small muted">{d.slug}</div></> },
            { label: 'People', cell: (d: any) => { const own = everyone.filter((u) => u.primary_department_id === d.id); return own.length ? <span className="row" style={{ flexWrap: 'nowrap' }}><span className="fan">{own.slice(0, 4).map((u) => <Avatar key={u.id} name={u.full_name} size={26} />)}</span><b>{own.length}</b></span> : 0; } },
            { label: 'Head', k: 'head', cell: (d: any) => headName(d) ?? 'No one yet' },
            { label: 'Active', k: 'active', cell: (d: any) => <Toggle checked={d.is_active} onChange={(checked) => updateDept.mutate({ id: d.id, data: { is_active: checked } })} disabled={updateDept.isPending} label={`${d.is_active ? 'Deactivate' : 'Activate'} ${d.name}`} /> },
            { label: '', cell: (d: any) => (
              <span className="row" style={{ gap: 6 }}>
                <button type="button" className="btn small" onClick={() => { setHeadToAssign(d.head_user_id ?? ''); setHeadFor(d.id); }}><Users className="i w-4 h-4" />Set head</button>
                <button type="button" className="btn small" onClick={() => startEdit(d)}><Pencil className="i w-4 h-4" />Edit</button>
                {d.is_active && (
                  <button
                    type="button"
                    className="btn small danger"
                    disabled={removeDept.isPending}
                    onClick={async () => {
                      if (await appConfirm({ title: `Remove ${d.name}?`, message: 'It is switched off; its work and scores stay. It must have nobody in it and no open work.', confirmLabel: 'Remove', variant: 'danger' })) removeDept.mutate(d.id);
                    }}
                  ><X className="i w-4 h-4" />Remove</button>
                )}
              </span>
            ) },
          ]}
        />
      )}

      {adding && (
        <Popup title="Add department" onClose={() => setAdding(false)}>
          <form className="stack" onSubmit={async (e) => { await handleCreate(e); setAdding(false); }}>
            <label className="stack" style={{ gap: 6 }}><b className="small">Name</b><input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Department name" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Short name (slug)</b><input className="field" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} placeholder="slug" /></label>
            <button type="submit" className="btn primary" disabled={createDept.isPending || !name.trim() || !slug.trim()}>{createDept.isPending ? 'Adding…' : 'Add department'}</button>
          </form>
        </Popup>
      )}
      {editing && (
        <Popup title={`Edit ${editing.name}`} onClose={() => setEditingId(undefined)}>
          <label className="stack" style={{ gap: 6 }}><b className="small">Name</b><input className="field" value={editName} onChange={(e) => setEditName(e.target.value)} /></label>
          <label className="stack" style={{ gap: 6 }}><b className="small">Short name (slug)</b><input className="field" value={editSlug} onChange={(e) => setEditSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} /></label>
          <button type="button" className="btn primary" disabled={updateDept.isPending} onClick={() => saveEdit(editing.id)}>Save</button>
        </Popup>
      )}
      {heading && (
        <Popup title={`Head of ${heading.name}`} onClose={() => setHeadFor(undefined)}>
          <select className="field" aria-label="Head of department" value={headToAssign} onChange={(e) => setHeadToAssign(e.target.value)}>
            <option value="">No Head of Department assigned</option>
            {[...everyone].sort((a, b) => Number(isMember(b, heading.id)) - Number(isMember(a, heading.id)) || a.full_name.localeCompare(b.full_name)).map((u) => (
              <option key={u.id} value={u.id}>{isMember(u, heading.id) ? u.full_name : `${u.full_name} (adds to this department)`}</option>
            ))}
          </select>
          <button
            type="button"
            className="btn primary"
            disabled={headToAssign === (heading.head_user_id ?? '') || updateDept.isPending}
            onClick={async () => { await updateDept.mutateAsync({ id: heading.id, data: { head_user_id: headToAssign || null } }); setHeadFor(undefined); }}
          >Save</button>
        </Popup>
      )}
    </div>
  );
}
