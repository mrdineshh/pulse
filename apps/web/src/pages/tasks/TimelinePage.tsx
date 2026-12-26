import { finishedInPeriod } from '../../lib/utils/finishedInPeriod';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';
import { StatTile } from '../../components/ui/StatTile';
import { Avatar } from '../../components/ui/Avatar';
import { useMemo, useCallback, useState, useEffect } from 'react';
import { Pager } from '../../components/ui/Pager';
import { useFilledHours } from '../../features/tasks/useFilledHours';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { FilterBar, QuickChips } from '../../components/ui/FilterBar';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { isTaskOverdue } from '../../lib/utils/overdue';
import { Link } from 'react-router-dom';
import { AlertTriangle, Calendar, Check, Play, Phone, AlertCircle, CheckCircle2, CircleDot, RotateCcw, Clock, Table2, ChevronUp, ChevronDown, ChevronsUpDown, Building2, Lock } from 'lucide-react';
import { useDepartments, useTimesheetRows, useUsers } from '../../features/tasks/hooks';
import { useCallsSummary } from '../../features/calls/hooks';
import { EmptyState } from '../../components/EmptyState';
import { FilterMenu, FilterField } from '../../components/ui/FilterMenu';
import { NeuSelect } from '../../components/NeuSelect';
import { useRoleScope } from '../../lib/permissions/useRoleScope';
import { DATE_PRESETS, DATE_PRESET_LABEL, presetRange, type DatePreset } from '../../lib/utils/datePresets';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { FirstName } from '../../components/ui/FirstName';
import { PageHeader } from '../../components/ui/PageHeader';
import { Tiles, type Figure } from '../../components/ui/Tiles';
import { useFlow } from '../../components/ui/useFlow';
import { useIsMobile } from '../../lib/useIsMobile';
import { stageOf } from '../../lib/utils/stage';

/* ─── Types ────────────────────────────────────────────────────────────── */

type SortKey = 'title' | 'assignee' | 'department' | 'status' | 'start_date' | 'due_date' | 'hours';
type SortDir = 'asc' | 'desc';

/* ─── Constants ─────────────────────────────────────────────────────────── */

/* ─── Helpers ───────────────────────────────────────────────────────────── */

function fmt(mins: number): string {
  if (mins <= 0) return '0h';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function fmtDate(d: string | null | Date | undefined): string {
  if (!d) return '—';
  return new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

function statusBadgeStyle(category: string): string {
  const map: Record<string, string> = {
    todo: 'bg-[var(--surface)] text-[color:var(--ink)] border-2 border-slate-400',
    in_progress: 'bg-[var(--surface)] text-[color:var(--ink)] border-2 border-blue-600',
    done: 'bg-[var(--surface)] text-[color:var(--ink)] border-2 border-emerald-600',
    cancelled: 'bg-[var(--surface)] text-[color:var(--ink)] border-2 border-slate-400',
  };
  return map[category] ?? map.todo;
}

/* ─── Main Component ─────────────────────────────────────────────────────── */

export function TimelinePage() {
  const { data: departments } = useDepartments();
  const [selectedDeptId, setSelectedDeptId] = usePersistedState('timeline.selectedDeptId', '');
  const [datePreset, setDatePreset] = usePersistedState<DatePreset>('timeline.datePreset', 'month');
  const [assigneeFilter, setAssigneeFilter] = usePersistedState('timeline.assigneeFilter', '');
  const [sortKey, setSortKey] = usePersistedState<SortKey>('timeline.sortKey', 'due_date');
  const [sortDir, setSortDir] = usePersistedState<SortDir>('timeline.sortDir', 'asc');

  const {
    currentUser,
    // every role above Employee: Manager, Head, Management and Admin
    canViewAllTasks: isHigherRole,
    hasOrgWideAccess,
    canSwitchDepartment,
    effectiveDeptId,
    ownDeptIds,
  } = useRoleScope();

  // For employees/managers the department is always locked to their own dept.
  // (an employee's team is their primary department, the same as the server's team view)
  const departmentId = isHigherRole ? effectiveDeptId(selectedDeptId || undefined) : currentUser?.primary_department_id ?? undefined;
  const lockedDeptName = !hasOrgWideAccess
    ? departments?.find((d) => d.id === departmentId)?.name
    : undefined;

  // Timesheet data
  const tsRange = presetRange(datePreset);
  const hoursLabel = datePreset === 'month' ? 'Hours this month' : 'Hours in period';
  const { data: tsRows, isLoading: tsLoading, refetch } = useTimesheetRows({
    // an employee sends none: the server's scope already holds the team, and naming one would hide their own work elsewhere
    department_id: (isHigherRole && departmentId) || undefined,
    from: tsRange?.from,
    to: tsRange?.to,
    user_id: (isHigherRole && assigneeFilter) || undefined,
    team: '1',
  });

  const { data: callsTs } = useCallsSummary({ department_id: (isHigherRole && departmentId) || undefined, owner_id: assigneeFilter || undefined, from: tsRange?.from, to: tsRange?.to, team: '1' }, true);

  // an employee's hours a day on a task: the same figure as the Hours a day column of the Timesheet
  const { data: myAverages } = useQuery({
    queryKey: ['timesheet-averages', currentUser?.id, tsRange?.from, tsRange?.to],
    queryFn: () => apiClient.timesheet.averages([currentUser!.id], tsRange?.from, tsRange?.to),
    enabled: !isHigherRole && !!currentUser?.id,
  });
  const mine = myAverages?.[0];

  const filled = useFilledHours(tsRows, tsRange);
  // an employee picks a teammate from the rows themselves, so the list of names stays whole
  const timesheetData = useMemo(() => (!isHigherRole && assigneeFilter ? filled?.filter((r) => r.assignee_id === assigneeFilter) : filled), [filled, isHigherRole, assigneeFilter]);

  // Members for assignee filter (manager/head/admin only)
  const { data: users } = useUsers(isHigherRole ? departmentId || undefined : undefined, isHigherRole);
  const members = isHigherRole ? users : [...new Map((tsRows ?? []).filter((r) => r.assignee_id && !r.assignee_name?.includes(', ')).map((r) => [r.assignee_id!, { id: r.assignee_id!, full_name: r.assignee_name }])).values()];

  // Timesheet sort
  const handleSort = useCallback(
    (key: SortKey) => {
      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      else { setSortKey(key); setSortDir(key === 'hours' ? 'desc' : 'asc'); }
    },
    [sortKey],
  );

  const sortedTimesheet = useMemo(() => {
    if (!timesheetData) return [];
    return [...timesheetData].sort((a, b) => {
      let av: unknown, bv: unknown;
      if (sortKey === 'title') { av = a.title; bv = b.title; }
      else if (sortKey === 'assignee') { av = a.assignee_name ?? ''; bv = b.assignee_name ?? ''; }
      else if (sortKey === 'department') { av = a.department_name ?? ''; bv = b.department_name ?? ''; }
      else if (sortKey === 'status') { av = a.status?.label ?? ''; bv = b.status?.label ?? ''; }
      else if (sortKey === 'start_date') { av = a.start_date ?? ''; bv = b.start_date ?? ''; }
      else if (sortKey === 'due_date') { av = (a as { effective_due_date?: string | null }).effective_due_date ?? a.due_date ?? ''; bv = (b as { effective_due_date?: string | null }).effective_due_date ?? b.due_date ?? ''; }
      else { av = a.total_logged_minutes; bv = b.total_logged_minutes; }
      const cmp = String(av).localeCompare(String(bv), undefined, { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [timesheetData, sortKey, sortDir]);

  const [page, setPage] = useState(0);
  const [callPage, setCallPage] = useState(0);
  useEffect(() => { setPage(0); setCallPage(0); }, [datePreset, departmentId, assigneeFilter, sortKey, sortDir]);

  // for managers and above: what was finished in the period, and what is running or waiting now
  const work = useMemo(() => {
    const rows = timesheetData ?? [];
    const flag = (r: (typeof rows)[number], camel: string, snake: string) => !!((r.status as any)?.[camel] || (r.status as any)?.[snake]);
    const open = rows.filter((r) => r.status?.category !== 'done' && r.status?.category !== 'cancelled');
    const review = open.filter((r) => flag(r, 'isReviewStatus', 'is_review_status')).length;
    const hold = open.filter((r) => flag(r, 'requiresHoldReason', 'requires_hold_reason')).length;
    const running = open.filter((r) => r.status?.category === 'in_progress' && !flag(r, 'isReviewStatus', 'is_review_status') && !flag(r, 'requiresHoldReason', 'requires_hold_reason')).length;
    const finished = rows.filter((r) => finishedInPeriod(r as never, tsRange)).length;
    return { finished, running, review, hold };
  }, [timesheetData, tsRange]);

  // overdue among the tasks listed
  const overdueCount = useMemo(
    () => (timesheetData ?? []).filter((r) => r.status?.category !== 'done' && r.status?.category !== 'cancelled' && r.due_date && isTaskOverdue(r)).length,
    [timesheetData],
  );

  const isMobile = useIsMobile();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const flow = useFlow(sortedTimesheet, 10, [datePreset, departmentId, assigneeFilter, sortKey, sortDir].join());
  const calls = useFlow(callsTs?.by_person ?? [], 8, [datePreset, departmentId, assigneeFilter].join());
  const spent = (m: number) => `${Math.floor(m / 60)}h ${m % 60}m`;
  const several = canSwitchDepartment;
  const shownDepts = hasOrgWideAccess ? departments : departments?.filter((d) => ownDeptIds.includes(d.id));
  const wait = (n: number) => (tsLoading ? '…' : n);
  const overdueTile: Figure = { label: 'Overdue', value: wait(overdueCount), note: 'past the end date', color: 'coral', icon: AlertTriangle };
  const finishedTile: Figure = { label: 'Finished', value: wait(work.finished), note: 'tasks and subtasks, this period', color: 'green', icon: Check };
  const runningTile: Figure = { label: 'In progress', value: wait(work.running), note: 'being worked on now', color: 'brand', icon: Play };
  const figures: Figure[] = isHigherRole
    ? [finishedTile, runningTile, { label: 'Waiting', value: wait(work.review + work.hold), note: `${work.review} to review · ${work.hold} on hold`, color: 'violet', icon: Clock }, overdueTile]
    : [{ label: 'Your hours a day on a task', value: tsLoading ? '…' : fmt(mine?.per_task_day_minutes ?? 0), note: mine?.days_worked ? `${fmt(mine.per_day_minutes)} a day in all, over ${mine.days_worked} day${mine.days_worked === 1 ? '' : 's'}` : 'no days worked in this period', color: 'violet', icon: Clock }, finishedTile, runningTile, overdueTile];
  const head = (key: SortKey, label: string) => (
    <span key={key}><button type="button" aria-pressed={sortKey === key} title={`Sort by ${label}`} onClick={() => handleSort(key)}>{label}<i>{sortKey !== key ? '↕' : sortDir === 'asc' ? '↑' : '↓'}</i></button></span>
  );
  const memberOptions = (members as any[]) ?? [];

  if (!isMobile) return (
    <div className="stack">
      <PageHeader
        title="Timeline"
        icon={<Calendar className="w-5 h-5" />}
        subtitle={hasOrgWideAccess ? "Your teams' tasks and the hours behind them" : "Your team's tasks and the hours behind them"}
        actions={<>
          <button type="button" className="btn small" onClick={() => void refetch()}><RotateCcw className="i" />Refresh</button>
          {canSwitchDepartment && isHigherRole ? (
            <select className="field" aria-label="Department" value={selectedDeptId} onChange={(e) => setSelectedDeptId(e.target.value)}>
              <option value="">All departments</option>
              {(shownDepts ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          ) : <span className="teamname">{lockedDeptName}</span>}
        </>}
      />
      <Tiles figures={figures} />
      <div className="card filterbox">
        <div className="row between">
          <div className="seg" role="group" aria-label="Date range">
            {DATE_PRESETS.map((p) => <button key={p} type="button" aria-pressed={datePreset === p} onClick={() => setDatePreset(p)}>{DATE_PRESET_LABEL[p]}</button>)}
          </div>
          <span className="row">
            <span className="small muted">{sortedTimesheet.length} task{sortedTimesheet.length === 1 ? '' : 's'}</span>
            <button type="button" className={`btn small ${filtersOpen ? 'primary' : ''}`} aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>Filters{assigneeFilter ? ' (1)' : ''}</button>
          </span>
        </div>
        {filtersOpen && (
          <div className="filterline">
            <select className="field" aria-label="Member" value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
              <option value="">Everyone</option>
              {memberOptions.map((m: any) => <option key={m.id} value={m.id}>{m.full_name ?? m.email}</option>)}
            </select>
            {(assigneeFilter || datePreset !== 'month') && <button type="button" className="btn" onClick={() => { setDatePreset('month'); setAssigneeFilter(''); }}>Clear all</button>}
          </div>
        )}
      </div>

      {callsTs && callsTs.total_calls > 0 && (
        <section className="card">
          <header>
            <h2 className="row"><span className="hicon hi-phone"><Phone className="h-4 w-4" /></span>Customer calls</h2>
            <span className="teamname">{callsTs.total_calls} call{callsTs.total_calls === 1 ? '' : 's'} · {spent(callsTs.total_minutes)}</span>
          </header>
          <div className="callgrid" ref={calls.box}>
            {calls.shown.map((p) => (
              <div key={p.owner_id} className="callrow">
                <Avatar name={p.owner_name} userId={p.owner_id} size={24} />
                <b><FirstName name={p.owner_name} /></b>
                <span className="num">{p.calls} · {spent(p.minutes)}{p.pending_details > 0 ? ` · ${p.pending_details} to fill in` : ''}</span>
              </div>
            ))}
          </div>
          {calls.bar}
        </section>
      )}

      {tsLoading ? <ContentLoader /> : sortedTimesheet.length === 0 ? (
        <section className="card"><div className="empty greet"><b>Nothing to show</b>No tasks in this period. Try a longer period.</div></section>
      ) : (
        <>
          <div className="tbl" style={{ ['--n' as string]: several ? 6 : 5 }} ref={flow.box}>
            <div className="tr th cols-head">
              {head('title', 'Task')}{head('assignee', 'Assignee')}{several && head('department', 'Department')}{head('status', 'Status')}{head('start_date', 'Start')}{head('due_date', 'Due date')}{head('hours', hoursLabel)}
            </div>
            {flow.shown.map((row) => {
              const due = (row as { effective_due_date?: string | null }).effective_due_date ?? row.due_date;
              const late = row.status?.category !== 'done' && row.status?.category !== 'cancelled' && !!row.due_date && isTaskOverdue(row);
              const canOpen = isHigherRole || row.assignee_id === currentUser?.id || row.is_mine;
              const stage = row.status ? stageOf(row.status as never) : 'todo';
              return (
                <div key={row.id} className="tr">
                  <div>
                    <span className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
                      {row.priority?.color && <i className="prio" style={{ background: row.priority.color }} title={row.priority.label ?? ''} />}
                      <span>
                        {canOpen ? <Link className="name" to={taskPath(row)} state={taskState(row)}>{row.title}</Link> : <span className="name">{row.title}</span>}
                        {row.parent_title && <span className="subof"> (subtask of {row.parent_title})</span>}
                      </span>
                    </span>
                  </div>
                  <div>{row.assignee_name ? <span className="row small" style={{ flexWrap: 'nowrap' }}><Avatar name={row.assignee_name} userId={row.assignee_id} size={24} /><FirstName name={row.assignee_name} /></span> : 'Unassigned'}</div>
                  {several && <div>{row.department_name ?? '–'}</div>}
                  <div>{row.status ? <span className={`pill s-${stage}`}>{row.status.label}</span> : '–'}</div>
                  <div>{fmtDate(row.start_date)}</div>
                  <div>
                    <span className={late ? 'late' : ''}>{fmtDate(due)}</span>
                    {row.status?.category === 'done' && row.completed_at && <div className="small fin">Finished {fmtDate(row.completed_at)}</div>}
                    {late && <div className="small late">Overdue</div>}
                  </div>
                  <div>
                    <b className="num">{row.total_logged_minutes ? fmt(row.total_logged_minutes) : (row as any).estimate_unit === 'hours' ? 'No time logged' : '0 h'}</b>
                    {row.from_subtasks && <div className="small muted">in subtasks</div>}
                  </div>
                </div>
              );
            })}
          </div>
          {flow.bar}
        </>
      )}
    </div>
  );

  /* ── Timesheet rendering ── */

  const tsContent = (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {isHigherRole ? (
          <>
            <KpiCard icon={<CheckCircle2 className="w-4 h-4" />} label="Finished" value={tsLoading ? '…' : String(work.finished)} sub="tasks and subtasks, this period" color="emerald" />
            <KpiCard icon={<CircleDot className="w-4 h-4" />} label="In progress" value={tsLoading ? '…' : String(work.running)} sub="being worked on now" color="blue" />
            <KpiCard icon={<Clock className="w-4 h-4" />} label="Waiting" value={tsLoading ? '…' : String(work.review + work.hold)} sub={`${work.review} to review · ${work.hold} on hold`} color="violet" />
          </>
        ) : (
          <>
            <KpiCard icon={<Clock className="w-4 h-4" />} label="Your hours a day on a task" value={tsLoading ? '…' : fmt(mine?.per_task_day_minutes ?? 0)} sub={mine?.days_worked ? `${fmt(mine.per_day_minutes)} a day in all, over ${mine.days_worked} day${mine.days_worked === 1 ? '' : 's'}` : 'no days worked in this period'} color="blue" />
            <KpiCard icon={<CheckCircle2 className="w-4 h-4" />} label="Finished" value={tsLoading ? '…' : String(work.finished)} sub="tasks and subtasks, this period" color="emerald" />
            <KpiCard icon={<CircleDot className="w-4 h-4" />} label="In progress" value={tsLoading ? '…' : String(work.running)} sub="being worked on now" color="violet" />
          </>
        )}
        <KpiCard icon={<AlertCircle className="w-4 h-4" />} label="Overdue" value={tsLoading ? '…' : String(overdueCount)} color={overdueCount > 0 ? 'red' : 'slate'} />
      </div>

      {/* Filters */}
      <FilterBar>
        <QuickChips
          label="Date range"
          allowOff={false}
          options={DATE_PRESETS.map((p) => ({ key: p, label: DATE_PRESET_LABEL[p] }))}
          value={datePreset}
          onChange={(k) => k && setDatePreset(k as typeof datePreset)}
        />
        <span className="flex-1" />
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{sortedTimesheet.length} task{sortedTimesheet.length === 1 ? '' : 's'}</span>
        <FilterMenu
          activeCount={(datePreset !== 'month' ? 1 : 0) + (assigneeFilter ? 1 : 0)}
          onReset={() => { setDatePreset('month'); setAssigneeFilter(''); }}
          sort={{ key: sortKey, dir: sortDir, toggle: (k: string) => handleSort(k as any) }}
          sortOptions={[{ key: 'title', label: 'Task' }, { key: 'assignee', label: 'Assignee' }, ...(canSwitchDepartment ? [{ key: 'department', label: 'Department' }] : []), { key: 'status', label: 'Status' }, { key: 'start_date', label: 'Start' }, { key: 'due_date', label: 'Due date' }, { key: 'hours', label: hoursLabel }]}
          align="right"
        >
          <FilterField label="Date range">
            <div className="flex flex-wrap gap-1.5">
              {DATE_PRESETS.map((p) => (
                <button key={p} type="button" onClick={() => setDatePreset(p)} className={`pill !py-1 !px-3 !text-xs ${datePreset === p ? 'active' : ''}`}>
                  {DATE_PRESET_LABEL[p]}
                </button>
              ))}
            </div>
          </FilterField>
          {(members as any[])?.length > 0 && (
            <FilterField label="Member">
              <NeuSelect
                value={assigneeFilter}
                onChange={setAssigneeFilter}
                options={[{ value: "", label: "All Members" }, ...((members as any[]) ?? []).map((m: any) => ({ value: m.id, label: m.full_name ?? m.fullName ?? m.email }))]}
                placeholder="All Members"
                style={{ width: "100%" }}
              />
            </FilterField>
          )}
        </FilterMenu>
      </FilterBar>

      {/* Customer calls in the same period: shown beside the task hours, never added into them */}
      {callsTs && callsTs.total_calls > 0 && (
        <div className="neu-card !p-4 rounded-2xl">
          <div className="flex items-center justify-between gap-3 mb-2">
            <p className="flex items-center gap-2 text-sm font-extrabold" style={{ color: 'var(--ink)' }}><Phone className="w-4 h-4" style={{ color: 'var(--t-blue)' }} /> Customer calls</p>
            <span className="chip chip-blue">{callsTs.total_calls} call{callsTs.total_calls === 1 ? '' : 's'} · {Math.floor(callsTs.total_minutes / 60)}h {callsTs.total_minutes % 60}m</span>
          </div>
          <ul key={callPage} className="grid gap-2 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 h-slide">
            {callsTs.by_person.slice(callPage * 8, callPage * 8 + 8).map((p) => (
              <li key={p.owner_id} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2" style={{ background: 'var(--surface-2)' }}>
                <span className="flex min-w-0 items-center gap-2 break-words text-sm font-semibold" style={{ color: 'var(--ink)' }}><Avatar name={p.owner_name} userId={p.owner_id} size={24} /><FirstName name={p.owner_name} /></span>
                <span className="shrink-0 text-xs font-bold tabular-nums" style={{ color: 'var(--ink-2)' }}>{p.calls} · {Math.floor(p.minutes / 60)}h {p.minutes % 60}m{p.pending_details > 0 ? ` · ${p.pending_details} to fill in` : ''}</span>
              </li>
            ))}
          </ul>
          <Pager page={callPage} size={8} total={callsTs.by_person.length} onPage={setCallPage} />
        </div>
      )}

      {/* Table */}
      {tsLoading ? (
        <ContentLoader />
      ) : sortedTimesheet.length === 0 ? (
        <div className="neu-card p-8 shadow-sm rounded-2xl">
          <EmptyState
            icon={<Table2 className="w-8 h-8 text-[color:var(--ink-3)]" />}
            title="No Timesheet Data"
            subtitle="No tasks found for the selected filters. Try a broader date range or department."
          />
        </div>
      ) : (
        <div className="min-w-0 neu-card !p-0 overflow-hidden admin-page">

          <div className="overflow-x-auto">
            <table className="m-brief m-timeline neu-table w-full table-fixed">
              <thead>
                <tr className="border-b border-[color:var(--line)] bg-[var(--surface-2)]">
                  <SortTh label="Task" sortKey="title" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[28%] pl-5" />
                  <SortTh label="Assignee" sortKey="assignee" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[16%]" />
                  {canSwitchDepartment && <SortTh label="Department" sortKey="department" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[14%]" />}
                  <SortTh label="Status" sortKey="status" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[11%]" />
                  <SortTh label="Start" sortKey="start_date" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[9%]" />
                  <SortTh label="Due Date" sortKey="due_date" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[10%]" />
                  <SortTh label={hoursLabel} sortKey="hours" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[12%] pr-5 text-right" />
                </tr>
              </thead>
              <tbody>
                {sortedTimesheet.slice(page * 10, page * 10 + 10).map((row) => {
                  const isOverdue = row.status?.category !== 'done' && row.due_date && isTaskOverdue(row);
                  const hours = row.total_logged_minutes / 60;
                  const isSelf = row.assignee_id === currentUser?.id;
                  const canOpen = isHigherRole || isSelf || row.is_mine;

                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors group">
                      <td className="pl-5 pr-3">
                        <div className="flex items-center gap-2.5">
                          {row.priority?.color && (
                            <span className="m-prio w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: row.priority.color }} title={row.priority?.label ?? ''} />
                          )}
                          <div className="min-w-0">
                          {canOpen ? (
                            <Link to={taskPath(row)} state={taskState(row)} className="font-medium text-[color:var(--ink)] hover:text-brand-600 dark:hover:text-brand-400 break-words leading-snug transition-colors">
                              {row.title}
                            </Link>
                          ) : (
                            <span className="font-medium text-[color:var(--ink)] break-words leading-snug">{row.title}</span>
                          )}
                          {row.parent_title && <small style={{ color: 'var(--text-faint)' }}> (subtask of {row.parent_title})</small>}
                          </div>
                        </div>
                      </td>
                      <td className="px-3">
                        {row.assignee_name ? (
                          <div className="flex items-center gap-2">
                            <Avatar name={row.assignee_name} userId={row.assignee_id} size={24} />
                            <span className="text-[color:var(--ink-2)] text-xs break-words leading-snug"><FirstName name={row.assignee_name} /></span>
                          </div>
                        ) : (
                          <span className="text-[color:var(--ink-3)] text-xs">Unassigned</span>
                        )}
                      </td>
                      {canSwitchDepartment && <td className="px-3 text-xs break-words leading-snug">
                        {row.department_name ?? '—'}
                      </td>}
                      <td className="px-3">
                        {row.status ? (
                          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${statusBadgeStyle(row.status.category)}`}>
                            {row.status.label}
                          </span>
                        ) : <span className="text-[color:var(--ink-3)]">—</span>}
                      </td>
                      <td className="px-3 text-xs text-[color:var(--ink-3)] whitespace-nowrap">
                        {fmtDate(row.start_date)}
                      </td>
                      <td className="px-3 text-xs whitespace-nowrap">
                        <span className={isOverdue ? 'font-semibold text-red-600 dark:text-red-400' : 'text-[color:var(--ink-3)]'}>
                          {/* the end date it is judged against: days waited On Hold move it, as on every other screen */}
                          {fmtDate((row as { effective_due_date?: string | null }).effective_due_date ?? row.due_date)}
                          {row.status?.category === 'done' && row.completed_at && <span className="block text-[10.5px]" style={{ color: 'var(--t-green)' }}>Finished {fmtDate(row.completed_at)}</span>}
                          {/* the space lets the tag move under the date on a narrow card, instead of the date breaking at a hyphen */}
                          {isOverdue && ' '}
                          {isOverdue && <span className="ml-1 inline-block text-[10px] rounded bg-red-100 dark:bg-red-950/60 px-1 py-0.5 text-red-600 dark:text-red-400">overdue</span>}
                        </span>
                      </td>
                      <td className="pl-3 pr-5 text-right">
                        <span className={`inline-flex items-center justify-end gap-1.5 font-bold tabular-nums ${
                          row.total_logged_minutes === 0
                            ? 'text-slate-300'
                            : hours >= 8
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-[color:var(--ink-2)]'
                        }`}>
                          {row.total_logged_minutes === 0 ? (
                            (row as any).estimate_unit === 'hours' ? <span className="font-normal text-xs text-[color:var(--ink-3)]">No time logged</span> : <span className="text-slate-300">—</span>
                          ) : (
                            <>
                              <Clock className="w-3 h-3 opacity-70" />
                              {fmt(row.total_logged_minutes)}
                            </>
                          )}
                        </span>
                        {row.from_subtasks && <span className="block text-[10.5px]" style={{ color: 'var(--ink-3)' }}>in subtasks</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {!tsLoading && <Pager page={page} size={10} total={sortedTimesheet.length} onPage={setPage} />}
    </div>
  );

  return (
    <div className="space-y-4">
      <TimelineHeader
        departments={hasOrgWideAccess ? departments : departments?.filter((d) => ownDeptIds.includes(d.id))}
        departmentId={selectedDeptId}
        onChange={setSelectedDeptId}
        lockedDeptName={lockedDeptName}
        canSwitchDepartment={canSwitchDepartment && isHigherRole}
        onRefresh={() => refetch()}
      />
      {tsContent}
    </div>
  );
}

/* ─── Sub-components ─────────────────────────────────────────────────────── */

function TimelineHeader({
  departments,
  departmentId,
  onChange,
  onRefresh,
  canSwitchDepartment,
  lockedDeptName,
}: {
  departments?: { id: string; name: string }[];
  departmentId: string;
  onChange: (id: string) => void;
  onRefresh?: () => void;
  canSwitchDepartment: boolean;
  lockedDeptName?: string;
}) {
  return (
    <div className="space-y-3">
      <div className="page-banner m-plain">
        <div className="flex items-center gap-3.5 min-w-0">
          <span className="page-banner-ico"><Calendar className="w-5 h-5" /></span>
          <div>
            <h1>Timeline</h1>
            <p className="text-sm mt-0.5" style={{ color: 'var(--ink-2)' }}>Your team’s tasks and the hours behind them.</p>
          </div>
        </div>
        <div className="relative z-10 flex items-center gap-2">
          {onRefresh && (
            <button
              onClick={onRefresh}
              className="max-md:!hidden inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[color:var(--ink-2)] hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[color:var(--ink-3)]" />
              Refresh
            </button>
          )}
          {canSwitchDepartment ? (
            <NeuSelect
              value={departmentId}
              onChange={onChange}
              options={[
                { value: "", label: "All Departments" },
                ...(departments ?? []).map((d) => ({ value: d.id, label: d.name })),
              ]}
              placeholder="All Departments"
              compact
              style={{ minWidth: "140px" }}
            />
          ) : lockedDeptName ? (
            <div
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold border border-[color:var(--line)] bg-[var(--surface)]"
              style={{ color: 'var(--text-muted)' }}
              title="Your view is scoped to your department"
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand)' }} />
              {lockedDeptName}
              <Lock className="w-3 h-3 ml-0.5 opacity-40 shrink-0" />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function KpiCard(props: { icon: React.ReactNode; label: string; value: string; sub?: string; color: string }) {
  return <StatTile {...props} />;
}

function SortTh({ label, sortKey, current, dir, onSort, className = '' }: {
  label: string; sortKey: SortKey; current: SortKey; dir: SortDir;
  onSort: (k: SortKey) => void; className?: string;
}) {
  const isActive = current === sortKey;
  return (
    <th
      onClick={() => onSort(sortKey)}
      className={`px-3 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[color:var(--ink-3)] cursor-pointer select-none hover:text-slate-700 dark:hover:text-slate-200 whitespace-nowrap ${className}`}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {isActive ? (
          dir === 'asc' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />
        ) : (
          <ChevronsUpDown className="w-3 h-3 opacity-40" />
        )}
      </span>
    </th>
  );
}
