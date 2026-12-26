import { useMemo, useState } from 'react';
import { Crown, Shield, UserPlus, X } from 'lucide-react';
import { BannerActions, FilterBox, Find, Pick, SortPick, Tbl } from '../../components/ui/AdminKit';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { roleLabel } from '@taskapp/shared-types';
import { useTableSort } from '../../components/SortableTable';
import { Avatar } from '../../components/ui/Avatar';
import { CountryStateSelect } from '../../components/CountryStateSelect';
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
  const [statusFilter, setStatusFilter] = usePersistedState('users.statusFilter', '');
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
  const stateOf = (u: any) => (u.is_suspended ? 'Suspended' : u.is_active ? 'Active' : 'Deactivated');
  const q = query.trim().toLowerCase();
  const rows = all.filter(
    (u) =>
      (showInactive || statusFilter || u.is_active !== false) &&
      (!statusFilter || stateOf(u) === statusFilter) &&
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
    status: stateOf,
    seen: (u) => u.last_login_at,
  });

  const rolesOf = (u: any) => roleLevels(u, deptName);

  return (
    <div className="stack">
      <BannerActions>
        <button type="button" onClick={() => setInviting(true)} className="btn"><UserPlus className="i w-4 h-4" />Invite a user</button>
      </BannerActions>
      <FilterBox>
        <Find value={query} onChange={setQuery} placeholder="Search name or email" />
        <Pick value={deptFilter} onChange={setDeptFilter} label="All departments" options={(departments ?? []).map((d: any) => [d.id, d.name])} />
        <Pick value={roleFilter} onChange={setRoleFilter} label="Any role" options={roleNames.map((r) => [r, roleLabel(r)])} />
        <Pick value={statusFilter} onChange={setStatusFilter} label="Any status" options={['Active', 'Suspended', 'Deactivated'].map((s) => [s, s])} />
        {inactiveCount > 0 && <button type="button" className="btn small" aria-pressed={showInactive} onClick={() => setShowInactive(!showInactive)}>{showInactive ? 'Hide' : 'Show'} deactivated ({inactiveCount})</button>}
        <SortPick sort={sort} options={[['name', 'Name'], ['departments', 'Department'], ['roles', 'Role'], ['status', 'Status'], ['seen', 'Last sign-in']]} />
        {(query || deptFilter || roleFilter || statusFilter || showInactive) && <button type="button" className="btn small" onClick={() => { setStatusFilter(''); setShowInactive(false); setDeptFilter(''); setRoleFilter(''); setQuery(''); }}>Clear all</button>}
      </FilterBox>
      {isLoading ? <ContentLoader compact /> : (
        <Tbl
          rows={sorted}
          rowKey={(u: any) => u.id}
          sort={sort}
          size={10}
          none="No one matches these filters."
          dim={(u: any) => !u.is_active}
          cols={[
            { label: 'Name', k: 'name', cell: (u: any) => <><span className="row" style={{ flexWrap: 'nowrap' }}><Avatar name={u.full_name} size={26} /><button type="button" onClick={() => setOpenId(u.id)} className="text-left font-bold">{u.full_name}</button></span><div className="small muted" title={formatRegion(u.work_country, u.work_state)}>{u.email}</div></> },
            { label: 'Roles', k: 'roles', cell: (u: any) => <span className="row" style={{ gap: 4 }}>{[...new Set(rolesOf(u).map((l) => l.label))].map((l) => <span key={l} className="chip">{l === 'Head of Department' ? 'Head' : l}</span>)}</span> },
            { label: 'Department', k: 'departments', cell: (u: any) => <>{deptName(u.primary_department_id)}{headOf.has(u.id) && <Crown className="ml-1 inline h-3 w-3" aria-label="Head of a department" />}</> },
            { label: 'Status', k: 'status', cell: (u: any) => <span className={`chip ${stateOf(u) === 'Active' ? 'green' : 'warn'}`}>{stateOf(u)}</span> },
            { label: 'Last sign-in', k: 'seen', cell: (u: any) => (u.last_login_at ? new Date(u.last_login_at).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–') },
            { label: '', cell: (u: any) => <button type="button" onClick={() => setOpenId(u.id)} className="btn small"><Shield className="i w-4 h-4" />Manage access</button> },
          ]}
        />
      )}

      {inviting && <InviteModal onClose={() => setInviting(false)} onCreated={setOpenId} />}
      {openId && <UserAccessDrawer userId={openId} myId={myId} onClose={() => setOpenId(null)} />}
    </div>
  );
}
