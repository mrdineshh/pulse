import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Shield, Users, Zap } from 'lucide-react';
import { ADMIN_GROUPS, ADMIN_SECTIONS } from './adminSections';
import { useDepartmentsAdmin, usePrioritiesAdmin, useRoles, useUsersAdmin, useWorkflowsAdmin } from '../../features/admin/hooks';
import { apiClient } from '../../lib/api-client/client';
import { CountUp } from '../../components/ui/CountUp';

const GROUP_HEAD = { People: [Users, 'Who is here and what they may do'], Work: [Zap, 'How work moves and is counted'], System: [Shield, 'What runs behind the scenes'] } as const;
const HERO = ['/admin/users', '/admin/departments', '/admin/bug-reports', '/admin/system-health'];
const size = (d: unknown) => (Array.isArray(d) ? d.length : (d as { items?: unknown[] } | undefined)?.items?.length);

export function AdminHomePage() {
  const { data: users } = useUsersAdmin();
  const { data: departments } = useDepartmentsAdmin();
  const { data: roles } = useRoles();
  const { data: workflows } = useWorkflowsAdmin();
  const { data: priorities } = usePrioritiesAdmin();
  const { data: archived } = useQuery({ queryKey: ['tasks', 'archived', 'count'], queryFn: () => apiClient.tasks.listArchived({}) });
  const { data: bugs } = useQuery({ queryKey: ['admin', 'bug-reports'], queryFn: async () => { const r = await apiClient.bugReports.list(); return Array.isArray(r) ? r : []; } });
  const { data: health } = useQuery({ queryKey: ['system-health', 'overview'], queryFn: () => apiClient.systemHealth.overview() });

  // [the number (undefined until it arrives), what it counts]
  const figures: Record<string, [number | undefined, string]> = {
    '/admin/users': [(users as { is_active: boolean }[] | undefined)?.filter((u) => u.is_active).length, 'active people'],
    '/admin/departments': [(departments as { is_active?: boolean }[] | undefined)?.filter((d) => d.is_active !== false).length, 'departments'],
    '/admin/roles': [roles?.length, 'roles'],
    '/admin/workflows': [size(workflows), size(workflows) === 1 ? 'workflow' : 'workflows'],
    '/admin/priorities': [size(priorities), 'priority levels'],
    '/admin/archived-tasks': [size(archived), 'archived'],
    '/admin/bug-reports': [(bugs as { is_resolved?: boolean }[] | undefined)?.filter((b) => !b.is_resolved).length, 'open reports'],
    '/admin/system-health': [health?.open, 'open issues'],
  };
  const figure = (to: string) => (figures[to][0] === undefined ? '\u00a0' : <CountUp value={figures[to][0]!} />);

  return (
    <div>
      <section className="adminhero reveal">
        <div><h1>Admin</h1><p>Everything that runs the organisation</p></div>
        <div className="herofigs">{HERO.map((to) => <Link key={to} to={to}><b className="fig" style={{ minHeight: '1lh' }}>{figure(to)}</b><span>{figures[to][1]}</span></Link>)}</div>
      </section>
      {ADMIN_GROUPS.map(({ title }) => {
        const [GIcon, about] = GROUP_HEAD[title];
        return (
          <section key={title} className={`group g-${title.toLowerCase()}`}>
            <header className="row"><span className="orb"><GIcon className="i" /></span><div><h2>{title}</h2><p className="small muted">{about}</p></div></header>
            <div className="areagrid">
              {ADMIN_SECTIONS.filter((x) => x.group === title).map(({ to, icon: Icon, title: name, description }) => (
                <Link key={to} to={to} className="card areacard reveal">
                  <span className="ghost" aria-hidden><Icon className="i" /></span>
                  <span className="orb"><Icon className="i" /></span>
                  <b>{name}</b>
                  <span className="small muted">{description}</span>
                  <span className="foot">
                    <span className="count in">{figures[to] ? <><span className="fig" style={{ display: 'inline-block', minWidth: '2ch' }}>{figure(to)}</span> {figures[to][1]}</> : 'Open'}</span>
                    <span className="go"><ChevronRight className="i" /></span>
                  </span>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
