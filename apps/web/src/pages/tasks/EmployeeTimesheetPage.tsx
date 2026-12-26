import { TimesheetMonth } from '../../features/tasks/TimesheetMonth';
import { MonthStepper } from '../scorecard/MonthStepper';
import { Avatar } from '../../components/ui/Avatar';
import { Fragment, useMemo, useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { finishedInPeriod } from '../../lib/utils/finishedInPeriod';
import { apiClient } from '../../lib/api-client/client';
import { isTaskOverdue } from '../../lib/utils/overdue';
import { FilterBar, SearchBox } from '../../components/ui/FilterBar';
import { usePersistedParams, usePersistedState } from '../../lib/utils/usePersisted';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Users, Clock, ChevronUp, ChevronDown, ChevronsUpDown, UserCircle2, ChevronRight, PhoneCall, ListChecks, ArrowUpRight, Lock, Search } from 'lucide-react';
import { useDepartments, useTimesheetRows, useUsers } from '../../features/tasks/hooks';
import { useCallsSummary } from '../../features/calls/hooks';
import { EmptyState } from '../../components/EmptyState';
import { FilterMenu, FilterField } from '../../components/ui/FilterMenu';
import { NeuSelect } from '../../components/NeuSelect';
import { useRoleScope, useAccessGrant } from '../../lib/permissions/useRoleScope';
import { useSessionStore } from '../../lib/auth/session-store';
import { resolveActiveRoleName } from '../../lib/auth/roles';
import { useFlow } from '../../components/ui/useFlow';
import { useIsMobile } from '../../lib/useIsMobile';
import { PageHeader } from '../../components/ui/PageHeader';
import { DATE_PRESETS, DATE_PRESET_LABEL, presetRange, type DatePreset } from '../../lib/utils/datePresets';
import { useUserPaths } from '../../features/tasks/useRefs';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { FirstName } from '../../components/ui/FirstName';
import type { TimesheetTeamPerson } from '@taskapp/api-client';

/* ─── Types ─────────────────────────────────────────────────────────────── */

type SortKey = 'name' | 'department' | 'total_tasks' | 'active_tasks' | 'done_tasks' | 'task_minutes' | 'call_minutes' | 'hours';
type SortDir = 'asc' | 'desc';

interface EmployeeRow {
  assignee_id: string;
  name: string;
  email: string;
  department_name: string;
  /** Tasks the person has in this period: those still open plus those finished in it (never the cancelled ones). */
  total_tasks: number;
  active_tasks: number;
  done_tasks: number;
  overdue_tasks: number;
  calls: number;
  call_minutes: number;
}

/* ─── Helpers ────────────────────────────────────────────────────────────── */

function fmt(mins: number): string {
  mins = Math.round(mins);
  if (mins <= 0) return '0h';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (m === 0) return `${h}h`;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

const dayLabel = (key: string) => new Date(`${key}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const monthName = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long' });
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/* ─── Sub-components ─────────────────────────────────────────────────────── */

function SortTh({ label, sortKey, current, dir, onSort, className = '' }: { label: string; sortKey: SortKey; current: SortKey | ''; dir: SortDir; onSort: (k: SortKey) => void; className?: string }) {
  const active = current === sortKey;
  return (
    <th onClick={() => onSort(sortKey)} className={`cursor-pointer select-none whitespace-nowrap transition-colors ${className}`} style={{ color: active ? 'var(--ink)' : undefined }}>
      <span className="inline-flex items-center gap-1">
        {label}
        {active ? (dir === 'asc' ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />) : <ChevronsUpDown className="w-3 h-3 shrink-0 opacity-40" />}
      </span>
    </th>
  );
}

/** A figure shown big and bold: always a plain number, never a coloured pill. */
function Figure({ value, bad }: { value: string | number; bad?: boolean }) {
  return (
    <span className="text-xl font-extrabold tabular-nums leading-none" style={{ color: bad ? 'var(--t-coral)' : 'var(--ink)' }}>
      {value}
    </span>
  );
}

/** What opens under a person: the hours on tasks, on calls and both, and a few things worth knowing. */
function PersonDetail({ person, onOpen }: { person: TimesheetTeamPerson | undefined; onOpen: () => void }) {
  if (!person) return <p className="text-sm font-semibold" style={{ color: 'var(--ink-2)' }}>Working out the hours…</p>;
  const longest = person.tasks[0];
  const shortest = person.tasks.length > 1 ? person.tasks[person.tasks.length - 1] : null;
  const elsewhere = person.tasks.filter((t) => t.marks_elsewhere && t.marks_month);
  const nameOf = (t: TimesheetTeamPerson['tasks'][number]) => (t.parent_title ? `${t.title} (in ${t.parent_title})` : t.title);

  const block = (icon: React.ReactNode, label: string, value: string, sub: string) => (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide" style={{ color: 'var(--ink-2)' }}>
        {icon}
        {label}
      </p>
      <p className="mt-1.5 text-2xl font-extrabold tabular-nums leading-none" style={{ color: 'var(--ink)' }}>{value}</p>
      <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>{sub}</p>
    </div>
  );
  const insight = (label: string, title: string, value: string, sub?: string) => (
    <li className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-baseline gap-x-3 text-sm">
      <span className="text-[11px] font-extrabold uppercase tracking-wide" style={{ color: 'var(--ink-2)' }}>{label}</span>
      <span className="min-w-0 break-words font-bold" style={{ color: 'var(--ink)' }}>{title}</span>
      <span className="whitespace-nowrap">
        <span className="font-extrabold tabular-nums" style={{ color: 'var(--ink)' }}>{value}</span>
        {sub && <span className="ml-2 text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>{sub}</span>}
      </span>
    </li>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,27rem)_minmax(0,1fr)]">
      <div className="grid grid-cols-3 gap-4 rounded-2xl p-4" style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}>
        {block(<ListChecks className="h-3.5 w-3.5" />, 'On tasks', fmt(person.task_minutes), `${plural(person.tasks.length, 'task', 'tasks')} · ${plural(person.days_worked, 'day', 'days')}`)}
        {block(<PhoneCall className="h-3.5 w-3.5" />, 'On calls', fmt(person.call_minutes), plural(person.calls, 'call', 'calls'))}
        {block(<Clock className="h-3.5 w-3.5" />, 'Together', fmt(person.total_minutes), 'tasks + calls')}
      </div>
      <div className="min-w-0 flex flex-col justify-center gap-2.5">
        <ul className="space-y-2 max-w-3xl">
          {longest ? insight('Longest', nameOf(longest), fmt(longest.minutes), plural(longest.days, 'day', 'days')) : null}
          {shortest ? insight('Shortest', nameOf(shortest), fmt(shortest.minutes), plural(shortest.days, 'day', 'days')) : null}
          {person.busiest_day ? insight('Busiest day', dayLabel(person.busiest_day.date), fmt(person.busiest_day.minutes)) : null}
          {!longest && person.calls > 0 ? <li className="text-sm font-semibold" style={{ color: 'var(--ink-2)' }}>Only calls in this period, no hours on tasks.</li> : null}
          {!longest && person.calls === 0 ? <li className="text-sm font-semibold" style={{ color: 'var(--ink-2)' }}>No hours on tasks or calls in this period.</li> : null}
        </ul>
        {elsewhere.length > 0 && (
          <p className="text-xs font-semibold leading-snug" style={{ color: 'var(--ink-2)' }}>
            {elsewhere.length === 1
              ? `"${elsewhere[0].title}" ends in ${monthName(elsewhere[0].marks_month!)}, so its marks count in ${monthName(elsewhere[0].marks_month!)}`
              : `${elsewhere.length} of these tasks end in another month, so their marks count in that month`}
            : the hours show here, the score for this period does not move.
          </p>
        )}
        <button type="button" onClick={onOpen} className="self-start inline-flex items-center gap-1 text-xs font-extrabold hover:underline" style={{ color: 'var(--brand)' }}>
          Open the full timesheet <ArrowUpRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/* ─── Main Component ─────────────────────────────────────────────────────── */

const TIMESHEET_ALLOWED_ROLES = new Set(['Manager', 'Head', 'Management', 'Viewer', 'Admin']);

export function EmployeeTimesheetPage() {
  const navigate = useNavigate();
  const bootstrapped = useSessionStore((s) => s.bootstrapped);
  const currentUserForRole = useSessionStore((s) => s.currentUser);
  const activeRoleName = resolveActiveRoleName(currentUserForRole);
  const hasGrant = !!currentUserForRole?.access_grants?.timesheet;
  const canAccessTimesheet = (!!activeRoleName && TIMESHEET_ALLOWED_ROLES.has(activeRoleName)) || hasGrant;

  // Page-level guard: only managers, heads and admins may view the timesheet. It lives in this thin wrapper (not in the
  // page below) so the page's hooks are never skipped when the sign-in finishes loading.
  if (bootstrapped && !canAccessTimesheet) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4 animate-fade-in">
        <div className="w-16 h-16 rounded-2xl bg-red-100 dark:bg-red-950/40 flex items-center justify-center">
          <Lock className="w-8 h-8 text-red-500" />
        </div>
        <div className="text-center">
          <h2 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>Access Restricted</h2>
          <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
            The Timesheet is only available to managers and above.
          </p>
        </div>
        <button onClick={() => navigate('/')} className="btn-primary !px-5 !py-2">
          Back to My Tasks
        </button>
      </div>
    );
  }

  return <EmployeeTimesheetBody />;
}

function EmployeeTimesheetBody() {
  const navigate = useNavigate();
  const paths = useUserPaths();
  const {
    currentUser,
    canViewAllTasks: isManagerRole,
    hasOrgWideAccess: orgWideRole,
    canSwitchDepartment: canSwitchRole,
    effectiveDeptId: roleDeptId,
    ownDeptIds,
  } = useRoleScope();
  // An access grant (given by an admin) can add a team or some people on top of the person's role.
  const grant = useAccessGrant('timesheet');
  const isManagerOrAdmin = isManagerRole || grant.has;
  const hasOrgWideAccess = orgWideRole || grant.org;
  const grantDeptIds = grant.departmentIds;
  const allowedDeptIds = hasOrgWideAccess ? null : [...new Set([...ownDeptIds, ...grantDeptIds])];
  const canSwitchDepartment = canSwitchRole || grant.org || (!!allowedDeptIds && allowedDeptIds.length > 1);
  const effectiveDeptId = (picked: string | undefined) => {
    if (grant.has && !isManagerRole) return picked && (!allowedDeptIds || allowedDeptIds.includes(picked)) ? picked : undefined;
    if (grant.org) return picked || undefined;
    if (isManagerRole && grantDeptIds.length) return picked && allowedDeptIds?.includes(picked) ? picked : roleDeptId(picked && ownDeptIds.includes(picked) ? picked : undefined);
    return roleDeptId(picked);
  };

  const { data: departments } = useDepartments();
  const [selectedDeptId, setSelectedDeptId] = usePersistedState('timesheet.selectedDeptId', '');
  const departmentId = effectiveDeptId(selectedDeptId || undefined) ?? '';
  const [searchParams, setSearchParams] = useSearchParams();
  usePersistedParams('timesheet');
  const urlPeriod = searchParams.get('period');
  const datePreset: DatePreset = (DATE_PRESETS as string[]).includes(urlPeriod ?? '') ? (urlPeriod as DatePreset) : 'month';
  // the chosen period is kept in the address, so the person's page opens on the same period
  const setDatePreset = (p: DatePreset) => setSearchParams((cur) => { const n = new URLSearchParams(cur); n.set('period', p); return n; }, { replace: true });
  const [sortKey, setSortKey] = usePersistedState<SortKey | ''>('timesheet.sortKey', '');
  const [sortDir, setSortDir] = usePersistedState<SortDir>('timesheet.sortDir', 'desc');
  const [search, setSearch] = usePersistedState('timesheet.search', '');
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const toggleOpen = (id: string) => setOpenIds((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // the arrows in the banner pick the month; "This Month" plus an earlier month chosen there
  const [monthStart, setMonthStart] = useState(() => presetRange('month')!.from);
  const monthRange = useMemo(() => {
    const [y, m] = monthStart.split('-').map(Number);
    return { from: monthStart, to: `${monthStart.slice(0, 8)}${new Date(y, m, 0).getDate()}` };
  }, [monthStart]);
  const earlier = datePreset === 'month' && monthStart !== presetRange('month')!.from;
  const tsRange = earlier ? monthRange : presetRange(datePreset);
  const { data: timesheetData, isLoading } = useTimesheetRows({ department_id: departmentId || undefined, from: tsRange?.from, to: tsRange?.to });

  // customer calls for the same period and people
  const { data: callsData } = useCallsSummary({ department_id: departmentId || undefined, from: tsRange?.from, to: tsRange?.to });

  // Group task rows by employee. A person's tasks in the period are the ones still open plus the ones finished in it, so the counts always
  // add up (Tasks = Active + Completed); cancelled tasks are not counted at all.
  const employeeRows = useMemo((): EmployeeRow[] => {
    if (!timesheetData && !callsData) return [];

    const map = new Map<string, EmployeeRow>();
    const blank = (id: string, name: string, email: string, dept: string): EmployeeRow => ({ assignee_id: id, name, email, department_name: dept, total_tasks: 0, active_tasks: 0, done_tasks: 0, overdue_tasks: 0, calls: 0, call_minutes: 0 });

    for (const row of timesheetData ?? []) {
      const key = row.assignee_id ?? '__unassigned__';
      const name = row.assignee_name ?? row.assignee_email ?? 'Unassigned';
      if (!map.has(key)) map.set(key, blank(key, name, row.assignee_email ?? '', row.department_name ?? ''));
      const emp = map.get(key)!;

      const category = row.status?.category;
      if (category === 'cancelled') continue;
      if (category === 'done') {
        if (finishedInPeriod(row as never, tsRange)) {
          emp.done_tasks += 1;
          emp.total_tasks += 1;
        }
        continue;
      }
      emp.active_tasks += 1;
      emp.total_tasks += 1;
      if (row.due_date && isTaskOverdue(row as never)) emp.overdue_tasks += 1;
    }

    // calls: add them to the person's row, and list people who only took calls in this period
    for (const c of callsData?.by_person ?? []) {
      const emp = map.get(c.owner_id) ?? blank(c.owner_id, c.owner_name, c.owner_email, c.department_name);
      emp.calls = c.calls;
      emp.call_minutes = c.minutes;
      map.set(c.owner_id, emp);
    }

    // Non-privileged users see only their own row
    if (!isManagerOrAdmin) {
      const myRow = map.get(currentUser?.id ?? '__unassigned__');
      return myRow ? [myRow] : [];
    }

    return Array.from(map.values());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timesheetData, callsData, isManagerOrAdmin, currentUser?.id, tsRange?.from, tsRange?.to]);

  // hours on tasks and calls, days worked and the hours a day: worked out from the same figures as each person's own timesheet
  const peopleIds = useMemo(() => employeeRows.map((r) => r.assignee_id).filter((id) => id !== '__unassigned__').sort(), [employeeRows]);
  const { data: team, isFetching: teamLoading } = useQuery({
    queryKey: ['timesheet-team', peopleIds, tsRange?.from, tsRange?.to],
    queryFn: () => apiClient.timesheet.team(peopleIds, tsRange?.from, tsRange?.to),
    enabled: peopleIds.length > 0,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
  const teamOf = useMemo(() => new Map((team?.people ?? []).map((p) => [p.user_id, p])), [team]);

  // Filter by search
  const filteredRows = useMemo(() => {
    if (!search.trim()) return employeeRows;
    const q = search.toLowerCase();
    return employeeRows.filter((r) => r.name.toLowerCase().includes(q) || r.department_name.toLowerCase().includes(q));
  }, [employeeRows, search]);

  // Sort
  const handleSort = useCallback(
    (key: SortKey) => {
      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      else {
        setSortKey(key);
        setSortDir(key === 'name' || key === 'department' ? 'asc' : 'desc');
      }
    },
    [sortKey, setSortDir, setSortKey],
  );

  const sortedRows = useMemo(() => {
    const minutes = (r: EmployeeRow) => ({ task: teamOf.get(r.assignee_id)?.task_minutes ?? 0, total: teamOf.get(r.assignee_id)?.total_minutes ?? 0 });
    return [...filteredRows].sort((a, b) => {
      let av: string | number;
      let bv: string | number;
      if (sortKey === 'name') { av = a.name; bv = b.name; }
      else if (sortKey === 'department') { av = a.department_name; bv = b.department_name; }
      else if (sortKey === 'total_tasks') { av = a.total_tasks; bv = b.total_tasks; }
      else if (sortKey === 'active_tasks') { av = a.active_tasks; bv = b.active_tasks; }
      else if (sortKey === 'done_tasks') { av = a.done_tasks; bv = b.done_tasks; }
      else if (sortKey === 'task_minutes') { av = minutes(a).task; bv = minutes(b).task; }
      else if (sortKey === 'call_minutes') { av = a.call_minutes; bv = b.call_minutes; }
      else { av = minutes(a).total; bv = minutes(b).total; }
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return sortKey && sortDir === 'asc' ? cmp : -cmp;
    });
  }, [filteredRows, sortKey, sortDir, teamOf]);

  // the people to pick from: everyone in scope, with or without work in this period (the server decides what may be opened)
  const { data: users } = useUsers(departmentId || undefined, isManagerOrAdmin);
  const bubblePeople = useMemo(() => {
    const senior = (u: any) => u.roles?.some((r: any) => ['Head', 'Admin', 'Management'].includes(r.name));
    const actorIsSenior = hasOrgWideAccess || ['Head', 'Admin', 'Management'].includes(resolveActiveRoleName(currentUser) ?? '');
    const inScope = ((users ?? []) as any[]).filter((u) => isManagerOrAdmin && (!allowedDeptIds || [u.primary_department_id, ...(u.department_ids ?? [])].some((d) => allowedDeptIds.includes(d)) || grant.personIds.includes(u.id)) && (actorIsSenior || !senior(u)));
    const byId = new Map<string, string>(inScope.map((u) => [u.id, u.full_name]));
    for (const r of employeeRows) if (r.assignee_id !== '__unassigned__') byId.set(r.assignee_id, r.name);
    return [...byId].map(([id, name]) => ({ id, name }));
  }, [users, employeeRows, isManagerOrAdmin, hasOrgWideAccess, currentUser, allowedDeptIds, grant.personIds]);

  const isMobile = useIsMobile();
  const flow = useFlow(sortedRows, 8, [tsRange?.from, tsRange?.to, departmentId, search, sortKey, sortDir].join());
  const { data: mySheet } = useQuery({ queryKey: ['timesheet-user', currentUser?.id, monthRange.from, monthRange.to], queryFn: () => apiClient.timesheet.forUser(currentUser!.id, monthRange.from, monthRange.to), enabled: !!currentUser, staleTime: 30_000 });
  // a column heading goes up, then down, then back to the usual order (most hours first)
  const cycle = (key: SortKey) => {
    if (sortKey !== key) { setSortKey(key); setSortDir('asc'); }
    else if (sortDir === 'asc') setSortDir('desc');
    else setSortKey('');
  };
  const head = (key: SortKey, label: string) => (
    <span key={key}><button type="button" data-th="team" aria-pressed={sortKey === key} title={`Sort by ${label}`} onClick={() => cycle(key)}>{label}<i>{sortKey !== key ? '↕' : sortDir === 'asc' ? '↑' : '↓'}</i></button></span>
  );
  const title = `Everyone ${datePreset === 'month' ? `in ${monthName(monthStart)} ${monthStart.slice(0, 4)}` : `· ${DATE_PRESET_LABEL[datePreset]}`}`;

  const filterMenu = (
        <FilterMenu
          activeCount={(datePreset !== 'month' ? 1 : 0) + (canSwitchDepartment && departmentId ? 1 : 0) + (isManagerOrAdmin && search ? 1 : 0)}
          onReset={() => { setDatePreset('month'); setSelectedDeptId(''); setSearch(''); }}
          sort={{ key: sortKey, dir: sortDir, toggle: (k: string) => handleSort(k as SortKey) }}
          sortOptions={[{ key: 'name', label: 'Employee' }, ...(canSwitchDepartment ? [{ key: 'department', label: 'Department' }] : []), { key: 'total_tasks', label: 'Tasks' }, { key: 'active_tasks', label: 'Active' }, { key: 'done_tasks', label: 'Completed' }, { key: 'task_minutes', label: 'Task hours' }, { key: 'call_minutes', label: 'Call hours' }, { key: 'hours', label: 'Total hours' }]}
          align="right"
        >
          <FilterField label="Period">
            <div className="flex flex-wrap gap-1.5">
              {DATE_PRESETS.map((p) => (
                <button key={p} type="button" onClick={() => setDatePreset(p)} className={`pill !py-1 !px-3 !text-xs ${datePreset === p ? 'active' : ''}`}>
                  {DATE_PRESET_LABEL[p]}
                </button>
              ))}
            </div>
          </FilterField>
          {canSwitchDepartment ? (
            <FilterField label="Department">
              <NeuSelect
                value={departmentId}
                onChange={setSelectedDeptId}
                options={[{ value: '', label: 'All Departments' }, ...(departments ?? []).filter((d: any) => !allowedDeptIds || allowedDeptIds.includes(d.id)).map((d: any) => ({ value: d.id, label: d.name }))]}
                placeholder="All Departments"
                style={{ width: '100%' }}
              />
            </FilterField>
          ) : null}
        </FilterMenu>
  );

  const columns = isManagerOrAdmin ? 9 : 8;
  const numTh = 'text-center !px-8 w-[1%]';
  const numTd = 'text-center !px-8';
  const personPath = (id: string) => `${paths.timesheetOf(id)}?${earlier ? `from=${monthRange.from}&to=${monthRange.to}` : `period=${datePreset === 'all' ? 'quarter' : datePreset}`}${departmentId ? `&dept=${departmentId}` : ''}`;
  const openPerson = (id: string) => navigate(personPath(id));
  const top = Math.max(1, ...sortedRows.map((r) => teamOf.get(r.assignee_id)?.total_minutes ?? 0));
  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Clock className="w-5 h-5" />}
        title="Timesheet"
        subtitle={mySheet?.working_hours ?? 'Who worked on what, day by day'}
        actions={<MonthStepper value={{ preset: null, start: monthRange.from, end: monthRange.to }} onChange={(r) => { setMonthStart(r.start); setDatePreset('month'); }} />}
      />

      {currentUser && <TimesheetMonth myId={currentUser.id} people={bubblePeople} from={monthRange.from} to={monthRange.to} detailTo={personPath} />}

      {!isMobile ? (
        <section className="card teamcard">
          <header>
            <h2 className="row"><span className="hicon hi-team"><Users className="i" /></span>{title}</h2>
            <span className="row">
              <span className="fan" tabIndex={0} aria-label={bubblePeople.map((p) => p.name).join(', ')}>
                {bubblePeople.slice(0, 7).map((p) => <Avatar key={p.id} name={p.name} userId={p.id} size={24} className="av" />)}
                {bubblePeople.length > 7 && <b className="av">+{bubblePeople.length - 7}</b>}
              </span>
              <span className="small muted">Click a row for that person's detailed timesheet</span>
              {isManagerOrAdmin && <label className="find"><Search className="i" /><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people" aria-label="Search people" /></label>}
              {filterMenu}
            </span>
          </header>
          {isLoading ? (
            <ContentLoader />
          ) : sortedRows.length === 0 ? (
            <p className="small muted">{search ? `Nobody matches "${search}".` : 'No task data for these filters. Try a longer period or another department.'}</p>
          ) : (
            <>
              <div className="team" ref={flow.box}>
                <div className="tl head-line cols-head">
                  {head('name', 'Employee')}{head('department', 'Department')}{head('total_tasks', 'Tasks')}{head('active_tasks', 'Active')}{head('done_tasks', 'Completed')}{head('task_minutes', 'Task hours')}{head('call_minutes', 'Call hours')}{head('hours', 'Total hours')}
                </div>
                {flow.shown.map((emp) => {
                  const person = teamOf.get(emp.assignee_id);
                  const hours = (m: number | undefined) => (person ? fmt(m ?? 0) : teamLoading ? '…' : '0h');
                  return (
                    <div key={emp.assignee_id} className="tl person-row" role="link" tabIndex={0} aria-label={`Open ${emp.name}'s timesheet`} onClick={() => openPerson(emp.assignee_id)} onKeyDown={(e) => { if (e.key === 'Enter') openPerson(emp.assignee_id); }}>
                      <span className="emp"><Avatar name={emp.name} userId={emp.assignee_id} size={36} className="av l" /><b className="name">{emp.name}</b></span>
                      <span className="muted">{emp.department_name || '–'}</span>
                      <span className="n">{emp.total_tasks}</span>
                      <span className="n">{emp.active_tasks}</span>
                      <span className="n">{emp.done_tasks}</span>
                      <span className="n">{hours(person?.task_minutes)}</span>
                      <span className="n">{fmt(emp.call_minutes)}</span>
                      <span className="total"><b>{hours(person?.total_minutes)}</b><i style={{ width: `${((person?.total_minutes ?? 0) / top) * 100}%` }} /></span>
                    </div>
                  );
                })}
              </div>
              {flow.bar}
            </>
          )}
        </section>
      ) : (
        <>
      <h2 className="text-base font-bold pt-1" style={{ color: 'var(--ink)' }}>Everyone {datePreset === 'month' ? `in ${monthName(monthStart)} ${monthStart.slice(0, 4)}` : `· ${DATE_PRESET_LABEL[datePreset]}`}</h2>

      {/* Filters & Actions */}
      <FilterBar>
        {isManagerOrAdmin && <SearchBox value={search} onChange={setSearch} placeholder="Search people…" />}
        <span className="flex-1" />
        {filterMenu}
      </FilterBar>

      {/* Table */}
      {isLoading ? (
        <ContentLoader />
      ) : sortedRows.length === 0 ? (
        <div className="neu-card p-8 shadow-sm rounded-2xl">
          <EmptyState
            icon={<UserCircle2 className="w-8 h-8 text-[color:var(--ink-3)]" />}
            title="No Employee Data"
            subtitle={search ? `No employees found matching "${search}". Try a different name.` : 'No task data found for the selected filters. Try a broader date range or department.'}
          />
        </div>
      ) : (
        <div className="neu-card !p-0 overflow-hidden min-w-0">
          <div className="overflow-x-auto">
            <table className="m-brief neu-table ts-table">
              <thead>
                <tr className="border-b border-[color:var(--line)]">
                  <th className="w-10" aria-hidden />
                  <SortTh label="Employee" sortKey="name" current={sortKey} dir={sortDir} onSort={handleSort} />
                  {isManagerOrAdmin && <SortTh label="Department" sortKey="department" current={sortKey} dir={sortDir} onSort={handleSort} />}
                  <SortTh label="Tasks" sortKey="total_tasks" current={sortKey} dir={sortDir} onSort={handleSort} className={numTh} />
                  <SortTh label="Active" sortKey="active_tasks" current={sortKey} dir={sortDir} onSort={handleSort} className={numTh} />
                  <SortTh label="Completed" sortKey="done_tasks" current={sortKey} dir={sortDir} onSort={handleSort} className={numTh} />
                  <SortTh label="Task hours" sortKey="task_minutes" current={sortKey} dir={sortDir} onSort={handleSort} className={numTh} />
                  <SortTh label="Call hours" sortKey="call_minutes" current={sortKey} dir={sortDir} onSort={handleSort} className={numTh} />
                  <SortTh label="Total hours" sortKey="hours" current={sortKey} dir={sortDir} onSort={handleSort} className={`${numTh} !pr-6`} />
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((emp) => {
                  const open = openIds.has(emp.assignee_id);
                  const person = teamOf.get(emp.assignee_id);
                  return (
                    <Fragment key={emp.assignee_id}>
                      <tr onClick={() => toggleOpen(emp.assignee_id)} className="cursor-pointer" aria-expanded={open}>
                        <td className="!pl-4 !pr-0 w-10">
                          <ChevronRight className={`h-4 w-4 transition-transform ${open ? 'rotate-90' : ''}`} style={{ color: open ? 'var(--brand)' : 'var(--ink-3)' }} />
                        </td>

                        <td>
                          <div className="flex items-center gap-3">
                            <Avatar name={emp.name} userId={emp.assignee_id} size={34} />
                            <div className="min-w-0">
                              <button type="button" onClick={(e) => { e.stopPropagation(); openPerson(emp.assignee_id); }} className="block text-left font-extrabold leading-snug break-words hover:underline" style={{ color: 'var(--ink)' }}>
                                <FirstName name={emp.name} />
                              </button>
                              {emp.email && <p className="text-[11px] leading-snug break-words" style={{ color: 'var(--ink-3)' }}>{emp.email}</p>}
                            </div>
                          </div>
                        </td>

                        {isManagerOrAdmin && <td className="text-sm font-semibold break-words leading-snug" style={{ color: 'var(--ink-2)' }}>{emp.department_name || '—'}</td>}

                        <td className={numTd}><Figure value={emp.total_tasks} /></td>
                        <td className={numTd}><Figure value={emp.active_tasks} /></td>
                        <td className={numTd}><Figure value={emp.done_tasks} /></td>
                        <td className={`${numTd} whitespace-nowrap`}><Figure value={person ? fmt(person.task_minutes) : teamLoading ? '…' : '0h'} /></td>

                        {/* Customer calls: the time on them, and how many */}
                        <td className={`${numTd} whitespace-nowrap`}>
                          <Figure value={fmt(emp.call_minutes)} />
                          {emp.calls > 0 && <span className="block mt-1 text-[11px] font-semibold" style={{ color: 'var(--ink-2)' }}>{plural(emp.calls, 'call', 'calls')}</span>}
                        </td>

                        <td className={`${numTd} !pr-6 whitespace-nowrap`}>
                          <Figure value={person ? fmt(person.total_minutes) : teamLoading ? '…' : '0h'} />
                          <span className="ts-bar"><i style={{ width: `${((person?.total_minutes ?? 0) / top) * 100}%` }} /></span>
                        </td>
                      </tr>
                      {open && (
                        <tr>
                          <td colSpan={columns} className="!px-5 !py-4" style={{ background: 'var(--surface-2)' }}>
                            <PersonDetail person={person} onOpen={() => openPerson(emp.assignee_id)} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

        </>
      )}

      {isMobile && (
      <p className="text-xs font-semibold leading-relaxed" style={{ color: 'var(--ink-2)' }}>
        Tasks = Active + Completed in this period. Total hours is time on tasks plus time on calls. Open a row for hours on tasks and calls.
        {datePreset === 'all' ? ' All time shows the last 400 days.' : ''}
      </p>
      )}
    </div>
  );
}
