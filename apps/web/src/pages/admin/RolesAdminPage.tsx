import { useEffect, useState } from 'react';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { PERMISSION_GROUPS, PERMISSION_INFO, roleLabel } from '@taskapp/shared-types';
import { Check, Pencil, Plus, Users, UserPlus, X } from 'lucide-react';
import { BannerActions, Empty, FilterBox, Find } from '../../components/ui/AdminKit';
import { useFlow } from '../../components/ui/useFlow';
import { Avatar } from '../../components/ui/Avatar';
import { Popup } from '../../components/ui/Popup';
import { appConfirm } from '../../components/ConfirmHost';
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

const SYSTEM_ROLES = ['Admin', 'Management', 'Viewer', 'Head', 'Manager', 'Employee'];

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
  const flow = useFlow(groups, 6, `${selected?.id}|${permSearch}`);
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
  const [editing, setEditing] = useState(false);
  const [people, setPeople] = useState(false);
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

  const locked = selected ? selected.name === 'Admin' || selected.name === 'Viewer' : true;
  const system = selected ? SYSTEM_ROLES.includes(selected.name) : true;
  const shownKeys = groups.flatMap((g) => g.rows.map((r) => r.key));
  const holders = [...new Map(assignedUsers.map((a) => [a.user.id, a.user])).values()];

  return (
    <div className="stack">
      <BannerActions>
        <button type="button" className="btn" onClick={() => setNewRoleName('')}><Plus className="i w-4 h-4" />Add role</button>
      </BannerActions>
      {!roles && <ContentLoader compact />}
      <div className="seg" role="group" aria-label="Roles">
        {roles?.map((r) => (
          <button key={r.id} type="button" onClick={() => setSelectedId(r.id)} aria-pressed={selected?.id === r.id} title={r.is_system_role ? 'System role' : undefined}>
            {roleLabel(r.name)}<small>{r.permission_keys.length}</small>
          </button>
        ))}
      </div>

      {selected && (
        <>
          <FilterBox>
            <Find value={permSearch} onChange={setPermSearch} placeholder="Find a permission" />
            {!locked && <button type="button" className="btn small" onClick={() => setGroup(shownKeys, true)}><Check className="i w-4 h-4" />All</button>}
            {!locked && <button type="button" className="btn small" onClick={() => setGroup(shownKeys, false)}><X className="i w-4 h-4" />None</button>}
            {!system && (
              <button type="button" className="btn small danger" onClick={async () => { if (await appConfirm({ title: `Delete the ${selected.name} role?`, message: 'The people who hold it lose what it allowed.', confirmLabel: 'Delete', variant: 'danger' })) { deleteRole.mutate(selected.id); setSelectedId(null); } }}><X className="i w-4 h-4" />Delete role</button>
            )}
            <button type="button" className="btn small" onClick={() => setPeople(true)}><Users className="i w-4 h-4" />{selected.name === 'Employee' ? 'Who has this role' : 'Give this role to someone'}</button>
            <button type="button" className="btn small" onClick={() => setEditing(true)}><Pencil className="i w-4 h-4" />Name and scope</button>
            <button type="button" className="btn small primary" onClick={handleSave} disabled={updateRole.isPending}><Check className="i w-4 h-4" />{updateRole.isPending ? 'Saving…' : 'Save changes'}</button>
          </FilterBox>

          <section className="card">
            <header>
              <h2 className="row">What this role may do</h2>
              <span className="row">
                <span className="fan">{holders.slice(0, 4).map((u: any) => <Avatar key={u.id} name={u.full_name} size={26} />)}</span>
                <span className="chip">{checkedPermissions.size} allowed</span>
              </span>
            </header>
            {groups.length === 0 && <Empty title="No permission matches">Try another word.</Empty>}
            <div ref={flow.box}>
            {flow.shown.map((g) => (
              <div key={g.key} className="permrow" title={g.hint}>
                <div><b>{g.label}</b><span className="small muted">{g.rows.filter((r) => checkedPermissions.has(r.key)).length} of {g.rows.length}</span></div>
                <div className="perms">
                  {g.rows.map((r) => (
                    <label key={r.key} className="check">
                      <input type="checkbox" checked={checkedPermissions.has(r.key)} onChange={() => togglePermission(r.key)} disabled={locked} />
                      <span><b>{r.label}</b><span className="small muted">{r.description}</span></span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
            </div>
            {flow.bar}
          </section>
        </>
      )}

      {newRoleName !== null && (
        <Popup title="Add role" onClose={() => setNewRoleName(null)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void handleCreate(); }}>
            <label className="stack" style={{ gap: 6 }}><b className="small">Name of the new role</b><input autoFocus className="field" value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} placeholder="e.g. Team lead" /></label>
            <button type="submit" className="btn primary" disabled={!newRoleName.trim() || createRole.isPending}>Add role</button>
          </form>
        </Popup>
      )}

      {editing && selected && (
        <Popup title={`${roleLabel(selected.name)}: name and scope`} onClose={() => setEditing(false)}>
          <label className="stack" style={{ gap: 6 }}><b className="small">Role name</b><input className="field" value={name} onChange={(e) => setName(e.target.value)} disabled={system} title={system ? 'System roles cannot be renamed' : undefined} /></label>
          <label className="stack" style={{ gap: 6 }}><b className="small">Scope</b>
            <select className="field" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">Org-wide</option>
              {(departments ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <button type="button" className="btn primary" disabled={updateRole.isPending} onClick={async () => { await handleSave(); setEditing(false); }}>Save changes</button>
        </Popup>
      )}

      {people && selected && (
        <Popup title={`Who has ${roleLabel(selected.name)} (${assignedUsers.length})`} onClose={() => setPeople(false)}>
          {assignedUsers.length === 0 && <p className="small muted">Nobody holds this role.</p>}
          {assignedUsers.map(({ user: u, departmentId }) => (
            <div key={`${u.id}-${departmentId ?? 'org'}`} className="row between logrow">
              <span className="row" style={{ flexWrap: 'nowrap' }}><Avatar name={u.full_name} size={26} /><span>{u.full_name}{departmentId && <span className="small muted"> · {deptLabel(departmentId)}</span>}</span></span>
              {selected.name !== 'Employee' && (
                <button type="button" className="btn small danger" disabled={removeRole.isPending} title={`Remove ${selected.name} from ${u.full_name}`} onClick={async () => { if (await appConfirm({ title: `Remove this role from ${u.full_name}?`, message: `They lose what ${roleLabel(selected.name)} allowed.`, confirmLabel: 'Remove', variant: 'danger' })) removeRole.mutate({ userId: u.id, roleId: selected.id, departmentId }); }}>Remove</button>
              )}
            </div>
          ))}
          {selected.name !== 'Employee' && (
            <div className="stack">
              <select className="field" aria-label="Person" value={userToAssignId} onChange={(e) => setUserToAssignId(e.target.value)}>
                <option value="">Choose a person…</option>
                {assignableUsers.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.email})</option>)}
              </select>
              {!isOrgRole && (
                <select className="field" aria-label="Department" value={deptToAssignId} onChange={(e) => setDeptToAssignId(e.target.value)}>
                  <option value="">Their primary department</option>
                  {(departments ?? []).filter((d) => d.is_active !== false).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              )}
              <button type="button" className="btn primary" onClick={handleAssignUser} disabled={!userToAssignId || assignRole.isPending}><UserPlus className="i w-4 h-4" />Give role</button>
            </div>
          )}
        </Popup>
      )}
    </div>
  );
}
