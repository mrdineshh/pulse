import { canBeManager } from '../../lib/utils/org';
import { todayLocalISO } from '../../lib/utils/dates';
import { useEffect, useState } from 'react';
import { Ban, Building2, Crown, Eye, Plus, ShieldCheck, Trash2, UserCog, X } from 'lucide-react';
import { ACCESS_FEATURES, GRANT_ROLE_BUNDLES, PERMISSION_GROUPS, PERMISSION_INFO, accessFeatureKeys, grantFeatureDescription, grantFeatureLabel, grantNeedsOrgOrDepartment, permissionKeys, roleLabel } from '@taskapp/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { usePermission } from '../../lib/permissions/usePermission';
import { NeuSelect } from '../../components/NeuSelect';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { CountryStateSelect } from '../../components/CountryStateSelect';
import { appConfirm } from '../../components/ConfirmHost';
import { formatRegion } from '../../lib/utils/region';
import { ContentLoader } from '../../components/ui/ContentLoader';
import {
  useAccessAction,
  useAllUsersAdmin,
  useAssignRole,
  useDeactivateUser,
  useDepartmentsAdmin,
  useReactivateUser,
  useRemoveRole,
  useRoles,
  useUpdateUser,
  useUserAccess,
} from './hooks';
import { Portal } from '../../components/ui/Portal';

const ORG_ROLES = ['Admin', 'Management', 'Viewer'];

function Section({ icon: Icon, title, hint, children }: { icon: typeof Building2; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-[color:var(--line)] bg-white/60 p-4">
      <div className="mb-3 flex items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
        <div>
          <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{title}</h3>
          {hint && <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function Chip({ children, tone = 'slate', onRemove, title }: { children: React.ReactNode; tone?: 'slate' | 'blue' | 'green' | 'red' | 'amber'; onRemove?: () => void; title?: string }) {
  const border = { slate: 'border-[color:var(--line)]', blue: 'border-blue-600', green: 'border-emerald-600', red: 'border-red-600', amber: 'border-amber-500' }[tone];
  return (
    <span title={title} className={`inline-flex items-center gap-1 rounded-full border-2 ${border} bg-[var(--surface)] px-2.5 py-0.5 text-xs font-semibold text-[color:var(--ink)]`}>
      {children}
      {onRemove && (
        <button type="button" onClick={onRemove} className="hover:text-red-500" aria-label="Remove">
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

/**
 * One person's access, all in one panel: profile, the departments they belong to with a role in each
 * (and who heads what), organisation-wide roles, extra or blocked permissions, and suspension.
 */
export function UserAccessDrawer({ userId, myId, onClose }: { userId: string; myId?: string; onClose: () => void }) {
  const { data: access, isLoading } = useUserAccess(userId);
  const { data: users } = useAllUsersAdmin();
  const { data: departments } = useDepartmentsAdmin();
  const { data: roles } = useRoles();
  const assignRole = useAssignRole();
  const removeRole = useRemoveRole();
  const updateUser = useUpdateUser();
  const deactivate = useDeactivateUser();
  const reactivate = useReactivateUser();

  const qc = useQueryClient();
  const canDeletePermanently = usePermission('role.manage');
  const user = (users as any[])?.find((u) => u.id === userId);
  const isMe = userId === myId;

  const addDept = useAccessAction((d: string) => apiClient.userAccess.addDepartment(userId, d), 'Department added');
  const removeDept = useAccessAction((d: string) => apiClient.userAccess.removeDepartment(userId, d), 'Department removed');
  const makePrimary = useAccessAction((d: string) => apiClient.userAccess.setPrimary(userId, d), 'Primary department changed');
  const makeHead = useAccessAction((d: string) => apiClient.userAccess.makeHead(userId, d), 'Now Head of Department');
  const stepDown = useAccessAction((d: string) => apiClient.userAccess.stepDown(userId, d), 'Stepped down as Head');
  const clearOverride = useAccessAction((k: string) => apiClient.userAccess.clearOverride(userId, k), 'Override removed');
  const setOverride = useAccessAction((v: { key: string; effect: 'grant' | 'deny' }) => apiClient.userAccess.setOverride(userId, v.key, v.effect), 'Saved');
  const [overrideKey, setOverrideKey] = useState('');
  const [overrideEffect, setOverrideEffect] = useState<'grant' | 'deny'>('grant');
  const addGrant = useAccessAction((v: { feature: string; scope_type: 'org' | 'department' | 'person'; scope_id?: string; note?: string; expires_at?: string }) => apiClient.userAccess.addGrant(userId, v), 'Access given');
  const removeGrant = useAccessAction((gid: string) => apiClient.userAccess.removeGrant(userId, gid), 'Access removed');
  const suspend = useAccessAction((v: { until?: string; reason?: string }) => apiClient.userAccess.suspend(userId, v), 'Access suspended');
  const restore = useAccessAction(() => apiClient.userAccess.restore(userId), 'Access restored');

  // profile form
  const [name, setName] = useState('');
  const [country, setCountry] = useState('');
  const [state, setState] = useState('');
  const [managerId, setManagerId] = useState('');
  useEffect(() => {
    if (!user) return;
    setName(user.full_name ?? '');
    setCountry(user.work_country ?? '');
    setState(user.work_state ?? '');
    setManagerId(user.manager_is_auto ? '' : user.manager_id ?? '');
  }, [user?.id, user?.full_name, user?.work_country, user?.work_state, user?.manager_id, user?.manager_is_auto]);

  const [roleToAdd, setRoleToAdd] = useState<Record<string, string>>({});
  const [deptToAdd, setDeptToAdd] = useState('');
  const [grantFeature, setGrantFeature] = useState('');
  const [grantScopeType, setGrantScopeType] = useState<'org' | 'department' | 'person'>('department');
  const [grantScopeId, setGrantScopeId] = useState('');
  const [grantUntil, setGrantUntil] = useState('');
  const [grantNote, setGrantNote] = useState('');
  const [suspendUntil, setSuspendUntil] = useState('');
  const [suspendReason, setSuspendReason] = useState('');

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // everything that can be given: views, the abilities of whole roles, and every single permission
  const groupLabel = (g: string) => PERMISSION_GROUPS.find((x) => x.key === g)?.label ?? g;
  const featureOptions = [
    ...accessFeatureKeys.map((k) => ({ value: k, label: `View: ${ACCESS_FEATURES[k].label}` })),
    ...(Object.keys(GRANT_ROLE_BUNDLES) as (keyof typeof GRANT_ROLE_BUNDLES)[]).map((n) => ({ value: `role:${n}`, label: `Role: ${GRANT_ROLE_BUNDLES[n].label}` })),
    ...permissionKeys.map((k) => ({ value: `perm:${k}`, label: `${groupLabel(PERMISSION_INFO[k].group)}: ${PERMISSION_INFO[k].label}` })),
  ];
  const onlyOrgOrDept = !!grantFeature && grantNeedsOrgOrDepartment(grantFeature);
  const roleByName = (n: string) => (roles ?? []).find((r) => r.name === n);
  const assignable = (roles ?? []).filter((r) => !ORG_ROLES.includes(r.name) && r.name !== 'Employee');
  const heldDeptIds = new Set(access?.departments.map((d) => d.department_id));
  const otherDepts = (departments ?? []).filter((d) => d.is_active !== false && !heldDeptIds.has(d.id));
  // only people with the Manager or Head role can be picked (the person's current manager stays listed so the screen never lies)
  const managerOptions = (users as any[] | undefined)?.filter((m) => m.is_active && m.id !== userId && (canBeManager(m) || m.id === user?.manager_id)) ?? [];

  async function saveProfile() {
    if (!name.trim() || !country || !state) return;
    await updateUser.mutateAsync({
      id: userId,
      data: { full_name: name.trim(), work_country: country, work_state: state, manager_id: managerId || null },
    });
  }

  return (
    <Portal><div className="fixed inset-0 z-[9000] flex justify-end bg-black/40 backdrop-blur-[1px]" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} role="dialog" aria-modal="true">
      <div className="h-full w-full max-w-[40rem] overflow-y-auto p-5 shadow-2xl animate-fade-in" style={{ background: 'var(--neu-bg)' }}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>{user?.full_name ?? 'User'}</h2>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{user?.email}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {user && !user.is_active && <Chip tone="red">Deactivated</Chip>}
              {access?.suspension.is_suspended && <Chip tone="amber">Access suspended</Chip>}
              {isMe && <Chip tone="blue">You</Chip>}
            </div>
          </div>
          <button type="button" onClick={onClose} className="nav-icon-btn" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>

        {isLoading || !access ? (
          <ContentLoader compact />
        ) : (
          <div className="space-y-4">
            {/* Profile */}
            <Section icon={UserCog} title="Profile" hint="Name, where they work, and who they report to.">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Full name</label>
                  <input value={name} onChange={(e) => setName(e.target.value)} className="neu-input w-full" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Reports to{user?.manager_id ? ` — now ${managerOptions.find((m) => m.id === user.manager_id)?.full_name ?? 'someone'}${user.manager_is_auto ? ' (automatic)' : ''}` : ''}</label>
                  <NeuSelect
                    value={managerId}
                    onChange={setManagerId}
                    options={[{ value: '', label: 'Automatic' }, ...managerOptions.map((m) => ({ value: m.id, label: m.full_name }))]}
                    style={{ width: '100%' }}
                  />
                  <p className="mt-1 text-[11px]" style={{ color: 'var(--text-faint)' }}>Only managers and heads are listed.</p>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Work location — {formatRegion(country, state) || 'not set'}</label>
                  <CountryStateSelect country={country} state={state} onCountryChange={setCountry} onStateChange={setState} />
                </div>
              </div>
              <div className="mt-3 flex justify-end">
                <button type="button" onClick={saveProfile} disabled={updateUser.isPending} className="btn-primary !py-1.5 !px-4 !text-xs disabled:opacity-50">Save profile</button>
              </div>
            </Section>

            {/* Departments and roles */}
            <Section icon={Building2} title="Departments & roles" hint="One role for each department.">
              <div className="space-y-3">
                {access.departments.map((d) => {
                  const held = new Set(d.roles.map((r) => r.name));
                  const addable = assignable.filter((r) => !held.has(r.name));
                  return (
                    <div key={d.department_id} className="rounded-xl border border-[color:var(--line)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{d.name}</span>
                          {d.is_primary && <Chip tone="blue">Primary</Chip>}
                          {d.is_head && <Chip tone="amber"><Crown className="h-3 w-3 text-amber-500" /> Head</Chip>}
                        </div>
                        <div className="flex flex-wrap gap-2 text-xs">
                          {d.is_head ? (
                            <button type="button" onClick={() => stepDown.mutate(d.department_id)} className="font-semibold text-[color:var(--ink-3)] hover:underline">Step down as Head</button>
                          ) : (
                            <button type="button" onClick={() => makeHead.mutate(d.department_id)} className="font-semibold text-blue-600 hover:underline">Make Head of Department</button>
                          )}
                          {!d.is_primary && (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (await appConfirm({ title: `Move to ${d.name}?`, message: `${d.name} becomes their department and they leave the current one.`, confirmLabel: 'Move', variant: 'warning' })) makePrimary.mutate(d.department_id);
                                }}
                                className="font-semibold text-blue-600 hover:underline"
                              >
                                Make primary
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (await appConfirm({ title: `Remove from ${d.name}?`, message: 'They lose every role they hold in this department.', confirmLabel: 'Remove', variant: 'danger' })) removeDept.mutate(d.department_id);
                                }}
                                className="font-semibold text-red-600 hover:underline"
                              >
                                Remove
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {d.roles.map((r) =>
                          r.name === 'Employee' ? (
                            <Chip key={r.role_id} title="Everyone is an Employee in their departments">{roleLabel(r.name)}</Chip>
                          ) : (
                            <Chip key={r.role_id} tone="blue" onRemove={() => removeRole.mutate({ userId, roleId: r.role_id, departmentId: d.department_id })}>
                              {roleLabel(r.name)}
                            </Chip>
                          ),
                        )}
                      </div>
                      {addable.length > 0 && (
                        <div className="mt-2 flex items-center gap-2">
                          <NeuSelect
                            value={roleToAdd[d.department_id] ?? ''}
                            onChange={(v) => setRoleToAdd((p) => ({ ...p, [d.department_id]: v }))}
                            options={addable.map((r) => ({ value: r.id, label: roleLabel(r.name) }))}
                            placeholder="Add a role in this department…"
                            compact
                            style={{ minWidth: '15rem' }}
                          />
                          <button
                            type="button"
                            disabled={!roleToAdd[d.department_id] || assignRole.isPending}
                            onClick={async () => {
                              await assignRole.mutateAsync({ userId, roleId: roleToAdd[d.department_id], departmentId: d.department_id });
                              setRoleToAdd((p) => ({ ...p, [d.department_id]: '' }));
                                            }}
                            className="btn-primary !py-1 !px-3 !text-xs disabled:opacity-40"
                          >
                            Add
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {otherDepts.length > 0 && (
                <div className="mt-3 flex items-center gap-2">
                  <NeuSelect value={deptToAdd} onChange={setDeptToAdd} options={otherDepts.map((d) => ({ value: d.id, label: d.name }))} placeholder="Add to another department…" compact style={{ minWidth: '15rem' }} />
                  <button
                    type="button"
                    disabled={!deptToAdd}
                    onClick={() => { addDept.mutate(deptToAdd); setDeptToAdd(''); }}
                    className="btn-neu !py-1 !px-3 !text-xs gap-1 disabled:opacity-40"
                  >
                    <Plus className="h-3 w-3" /> Add department
                  </button>
                </div>
              )}
            </Section>

            {/* Org-wide */}
            <Section icon={ShieldCheck} title="Organisation-wide access" hint="The ladder is Employee → Manager → Head of Department → Management → Admin. Viewer stands on its own: it only looks, and replaces every other role.">
              <div className="flex flex-wrap gap-2">
                {ORG_ROLES.map((n) => {
                  const role = roleByName(n);
                  const has = access.org_roles.some((r) => r.name === n);
                  if (!role) return null;
                  const locked = n === 'Admin' && isMe;
                  return (
                    <button
                      key={n}
                      type="button"
                      disabled={locked}
                      title={locked ? 'You cannot remove your own Admin role' : undefined}
                      onClick={() => (has ? removeRole.mutate({ userId, roleId: role.id }) : assignRole.mutate({ userId, roleId: role.id }))}
                      className={`inline-flex items-center gap-1.5 rounded-lg border-2 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ink)]  disabled:opacity-40 ${has ? 'border-blue-600' : 'border-[color:var(--line)]'}`}
                    >
                      <ShieldCheck className={`h-3.5 w-3.5 ${has ? 'text-blue-600' : 'text-[color:var(--ink-3)]'}`} />
                      {roleLabel(n)} {has ? '— on' : '— off'}
                    </button>
                  );
                })}
              </div>
            </Section>

            {/* Scoped access grants */}
            <Section icon={Eye} title="Extra access for a team or a person" hint="Extra access for this person.">
              <div className="space-y-2">
                {access.grants.length === 0 && access.overrides.length === 0 && <span className="text-xs" style={{ color: 'var(--text-faint)' }}>No extra access given.</span>}
                {access.overrides.map((o) => (
                  <div key={o.permission_key} className="flex items-start justify-between gap-2 rounded-xl border border-[color:var(--line)] px-3 py-2">
                    <div className="min-w-0 text-xs">
                      <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {o.effect === 'grant' ? 'Ability' : 'Blocked'}: {PERMISSION_INFO[o.permission_key as keyof typeof PERMISSION_INFO]?.label ?? o.permission_key} <span style={{ color: 'var(--text-muted)' }}>{o.effect === 'grant' ? 'everywhere' : 'for this person (an older setting)'}</span>
                      </p>
                    </div>
                    <button type="button" onClick={() => clearOverride.mutate(o.permission_key)} className="shrink-0 text-xs font-semibold text-red-600 hover:underline">Remove</button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[12rem] flex-1">
                    <NeuSelect value={overrideKey} onChange={setOverrideKey} options={Object.entries(PERMISSION_INFO).map(([k, v]) => ({ value: k, label: (v as { label: string }).label }))} placeholder="One ability to change…" style={{ width: '100%' }} />
                  </div>
                  <NeuSelect value={overrideEffect} onChange={(v: string) => setOverrideEffect(v as 'grant' | 'deny')} options={[{ value: 'grant', label: 'Allow it' }, { value: 'deny', label: 'Block it' }]} placeholder="Allow it" style={{ width: '9rem' }} />
                  <button type="button" disabled={!overrideKey || setOverride.isPending} onClick={() => setOverride.mutate({ key: overrideKey, effect: overrideEffect }, { onSuccess: () => setOverrideKey('') })} className="btn-primary text-xs disabled:opacity-40">Add</button>
                </div>
                {access.grants.map((g) => (
                  <div key={g.id} className="flex items-start justify-between gap-2 rounded-xl border border-[color:var(--line)] px-3 py-2">
                    <div className="min-w-0 text-xs">
                      <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {grantFeatureLabel(g.feature)} <span style={{ color: 'var(--text-muted)' }}>for</span> {g.scope_name}
                        {g.is_expired && <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-[10px]">Ended</span>}
                      </p>
                      <p style={{ color: 'var(--text-muted)' }}>
                        {g.expires_at ? `Until ${new Date(g.expires_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : 'No end date'}
                        {g.created_by_name ? ` · given by ${g.created_by_name}` : ''}
                        {g.note ? ` · ${g.note}` : ''}
                      </p>
                    </div>
                    <button type="button" onClick={() => removeGrant.mutate(g.id)} className="shrink-0 text-xs font-semibold text-red-600 hover:underline">Remove</button>
                  </div>
                ))}
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <NeuSelect
                  value={grantFeature}
                  onChange={(v) => {
                    setGrantFeature(v);
                    if (grantNeedsOrgOrDepartment(v) && grantScopeType === 'person') { setGrantScopeType('department'); setGrantScopeId(''); }
                  }}
                  options={featureOptions}
                  placeholder="What should they get? (type to search)"
                  compact
                />
                <NeuSelect
                  value={grantScopeType}
                  onChange={(v) => { setGrantScopeType(v as 'org' | 'department' | 'person'); setGrantScopeId(''); }}
                  options={[{ value: 'department', label: 'For one department' }, ...(onlyOrgOrDept ? [] : [{ value: 'person', label: 'For one person' }]), { value: 'org', label: 'For everyone' }]}
                  compact
                />
                {grantScopeType === 'department' && (
                  <NeuSelect value={grantScopeId} onChange={setGrantScopeId} options={(departments ?? []).filter((d) => d.is_active !== false).map((d) => ({ value: d.id, label: d.name }))} placeholder="Which department?" compact />
                )}
                {grantScopeType === 'person' && (
                  <NeuSelect value={grantScopeId} onChange={setGrantScopeId} options={((users as any[]) ?? []).filter((u) => u.is_active && u.id !== userId).map((u) => ({ value: u.id, label: u.full_name }))} placeholder="Which person?" compact />
                )}
                <NeuDatePicker value={grantUntil} onChange={setGrantUntil} min={todayLocalISO()} placeholder="Ends on (optional)" compact style={{ width: '100%' }} />
                <input value={grantNote} onChange={(e) => setGrantNote(e.target.value)} placeholder="Why (optional)" className="neu-input text-xs sm:col-span-2" />
              </div>
              {grantFeature && <p className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>{grantFeatureDescription(grantFeature)}</p>}
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  disabled={!grantFeature || (grantScopeType !== 'org' && !grantScopeId) || addGrant.isPending}
                  onClick={() => {
                    addGrant.mutate({ feature: grantFeature, scope_type: grantScopeType, scope_id: grantScopeType === 'org' ? undefined : grantScopeId, note: grantNote || undefined, expires_at: grantUntil ? `${grantUntil}T23:59:59.000Z` : undefined });
                    setGrantFeature(''); setGrantScopeId(''); setGrantUntil(''); setGrantNote('');
                  }}
                  className="btn-primary !py-1.5 !px-4 !text-xs disabled:opacity-40"
                >
                  Give access
                </button>
              </div>
            </Section>

            {/* Account */}
            <Section icon={Ban} title="Account" hint="Suspend access for a while, or deactivate the account altogether. Nothing is deleted.">
              {access.suspension.is_suspended ? (
                <div className="space-y-2">
                  <p className="text-sm" style={{ color: 'var(--text-primary)' }}>
                    Access is suspended{access.suspension.until ? ` until ${new Date(access.suspension.until).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ' until an admin restores it'}.
                    {access.suspension.reason ? ` Reason: ${access.suspension.reason}` : ''}
                  </p>
                  <button type="button" onClick={() => restore.mutate(undefined as never)} className="btn-primary !py-1.5 !px-4 !text-xs">Restore access now</button>
                </div>
              ) : (
                !isMe && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <NeuDatePicker value={suspendUntil} onChange={setSuspendUntil} min={todayLocalISO()} placeholder="Until (optional)" compact style={{ width: '10rem' }} />
                      <input value={suspendReason} onChange={(e) => setSuspendReason(e.target.value)} placeholder="Reason (optional)" className="neu-input text-xs flex-1 min-w-[10rem]" />
                      <button
                        type="button"
                        onClick={async () => {
                          if (await appConfirm({ title: 'Suspend access?', message: `${user?.full_name} is signed out and cannot use Pulse ${suspendUntil ? 'until the end date' : 'until you restore access'}.`, confirmLabel: 'Suspend', variant: 'warning' })) {
                            suspend.mutate({ until: suspendUntil ? `${suspendUntil}T23:59:59.000Z` : undefined, reason: suspendReason || undefined });
                            setSuspendUntil('');
                            setSuspendReason('');
                          }
                        }}
                        className="btn-neu !py-1.5 !px-3 !text-xs gap-1"
                      >
                        <Ban className="h-3.5 w-3.5" /> Suspend access
                      </button>
                    </div>
                  </div>
                )
              )}
              {user && !isMe && (
                <div className="mt-3 border-t border-[color:var(--line)] pt-3">
                  {user.is_active ? (
                    <button
                      type="button"
                      onClick={async () => {
                        if (await appConfirm({ title: `Deactivate ${user.full_name}?`, message: 'They can no longer sign in. Their tasks and history are kept.', confirmLabel: 'Deactivate', variant: 'danger' })) {
                          await deactivate.mutateAsync(user.id);
                          onClose();
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border-2 border-red-600 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ink)]"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-600" /> Deactivate account
                    </button>
                  ) : null}
                  {user.is_active && canDeletePermanently && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (await appConfirm({ title: `Delete ${user.full_name} permanently?`, message: 'Erases their account and hands open work to their manager. This cannot be undone.', confirmLabel: 'Delete permanently', variant: 'danger' })) {
                          const r = await apiClient.users.deletePermanently(user.id);
                          toast.success(r.message);
                          await qc.invalidateQueries();
                          onClose();
                        }
                      }}
                      className="ml-2 inline-flex items-center gap-1.5 rounded-lg border-2 border-red-600 bg-red-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete permanently
                    </button>
                  )}
                  {!user.is_active && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" onClick={() => reactivate.mutate(user.id)} className="btn-primary !py-1.5 !px-4 !text-xs">Reactivate account</button>
                      {canDeletePermanently && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (await appConfirm({ title: `Delete ${user.full_name} permanently?`, message: 'Erases their account and unassigns their tasks. This cannot be undone.', confirmLabel: 'Delete permanently', variant: 'danger' })) {
                              const r = await apiClient.users.deletePermanently(user.id);
                              toast.success(r.message);
                              await qc.invalidateQueries();
                              onClose();
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border-2 border-red-600 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ink)]"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-red-600" /> Delete permanently
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </Section>
          </div>
        )}
      </div>
    </div></Portal>
  );
}
