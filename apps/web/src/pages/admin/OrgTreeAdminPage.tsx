import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { BannerActions, Empty } from '../../components/ui/AdminKit';
import { Popup } from '../../components/ui/Popup';
import { Avatar } from '../../components/ui/Avatar';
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
  const [personId, setPersonId] = useState<string | null>(null);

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

  const setOpen = (id: string, open: boolean) => setCollapsed((cur) => {
    if (cur.has(id) !== open) return cur;
    const n = new Set(cur);
    open ? n.delete(id) : n.add(id);
    return n;
  });

  const label = (p: Person) => (
    <span className="node">
      <span className="row" style={{ flexWrap: 'nowrap' }}><Avatar name={p.full_name} size={26} />{p.full_name}</span>
      <span className="small muted">{roleTitle(p)} · {deptName(p.primary_department_id) || 'No department'}</span>
    </span>
  );

  const node = (p: Person, trail: Set<string>): ReactNode => {
    const kids = trail.has(p.id) ? [] : children.get(p.id) ?? [];
    if (!kids.length) return <li key={p.id} data-note={p.id}>{label(p)}</li>;
    return (
      <li key={p.id}>
        <details open={!collapsed.has(p.id)} onToggle={(e) => setOpen(p.id, e.currentTarget.open)}>
          <summary>{label(p)}<span className="fan" style={{ marginLeft: 8 }}>{kids.slice(0, 4).map((k) => <Avatar key={k.id} name={k.full_name} size={24} />)}</span><span className="chip">{kids.length} in team</span></summary>
          <ul>{kids.map((k) => node(k, new Set([...trail, p.id])))}</ul>
        </details>
      </li>
    );
  };

  const leads = roots.filter((r) => children.get(r.id)?.length);
  const alone = roots.filter((r) => !children.get(r.id)?.length);
  const person = personId ? byId.get(personId) : undefined;
  const options = person ? managers.filter((m) => m.id !== person.id && !below(person.id).has(m.id)) : [];
  const manager = person?.manager_id ? byId.get(person.manager_id) : undefined;

  return (
    <div className="stack">
      <BannerActions>
        <span className="row">
          <button type="button" className="btn small" onClick={() => setCollapsed(new Set())}>Show everyone</button>
          <button type="button" className="btn small" onClick={() => setCollapsed(new Set(people.filter((p) => children.get(p.id)?.length).map((p) => p.id)))}>Hide teams</button>
          <button type="button" className="btn small" onClick={() => setPersonId('')}><Users className="i w-4 h-4" />Change reporting line</button>
        </span>
      </BannerActions>

      {isLoading ? (
        <ContentLoader />
      ) : people.length === 0 ? (
        <Empty title="No people yet">Add people under Users first.</Empty>
      ) : (
        <>
          {leads.length > 0 && <section className="card"><header><h2 className="row">Reporting lines</h2></header><ul className="tree">{leads.map((u) => node(u, new Set()))}</ul></section>}
          {alone.length > 0 && <section className="card"><header><h2 className="row">No reporting line set</h2></header><ul className="tree loose">{alone.map((u) => node(u, new Set()))}</ul></section>}
        </>
      )}

      {personId !== null && (
        <Popup title="Change reporting line" onClose={() => setPersonId(null)}>
          <label className="stack" style={{ gap: 6 }}><b className="small">Person</b>
            <select className="field" value={personId} onChange={(e) => setPersonId(e.target.value)}>
              <option value="">Choose a person…</option>
              {[...people].sort((a, b) => a.full_name.localeCompare(b.full_name)).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
          </label>
          {person && (
            <label className="stack" style={{ gap: 6 }}><b className="small">Reports to{person.manager_id && person.manager_is_auto ? ' (automatic)' : ''}</b>
              <select className="field" value={person.manager_id ?? ''} disabled={update.isPending} onChange={(e) => update.mutate({ id: person.id, data: { manager_id: e.target.value || null } })}>
                <option value="">Automatic (head of department)</option>
                {/* a manager who no longer holds the role stays visible so the screen never lies */}
                {manager && !options.some((o) => o.id === manager.id) && <option value={manager.id}>{manager.full_name} (no manager role)</option>}
                {options.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
              </select>
            </label>
          )}
          <p className="small muted">Only people with the Manager or Head role can be picked. To add someone to that list, give them the role in <Link to="/admin/users">Users</Link>. Changing a manager does not change scores.</p>
        </Popup>
      )}
    </div>
  );
}
