import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, Crown, Info, Users as UsersIcon } from 'lucide-react';
import { Avatar } from '../../components/ui/Avatar';
import { NeuSelect } from '../../components/NeuSelect';
import { EmptyState } from '../../components/EmptyState';
import { useDepartmentsAdmin, useUpdateUser, useUsersAdmin } from '../../features/admin/hooks';
import { canBeManager } from '../../lib/utils/org';
import { ContentLoader } from '../../components/ui/ContentLoader';

interface Person {
  id: string;
  full_name: string;
  email: string;
  manager_id: string | null;
  manager_is_auto: boolean;
  primary_department_id: string;
  is_active: boolean;
  roles: { name: string }[];
}

/** The role shown on a card: Head of Department, Manager, or Employee. */
function roleTitle(p: Person): string {
  const names = new Set(p.roles.map((r) => r.name));
  if (names.has('Head')) return 'Head of Department';
  if (names.has('Manager')) return 'Manager';
  return 'Employee';
}

/**
 * The organisation tree: who reports to whom. An admin can change anyone's manager here. Only people with the Manager or Head role can be
 * picked (give someone the role first to add them to the list). It never changes a person's department, so scores are not affected.
 */
export function OrgTreeAdminPage() {
  const { data, isLoading } = useUsersAdmin();
  const { data: departments } = useDepartmentsAdmin();
  const update = useUpdateUser();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const people = useMemo(() => ((data ?? []) as unknown as Person[]).filter((p) => p.is_active), [data]);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const deptName = (id: string) => ((departments ?? []) as { id: string; name: string }[]).find((d) => d.id === id)?.name ?? '';
  const children = useMemo(() => {
    const map = new Map<string, Person[]>();
    for (const p of people) {
      if (p.manager_id && byId.has(p.manager_id)) map.set(p.manager_id, [...(map.get(p.manager_id) ?? []), p]);
    }
    for (const list of map.values()) list.sort((a, b) => a.full_name.localeCompare(b.full_name));
    return map;
  }, [people, byId]);
  const roots = useMemo(() => people.filter((p) => !p.manager_id || !byId.has(p.manager_id)).sort((a, b) => (children.get(b.id)?.length ?? 0) - (children.get(a.id)?.length ?? 0) || a.full_name.localeCompare(b.full_name)), [people, byId, children]);
  const managers = useMemo(() => people.filter(canBeManager), [people]);

  /** Everyone below a person (they cannot be picked as that person's manager: it would make a circle). */
  const below = (id: string, seen = new Set<string>()): Set<string> => {
    for (const c of children.get(id) ?? []) if (!seen.has(c.id)) { seen.add(c.id); below(c.id, seen); }
    return seen;
  };

  const toggle = (id: string) => setCollapsed((cur) => { const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id); return n; });

  function Node({ p, depth, trail }: { p: Person; depth: number; trail: Set<string> }) {
    const kids = children.get(p.id) ?? [];
    const open = !collapsed.has(p.id);
    const options = managers.filter((m) => m.id !== p.id && !below(p.id).has(m.id));
    const manager = p.manager_id ? byId.get(p.manager_id) : undefined;
    return (
      <li>
        <div data-fold className="neu-card !p-3.5 flex flex-wrap items-center gap-3 rounded-2xl">
          {kids.length > 0 ? (
            <button type="button" onClick={() => toggle(p.id)} aria-label={open ? 'Hide their team' : 'Show their team'} className="nav-icon-btn !h-7 !w-7 shrink-0">
              {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          ) : <span className="w-7 shrink-0" />}
          <Avatar name={p.full_name} size={38} />
          <div className="min-w-0 flex-1 basis-48">
            <p className="flex flex-wrap items-center gap-1.5 font-bold" style={{ color: 'var(--text-primary)' }}>
              {p.full_name}
              {canBeManager(p) && <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: 'color-mix(in srgb, #3d5bff 16%, var(--surface))', color: 'var(--t-blue)' }}><Crown className="h-3 w-3" />{roleTitle(p)}</span>}
            </p>
            <p className="break-words text-xs" style={{ color: 'var(--text-muted)' }}>{roleTitle(p)} · {deptName(p.primary_department_id) || 'No department'}{kids.length > 0 ? ` · ${kids.length} direct report${kids.length === 1 ? '' : 's'}` : ''}</p>
          </div>
          <div data-more className="w-full sm:w-64">
            <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-faint)' }}>
              Reports to{p.manager_id && p.manager_is_auto ? ' (automatic)' : ''}
            </label>
            <NeuSelect
              value={p.manager_id ?? ''}
              onChange={(v) => update.mutate({ id: p.id, data: { manager_id: v || null } })}
              options={[
                { value: '', label: 'Automatic (head of department)' },
                // a manager who no longer holds the role stays visible so the screen never lies
                ...(manager && !options.some((o) => o.id === manager.id) ? [{ value: manager.id, label: `${manager.full_name} (no manager role)` }] : []),
                ...options.map((m) => ({ value: m.id, label: m.full_name })),
              ]}
              style={{ width: '100%' }}
            />
          </div>
        </div>
        {kids.length > 0 && open && depth < 12 && (
          <ul className={`ml-5 mt-2 grid gap-2 border-l-2 pl-4 ${kids.every((k) => !children.get(k.id)?.length) ? 'xl:grid-cols-2' : ''}`} style={{ borderColor: 'var(--line)' }}>
            {kids.filter((k) => !trail.has(k.id)).map((k) => <Node key={k.id} p={k} depth={depth + 1} trail={new Set([...trail, p.id])} />)}
          </ul>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex gap-3 rounded-2xl px-4 py-3 text-sm" style={{ background: 'color-mix(in srgb, var(--brand-tint) 8%, var(--surface))', border: '1px solid color-mix(in srgb, var(--brand-tint) 25%, var(--surface))', color: 'var(--text-muted)' }}>
        <Info className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--brand)' }} />
        <div className="space-y-1">
          <p>Only people with the <strong>Manager</strong> or <strong>Head</strong> role can be picked as a manager ({managers.length} right now: {managers.map((m) => m.full_name).join(', ') || 'nobody'}). To add someone to that list, give them the role in <Link to="/admin/users" className="font-semibold underline">Users</Link>.</p>
          <p>Changing a manager does not change scores.</p>
        </div>
      </div>

      {isLoading ? (
        <ContentLoader />
      ) : people.length === 0 ? (
        <div className="neu-card"><EmptyState icon={<UsersIcon className="h-8 w-8" />} title="No people yet" subtitle="Add people under Users first." /></div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <span>{people.length} people · {managers.length} manager{managers.length === 1 ? '' : 's'}</span>
            <span className="flex gap-3">
              <button type="button" className="font-semibold underline" onClick={() => setCollapsed(new Set())}>Show everyone</button>
              <button type="button" className="font-semibold underline" onClick={() => setCollapsed(new Set(people.filter((p) => (children.get(p.id) ?? []).length > 0).map((p) => p.id)))}>Hide teams</button>
            </span>
          </div>
          <ul className="space-y-3">
            {roots.map((r) => <Node key={r.id} p={r} depth={0} trail={new Set()} />)}
          </ul>
        </>
      )}
    </div>
  );
}
