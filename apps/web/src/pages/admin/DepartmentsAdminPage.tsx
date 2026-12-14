import { useState } from 'react';
import { useCreateDepartment, useDepartmentsAdmin, useRemoveDepartment, useUpdateDepartment, useUsersAdmin } from '../../features/admin/hooks';
import { appConfirm } from '../../components/ConfirmHost';
import { Toggle } from '../../components/Toggle';
import { Spinner } from '../../components/Spinner';
import { NeuSelect } from '../../components/NeuSelect';
import { useTableSort, SortChips } from '../../components/SortableTable';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { Building2 } from 'lucide-react';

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
  const [headToAssign, setHeadToAssign] = useState<Record<string, string>>({});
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

  return (
    <div className="space-y-4">
      <form onSubmit={handleCreate} className="flex flex-wrap gap-2 neu-card !p-4">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Department name"
          className="flex-1 min-w-[10rem] neu-input"
        />
        <input
          value={slug}
          onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
          placeholder="slug"
          className="w-40 neu-input"
        />
        <button
          type="submit"
          disabled={createDept.isPending}
          className="flex items-center gap-2 btn-primary"
        >
          {createDept.isPending && <Spinner className="h-4 w-4" />}
          {createDept.isPending ? 'Adding…' : 'Add'}
        </button>
      </form>

      <div className="min-w-0">
        <SortChips always sort={sort} className="px-1 pb-2" />
        {isLoading && <ContentLoader compact />}
        {!isLoading && sortedDepartments.length > 0 && (
        <div className="neu-card !p-0 overflow-x-auto">
          <table className="m-fold neu-table admin-list w-full">
            <thead>
              <tr>
                <th>Department</th>
                <th>Head of department</th>
                <th>Active</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
            {sortedDepartments.map((d) => {
              // anyone active can head a department (they are added to it); members are listed first
              const isMember = (u: any) => u.primary_department_id === d.id || (u.department_ids ?? []).includes(d.id);
              const deptMembers = [...((users as any[])?.filter((u) => u.is_active !== false) ?? [])].sort((a, b) => Number(isMember(b)) - Number(isMember(a)) || a.full_name.localeCompare(b.full_name));
              const isEditing = editingId === d.id;
              const currentVal = headToAssign[d.id] !== undefined ? headToAssign[d.id] : (d.head_user_id ?? '');

              const headOptions = [
                { value: '', label: 'No Head of Department assigned' },
                ...deptMembers.map((u) => ({ value: u.id, label: isMember(u) ? u.full_name : `${u.full_name} (adds to this department)` })),
              ];

              return (
                <tr key={d.id} style={{ opacity: d.is_active ? 1 : 0.65 }}>
                  <td>
                    <span className="flex items-center gap-3">
                      <span className="tile tile-teal !w-9 !h-9 !rounded-xl shrink-0"><Building2 className="w-4 h-4" /></span>
                      <span className="min-w-0">
                        <span className="block font-extrabold" style={{ color: "var(--ink)" }}>
                    {isEditing ? (
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-full neu-input !py-1 text-sm"
                      />
                    ) : (
                      d.name
                    )}
                        </span>
                        <span className="block text-xs font-semibold" style={{ color: "var(--ink-3)" }}>
                    {isEditing ? (
                      <input
                        value={editSlug}
                        onChange={(e) => setEditSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
                        className="w-32 neu-input !py-1 text-sm"
                      />
                    ) : (
                      d.slug
                    )}
                        </span>
                      </span>
                    </span>
                  </td>
                  <td className="dept-head-cell">
                    <span className="flex md:min-w-[17rem] items-center gap-2">
                      <NeuSelect
                        value={currentVal}
                        onChange={(v) => setHeadToAssign((prev) => ({ ...prev, [d.id]: v }))}
                        options={headOptions}
                        placeholder="No Head of Department assigned"
                        compact
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <button
                        type="button"
                        disabled={headToAssign[d.id] === undefined || headToAssign[d.id] === (d.head_user_id ?? '') || updateDept.isPending}
                        onClick={async () => {
                          const targetVal = headToAssign[d.id];
                          await updateDept.mutateAsync({
                            id: d.id,
                            data: { head_user_id: targetVal ? targetVal : null },
                          });
                          setHeadToAssign((prev) => {
                            const next = { ...prev };
                            delete next[d.id];
                            return next;
                          });
                        }}
                        className="btn-primary !py-1 !px-3 !text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Set
                      </button>
                    </span>
                  </td>
                  <td><span className="inline-flex"><Toggle
                      checked={d.is_active}
                      onChange={(checked) => updateDept.mutate({ id: d.id, data: { is_active: checked } })}
                      disabled={updateDept.isPending}
                      label={`${d.is_active ? 'Deactivate' : 'Activate'} ${d.name}`}
                    /></span></td>
                  <td className="text-right">
                    {isEditing ? (
                      <div className="inline-flex justify-end gap-2">
                        <button
                          onClick={() => saveEdit(d.id)}
                          disabled={updateDept.isPending}
                          className="btn-primary !py-1 !px-3 !text-xs disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          onClick={() => setEditingId(undefined)}
                          className="btn-neu !py-1 !px-3 !text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="inline-flex justify-end gap-2">
                        <button
                          onClick={() => startEdit(d)}
                          className="btn-neu !py-1 !px-3 !text-xs"
                        >
                          Edit
                        </button>
                        {d.is_active && (
                          <button
                            type="button"
                            disabled={removeDept.isPending}
                            onClick={async () => {
                              if (await appConfirm({ title: `Remove ${d.name}?`, message: 'It is switched off; its work and scores stay. It must have nobody in it and no open work.', confirmLabel: 'Remove', variant: 'danger' })) {
                                removeDept.mutate(d.id);
                              }
                            }}
                            className="btn-danger !py-1 !px-3 !text-xs disabled:opacity-50"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            </tbody>
          </table>
        </div>
        )}
      </div>
    </div>
  );
}
