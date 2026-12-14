import { useEffect, useState } from 'react';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { PERMISSION_GROUPS, PERMISSION_INFO, roleLabel } from '@taskapp/shared-types';
import { Users, UserPlus, X, Search } from 'lucide-react';
import { NeuSelect } from '../../components/NeuSelect';
import {
  useAssignRole,
  useCreateRole,
  useDeleteRole,
  useDepartmentsAdmin,
  usePermissionKeys,
  useRemoveRole,
  useRoles,
  useUpdateRole,
  useUsersAdmin,
} from '../../features/admin/hooks';

/**
 * Role editor: name, scope, assigned users, and a permission matrix grouped by resource
 * (docs/06-FRONTEND-WEB.md §6).
 */
export function RolesAdminPage() {
  const { data: roles } = useRoles();
  const { data: permissions } = usePermissionKeys();
  const { data: departments } = useDepartmentsAdmin();
  const { data: users } = useUsersAdmin();
  const createRole = useCreateRole();
  const updateRole = useUpdateRole();
  const deleteRole = useDeleteRole();
  const assignRole = useAssignRole();
  const removeRole = useRemoveRole();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = roles?.find((r) => r.id === selectedId) ?? (selectedId === null ? roles?.[0] : undefined);

  const [name, setName] = useState('');
  const [departmentId, setDepartmentId] = useState<string>('');
  const [checkedPermissions, setCheckedPermissions] = useState<Set<string>>(new Set());
  const [userToAssignId, setUserToAssignId] = useState('');
  const [deptToAssignId, setDeptToAssignId] = useState('');

  useEffect(() => {
    if (selected) {
      setName(selected.name);
      setDepartmentId(selected.department_id ?? '');
      setCheckedPermissions(new Set(selected.permission_keys));
      setUserToAssignId('');
    }
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const isOrgRole = selected ? ['Admin', 'Management', 'Viewer'].includes(selected.name) : false;

  // One entry per person per department: the same role can be held in several departments.
  const assignments: { user: any; departmentId: string | null }[] = [];
  for (const u of (users as any[]) ?? []) {
    for (const r of u.roles ?? []) {
      if (r.id === selected?.id) assignments.push({ user: u, departmentId: r.department_id ?? null });
    }
  }
  const assignedUsers = assignments;
  const assignableUsers = ((users as any[]) ?? []).filter((u) => u.is_active !== false);
  const deptLabel = (id: string | null) => (id ? departments?.find((d) => d.id === id)?.name ?? 'Department' : 'Whole organisation');

  // The permissions, grouped by what they are for, each with its plain-words name and description.
  const [permSearch, setPermSearch] = useState('');
  type PermRow = { key: string; label: string; description: string };
  const infoOf = (key: string): PermRow => {
    const info = (PERMISSION_INFO as Record<string, { label: string; description: string } | undefined>)[key];
    const fromServer = (permissions ?? []).find((p) => p.key === key)?.description;
    return { key, label: info?.label ?? key.replace(/[._]/g, ' '), description: info?.description ?? fromServer ?? '' };
  };
  const allKeys = (permissions ?? []).map((p) => p.key);
  const groups = [
    ...PERMISSION_GROUPS.map((g) => ({ ...g, keys: allKeys.filter((k) => (PERMISSION_INFO as Record<string, { group: string } | undefined>)[k]?.group === g.key) })),
    { key: 'other', label: 'Other', hint: 'Permissions added by hand.', keys: allKeys.filter((k) => !(PERMISSION_INFO as Record<string, unknown>)[k]) },
  ]
    .map((g) => ({ ...g, rows: g.keys.map(infoOf).filter((r) => { const q = permSearch.trim().toLowerCase(); return !q || r.label.toLowerCase().includes(q) || r.description.toLowerCase().includes(q) || r.key.includes(q); }) }))
    .filter((g) => g.rows.length > 0);
  function setGroup(keys: string[], on: boolean) {
    setCheckedPermissions((prev) => {
      const next = new Set(prev);
      for (const k of keys) { if (on) next.add(k); else next.delete(k); }
      return next;
    });
  }

  function togglePermission(key: string) {
    setCheckedPermissions((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleSave() {
    if (!selected) return;
    await updateRole.mutateAsync({
      id: selected.id,
      data: { name, department_id: departmentId || null, permission_keys: [...checkedPermissions] },
    });
  }

  const [newRoleName, setNewRoleName] = useState<string | null>(null);
  async function handleCreate() {
    const roleName = (newRoleName ?? '').trim();
    if (!roleName) return;
    const role = await createRole.mutateAsync({ name: roleName, permission_keys: [] });
    setNewRoleName(null);
    setSelectedId((role as { id: string }).id);
  }

  async function handleAssignUser() {
    if (!userToAssignId || !selected) return;
    const targetUser = (users as any[])?.find((u) => u.id === userToAssignId);
    await assignRole.mutateAsync({
      userId: userToAssignId,
      roleId: selected.id,
      departmentId: isOrgRole ? undefined : deptToAssignId || targetUser?.primary_department_id,
    });
    setUserToAssignId('');
    setDeptToAssignId('');
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <NeuSelect className="w-full md:hidden" value={selected?.id ?? ''} onChange={setSelectedId} placeholder="Choose a role" options={(roles ?? []).map((r) => ({ value: r.id, label: roleLabel(r.name) }))} />
        {!roles && <ContentLoader compact />}
        <div className="max-md:hidden"><div className="pill-tabs" role="group" aria-label="Roles">
          {roles?.map((r) => {
            const count = (users as any[])?.filter((u) =>
              u.roles?.some((ur: any) => ur.id === r.id || ur.name === r.name)
            ).length ?? 0;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedId(r.id)}
                aria-pressed={selected?.id === r.id}
                title={r.is_system_role ? 'System role' : undefined}
                className={`pill !py-1.5 !px-3.5 gap-1.5 ${selected?.id === r.id ? 'active' : ''}`}
              >
                {roleLabel(r.name)} <span className="text-[11px] opacity-75">{count}</span>
              </button>
            );
          })}
        </div></div>
        <button onClick={() => setNewRoleName('')} className="m-extfab btn-primary md:ml-auto">
          + New Role
        </button>
      </div>
      {newRoleName !== null && (
        <div className="neu-card !p-3 flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[14rem]">
            <label className="section-label" htmlFor="new-role-name">Name of the new role</label>
            <input id="new-role-name" autoFocus className="neu-input w-full" value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void handleCreate(); if (e.key === 'Escape') setNewRoleName(null); }} placeholder="e.g. Team lead" />
          </div>
          <button type="button" className="btn-primary" disabled={!newRoleName.trim() || createRole.isPending} onClick={() => void handleCreate()}>Create</button>
          <button type="button" className="btn-neu" onClick={() => setNewRoleName(null)}>Cancel</button>
        </div>
      )}

      {selected ? (
        <div className="space-y-5 neu-card">
          <div className="flex flex-wrap gap-3">
            <div className="flex-1 min-w-[200px]">
              <label className="block text-xs font-medium text-[color:var(--ink-3)] mb-1">Role Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={(['Admin', 'Management', 'Viewer', 'Head', 'Manager', 'Employee'] as string[]).includes(selected.name)}
                title={(['Admin', 'Management', 'Viewer', 'Head', 'Manager', 'Employee'] as string[]).includes(selected.name) ? 'System roles cannot be renamed' : undefined}
                className="w-full rounded-xl border border-[color:var(--line)] bg-[var(--surface)] px-3 py-1.5 text-sm disabled:opacity-60"
              />
            </div>
            <div className="w-56">
              <label className="block text-xs font-medium text-[color:var(--ink-3)] mb-1">Scope</label>
              <NeuSelect
                value={departmentId}
                onChange={setDepartmentId}
                options={[
                  { value: '', label: 'Org-wide' },
                  ...(departments ?? []).map((d) => ({ value: d.id, label: d.name })),
                ]}
                placeholder="Org-wide"
                style={{ width: '100%' }}
              />
            </div>
          </div>

          {/* Assigned Team Members */}
          <div className="m-plainbox rounded-xl border border-[color:var(--line)] bg-[var(--surface-2)] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                <h3 className="text-xs font-semibold uppercase text-[color:var(--ink-2)]">
                  Assigned Team Members ({assignedUsers.length})
                </h3>
              </div>

              {selected.name !== 'Employee' && (
                <div className="flex flex-wrap items-center gap-2">
                  <NeuSelect
                    value={userToAssignId}
                    onChange={setUserToAssignId}
                    options={assignableUsers.map((u) => ({ value: u.id, label: `${u.full_name} (${u.email})` }))}
                    placeholder={`Choose a person…`}
                    compact
                    style={{ minWidth: '200px' }}
                  />
                  {!isOrgRole && (
                    <NeuSelect
                      value={deptToAssignId}
                      onChange={setDeptToAssignId}
                      options={[{ value: '', label: "Their primary department" }, ...(departments ?? []).filter((d) => d.is_active !== false).map((d) => ({ value: d.id, label: d.name }))]}
                      compact
                      style={{ minWidth: '170px' }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={handleAssignUser}
                    disabled={!userToAssignId || assignRole.isPending}
                    className="btn-neu !min-h-[2rem] !text-xs gap-1 disabled:opacity-50"
                  >
                    <UserPlus className="w-3 h-3" />
                    Assign
                  </button>
                </div>
              )}
            </div>

            {assignedUsers.length === 0 ? (
              <p className="text-xs text-[color:var(--ink-3)] italic py-1">
                No users currently hold the {selected.name} role.
              </p>
            ) : (
              <div className="m-members flex flex-wrap gap-2 pt-1">
                {assignedUsers.map(({ user: u, departmentId }) => (
                  <span
                    key={`${u.id}-${departmentId ?? 'org'}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface)] border border-[color:var(--line)] px-3 py-1 text-xs text-[color:var(--ink)] shadow-sm"
                  >
                    <span className="font-medium">{u.full_name}</span>
                    {departmentId && <span className="text-[11px] text-[color:var(--ink-3)]">({deptLabel(departmentId)})</span>}
                    {selected.name !== 'Employee' && (
                      <button
                        type="button"
                        onClick={() => removeRole.mutate({ userId: u.id, roleId: selected.id, departmentId })}
                        disabled={removeRole.isPending}
                        className="text-[color:var(--ink-3)] hover:text-red-600 dark:hover:text-red-400 ml-0.5"
                        title={`Remove ${selected.name} from ${u.full_name}${departmentId ? ` in ${deptLabel(departmentId)}` : ''}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Permissions */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="section-label">What this role may do</h3>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{checkedPermissions.size} of {allKeys.length} permissions given.</p>
              </div>
              <div className="filter-search" style={{ maxWidth: '16rem' }}>
                <Search aria-hidden="true" />
                <input type="text" value={permSearch} onChange={(e) => setPermSearch(e.target.value)} placeholder="Find a permission…" aria-label="Find a permission" />
              </div>
            </div>
            {groups.length === 0 && <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No permission matches that search.</p>}
            <div className="gap-3 md:columns-2 2xl:columns-3">
              {groups.map((g) => {
                const locked = selected.name === 'Admin' || selected.name === 'Viewer';
                const on = g.rows.filter((r) => checkedPermissions.has(r.key)).length;
                return (
                  <div key={g.key} className="m-plainbox mb-3 break-inside-avoid rounded-2xl p-4" style={{ background: 'var(--neu-card)' }}>
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{g.label} <span className="text-xs font-semibold" style={{ color: 'var(--text-faint)' }}>{on}/{g.rows.length}</span></p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{g.hint}</p>
                      </div>
                      {!locked && (
                        <div className="flex shrink-0 gap-1">
                          <button type="button" className="btn-ghost !py-0.5 !px-2 text-[11px] font-bold" onClick={() => setGroup(g.rows.map((r) => r.key), true)}>All</button>
                          <button type="button" className="btn-ghost !py-0.5 !px-2 text-[11px] font-bold" onClick={() => setGroup(g.rows.map((r) => r.key), false)}>None</button>
                        </div>
                      )}
                    </div>
                    <ul className="space-y-1">
                      {g.rows.map((r) => {
                        const checked = checkedPermissions.has(r.key);
                        return (
                          <li key={r.key}>
                            <label className={`flex items-start gap-2.5 rounded-xl px-2 py-1.5 ${locked ? 'cursor-not-allowed opacity-90' : 'cursor-pointer hover:bg-black/5 dark:hover:bg-white/5'}`}>
                              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={checked} onChange={() => togglePermission(r.key)} disabled={locked} />
                              <span className="min-w-0">
                                <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{r.label}</span>
                                {r.description && <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{r.description}</span>}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-3 border-t border-[color:var(--line)] bg-[var(--surface)] py-3 md:sticky md:-bottom-6 md:z-10">
            <button
              onClick={handleSave}
              disabled={updateRole.isPending}
              className="btn-primary"
            >
              {updateRole.isPending ? 'Saving…' : 'Save changes'}
            </button>
            {!(['Admin', 'Management', 'Viewer', 'Head', 'Manager', 'Employee'] as string[]).includes(selected.name) && (
              <button
                onClick={() => {
                  deleteRole.mutate(selected.id);
                  setSelectedId(null);
                }}
                className="text-sm text-red-600 dark:text-red-400 hover:underline"
              >
                Delete role
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-[color:var(--line)] p-8 text-center text-sm text-[color:var(--ink-3)]">
          Select a role above to edit permissions and view assigned team members.
        </div>
      )}
    </div>
  );
}
