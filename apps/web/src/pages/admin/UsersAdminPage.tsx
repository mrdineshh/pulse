import { useMemo, useState } from 'react';
import { Crown, UserPlus, X } from 'lucide-react';
import { SearchBox } from '../../components/ui/FilterBar';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { roleLabel } from '@taskapp/shared-types';
import { useTableSort, SortChips } from '../../components/SortableTable';
import { Avatar } from '../../components/ui/Avatar';
import { CountryStateSelect } from '../../components/CountryStateSelect';
import { FilterMenu, FilterField } from '../../components/ui/FilterMenu';
import { NeuSelect } from '../../components/NeuSelect';
import { formatRegion } from '../../lib/utils/region';
import { useSessionStore } from '../../lib/auth/session-store';
import { useAllUsersAdmin, useDepartmentsAdmin, useInviteUser, useRoles } from '../../features/admin/hooks';
import { UserAccessDrawer } from '../../features/admin/UserAccessDrawer';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { Portal } from '../../components/ui/Portal';

const ORG_ROLES = ['Admin', 'Management', 'Viewer'];
const LADDER = ['Employee', 'Manager', 'Head'];

/**
 * What to show in the Roles column: organisation-wide roles (Admin / Management) first, then the highest
 * role held in each department — so Sujeeth reads "Admin" + "Employee · Development".
 */
function roleLevels(u: any, deptName: (id: string) => string) {
  const out: { key: string; label: string; dept?: string; org: boolean }[] = [];
  const roles: any[] = u.roles ?? [];
  for (const r of roles.filter((x) => ORG_ROLES.includes(x.name))) out.push({ key: `org-${r.name}`, label: roleLabel(r.name), org: true });
  const byDept = new Map<string, string>();
  for (const r of roles) {
    if (!LADDER.includes(r.name) || !r.department_id) continue;
    const cur = byDept.get(r.department_id);
    if (!cur || LADDER.indexOf(r.name) > LADDER.indexOf(cur)) byDept.set(r.department_id, r.name);
  }
  for (const [deptId, name] of byDept) out.push({ key: `${deptId}-${name}`, label: roleLabel(name), dept: deptName(deptId), org: false });
  return out;
}

function InviteModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { data: departments } = useDepartmentsAdmin();
  const { data: roles } = useRoles();
  const invite = useInviteUser();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [country, setCountry] = useState('India');
  const [state, setState] = useState('Karnataka');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!fullName.trim() || !email.trim() || !departmentId || !country || !state) return;
    const created: any = await invite.mutateAsync({
      email,
      full_name: fullName,
      primary_department_id: departmentId,
      work_country: country,
      work_state: state,
      role_ids: roleId ? [roleId] : undefined,
    });
    onClose();
    if (created?.id) onCreated(created.id);
  }

  return (
    <Portal><div className="fixed inset-0 z-[9000] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <form onSubmit={submit} className="w-full max-w-lg neu-card space-y-4 animate-pop-in">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Invite a user</h2>
          <button type="button" onClick={onClose} className="rounded-xl p-1 text-[color:var(--ink-3)] hover:text-slate-600" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Full name</label>
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} className="neu-input w-full" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Email</label>
            <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@econz.net" className="neu-input w-full" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Primary department</label>
            <NeuSelect value={departmentId} onChange={setDepartmentId} options={(departments ?? []).filter((d) => d.is_active !== false).map((d) => ({ value: d.id, label: d.name }))} placeholder="Choose…" style={{ width: '100%' }} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Starting role</label>
            <NeuSelect
              value={roleId}
              onChange={setRoleId}
              options={[{ value: '', label: 'Employee' }, ...(roles ?? []).filter((r) => r.name !== 'Employee').map((r) => ({ value: r.id, label: roleLabel(r.name) }))]}
              style={{ width: '100%' }}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Work location</label>
            <CountryStateSelect country={country} state={state} onCountryChange={setCountry} onStateChange={setState} />
          </div>
        </div>
        <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
          Add more from their access panel after.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-neu !py-1.5 !px-3 !text-xs">Cancel</button>
          <button type="submit" disabled={invite.isPending} className="btn-primary !py-1.5 !px-4 !text-xs gap-1.5 disabled:opacity-50">
            <UserPlus className="h-3.5 w-3.5" /> Invite
          </button>
        </div>
      </form>
    </div></Portal>
  );
}

/**
 * Users: a compact directory. Everything about a person — departments, the role they hold in each,
 * head of department, extra or blocked permissions, suspension — lives in their access panel.
 */
export function UsersAdminPage() {
  const { data: users, isLoading } = useAllUsersAdmin();
  const { data: departments } = useDepartmentsAdmin();
  const myId = useSessionStore((s) => s.currentUser?.id);
  const [showInactive, setShowInactive] = usePersistedState('users.showInactive', false);
  const [deptFilter, setDeptFilter] = usePersistedState('users.deptFilter', '');
  const [roleFilter, setRoleFilter] = usePersistedState('users.roleFilter', '');
  const [query, setQuery] = usePersistedState('users.query', '');
  const [openId, setOpenId] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  const deptName = (id: string) => departments?.find((d) => d.id === id)?.name ?? '—';
  const headOf = useMemo(() => {
    const m = new Map<string, string[]>();
    (departments ?? []).forEach((d: any) => {
      if (d.head_user_id) m.set(d.head_user_id, [...(m.get(d.head_user_id) ?? []), d.id]);
    });
    return m;
  }, [departments]);

  const all = (users as any[]) ?? [];
  const q = query.trim().toLowerCase();
  const rows = all.filter(
    (u) =>
      (showInactive || u.is_active !== false) &&
      (!q || `${u.full_name} ${u.email}`.toLowerCase().includes(q)) &&
      (!deptFilter || u.primary_department_id === deptFilter || (u.departments ?? []).some((d: any) => (d.department_id ?? d.id) === deptFilter)) &&
      (!roleFilter || (u.roles ?? []).some((r: any) => r.name === roleFilter)),
  );
  const roleNames = [...new Set(all.flatMap((u) => (u.roles ?? []).map((r: any) => r.name as string)))].sort();
  const inactiveCount = all.filter((u) => u.is_active === false).length;
  const managerName = (id: string | null) => all.find((m) => m.id === id)?.full_name;

  const { sorted, sort } = useTableSort<any>(rows, {
    name: (u) => u.full_name,
    departments: (u) => deptName(u.primary_department_id),
    roles: (u) => (u.roles ?? []).filter((r: any) => r.name !== 'Employee').map((r: any) => roleLabel(r.name)).join(', '),
    manager: (u) => managerName(u.manager_id),
    status: (u) => (u.is_suspended ? 'Suspended' : u.is_active ? 'Active' : 'Deactivated'),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 items-center gap-3">
          <SearchBox value={query} onChange={setQuery} placeholder="Search name or email…" />
          {inactiveCount > 0 && (
            <button type="button" aria-pressed={showInactive} onClick={() => setShowInactive(!showInactive)} className={`pill ${showInactive ? 'active' : ''}`} style={{ padding: '0.32rem 0.8rem', fontSize: '0.78rem' }}>
              Show deactivated ({inactiveCount})
            </button>
          )}
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{rows.length} user{rows.length === 1 ? '' : 's'}</span>
          <FilterMenu activeCount={(showInactive ? 1 : 0) + (deptFilter ? 1 : 0) + (roleFilter ? 1 : 0) + (query ? 1 : 0)} onReset={() => { setShowInactive(false); setDeptFilter(''); setRoleFilter(''); setQuery(''); }} sort={sort} sortOptions={[{ key: 'name', label: 'User' }, { key: 'departments', label: 'Departments' }, { key: 'roles', label: 'Roles' }, { key: 'manager', label: 'Reports to' }, { key: 'status', label: 'Status' }]}>
            <FilterField label="Department">
              <NeuSelect value={deptFilter} onChange={setDeptFilter} options={[{ value: '', label: 'All departments' }, ...(departments ?? []).map((d: any) => ({ value: d.id, label: d.name }))]} style={{ width: '100%' }} />
            </FilterField>
            <FilterField label="Role">
              <NeuSelect value={roleFilter} onChange={setRoleFilter} options={[{ value: '', label: 'Any role' }, ...roleNames.map((r) => ({ value: r, label: roleLabel(r) }))]} style={{ width: '100%' }} />
            </FilterField>
            {inactiveCount > 0 && (
              <label className="inline-flex cursor-pointer select-none items-center gap-2 text-sm" style={{ color: 'var(--text-muted)' }}>
                <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="accent-brand-500" />
                Show {inactiveCount} deactivated
              </label>
            )}
          </FilterMenu>
        </div>
        <button type="button" onClick={() => setInviting(true)} className="m-extfab btn-primary !py-1.5 !px-4 !text-xs gap-1.5">
          <UserPlus className="h-3.5 w-3.5" /> Invite user
        </button>
      </div>

      <div className="min-w-0 space-y-3">
        <SortChips always sort={sort} className="px-1" />
        {isLoading && <ContentLoader compact />}
        {!isLoading && sorted.length === 0 && <p className="neu-card text-center text-sm" style={{ color: 'var(--ink-3)' }}>No users match.</p>}
        {sorted.length > 0 && (
          <div className="neu-card !p-0 overflow-x-auto">
            <table className="m-fold neu-table admin-list w-full">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Departments</th>
                  <th>Roles</th>
                  <th>Reports to</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {sorted.map((u) => {
                  const deptIds: string[] = [...new Set([u.primary_department_id, ...(u.department_ids ?? [])])];
                  const levels = roleLevels(u, deptName);
                  const heads = headOf.get(u.id) ?? [];
                  const state = !u.is_active ? { label: 'Deactivated', chip: '' } : u.is_suspended ? { label: 'Suspended', chip: 'chip-amber' } : { label: 'Active', chip: 'chip-green' };
                  return (
                    <tr key={u.id} style={{ opacity: u.is_active ? 1 : 0.65 }}>
                      <td>
                        <span className="flex items-center gap-3">
                          <Avatar name={u.full_name} size={34} />
                          <span className="min-w-0">
                            <button type="button" onClick={() => setOpenId(u.id)} className="block text-left font-extrabold hover:underline" style={{ color: 'var(--ink)' }}>{u.full_name}</button>
                            <span className="block text-xs" style={{ color: 'var(--ink-3)' }}>{u.email} · {formatRegion(u.work_country, u.work_state)}</span>
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className="flex flex-wrap gap-1">
                          {deptIds.map((d) => (
                            <span key={d} className="chip">{heads.includes(d) && <Crown className="h-3 w-3" style={{ color: 'var(--t-amber)' }} />}{deptName(d)}{d === u.primary_department_id && deptIds.length > 1 && <span className="opacity-70">· main</span>}</span>
                          ))}
                        </span>
                      </td>
                      <td>
                        <span className="flex flex-wrap gap-1">
                          {levels.map((l) => (
                            <span key={l.key} className={`chip chip-wrap flex-wrap !gap-x-1 !gap-y-0 ${l.org ? 'chip-violet' : 'chip-blue'}`}><span className="whitespace-nowrap">{l.label}</span>{l.dept && <span className="whitespace-nowrap opacity-75">· {l.dept}</span>}</span>
                          ))}
                        </span>
                      </td>
                      <td className="text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>{managerName(u.manager_id) ?? 'Nobody'}{u.manager_id && u.manager_is_auto ? ' (auto)' : ''}</td>
                      <td><span className={`chip ${state.chip}`}>{state.label}</span></td>
                      <td className="text-right">
                        <button type="button" onClick={() => setOpenId(u.id)} className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs whitespace-nowrap">Manage access</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {inviting && <InviteModal onClose={() => setInviting(false)} onCreated={setOpenId} />}
      {openId && <UserAccessDrawer userId={openId} myId={myId} onClose={() => setOpenId(null)} />}
    </div>
  );
}
