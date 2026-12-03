/*
 * NOT IN USE. The Timeline page with its Gantt chart, set aside on 2026-11-27 at the owner's request. Nothing imports this file, so it is not
 * part of the app. To bring the Gantt back, point the "tasks/timeline" route in app/App.tsx at TimelineWithGanttPage (or move the Gantt parts
 * back into TimelinePage.tsx).
 */
import { countedFinishDay } from '@taskapp/shared-types';
import { endOf } from '../../lib/utils/overdue';
import { StatTile } from '../../components/ui/StatTile';
import { Avatar } from '../../components/ui/Avatar';
import { useMemo, useState, useRef, useCallback, useEffect, useLayoutEffect } from 'react';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { stateColorOf } from '../../lib/utils/stateColor';
import { FilterBar, QuickChips } from '../../components/ui/FilterBar';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { isTaskOverdue } from '../../lib/utils/overdue';
import { holidayName } from '../../lib/holidays/useOrgHolidays';
import { Link } from 'react-router-dom';
import { Calendar, Phone, ChevronLeft, ChevronRight, Filter, AlertCircle, CheckCircle2, CircleDot, RotateCcw, Navigation, Clock, Table2, BarChart3, TrendingUp, ChevronUp, ChevronDown, ChevronsUpDown, Building2, Lock } from 'lucide-react';
import { useDepartments, useTasks, useTimesheetRows, useUsers } from '../../features/tasks/hooks';
import { useCallsSummary } from '../../features/calls/hooks';
import { EmptyState } from '../../components/EmptyState';
import { FilterMenu, FilterField } from '../../components/ui/FilterMenu';
import { SortBar } from '../../components/ui/SortBar';
import { NeuSelect } from '../../components/NeuSelect';
import { useRoleScope } from '../../lib/permissions/useRoleScope';
import { DATE_PRESETS, DATE_PRESET_LABEL, presetRange, type DatePreset } from '../../lib/utils/datePresets';
import { taskStage } from '../../lib/utils/taskStage';
import { ContentLoader } from '../../components/ui/ContentLoader';

/* ─── Types ────────────────────────────────────────────────────────────── */

interface TaskRow {
  id: string;
  title: string;
  start_date: string | null;
  due_date: string | null;
  completed_at?: string | null;
  created_at?: string;
  status?: { label: string; color: string | null; category: string; requires_hold_reason?: boolean };
  priority?: { label: string; color: string | null };
}

type TimelineFilter = 'all' | 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'on_hold' | 'done' | 'cancelled' | 'overdue';
type Tab = 'gantt' | 'timesheet';
type SortKey = 'title' | 'assignee' | 'department' | 'status' | 'start_date' | 'due_date' | 'hours';
type SortDir = 'asc' | 'desc';


/* ─── Constants ─────────────────────────────────────────────────────────── */

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_DAY_WIDTH = 52;
const ROW_HEIGHT = 76; // room for a three-line title, so nothing is cut off
const CATEGORY_COLOR: Record<string, string> = {
  todo: '#64748b',
  in_progress: '#3b82f6',
  done: '#10b981',
  cancelled: '#94a3b8',
};

/* ─── Helpers ───────────────────────────────────────────────────────────── */

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function getEffectiveDates(t: TaskRow): { start: Date; due: Date } {
  const due = endOf(t) ? new Date(endOf(t)!) : null;
  let start = t.start_date ? new Date(t.start_date) : null;
  if (!start && due) {
    if (t.created_at) {
      start = new Date(t.created_at);
      if (start.getTime() > due.getTime()) start = due;
    } else {
      start = new Date(due.getTime() - 2 * DAY_MS);
    }
  }
  if (start && !due) return { start, due: new Date(start.getTime() + 2 * DAY_MS) };
  if (start && due && start.getTime() > due.getTime()) start = due;
  let end = due ?? new Date();
  // finished after the end date: the bar runs on to the day it was finished
  if (t.status?.category === 'done' && t.completed_at && startOfDay(new Date(t.completed_at)).getTime() > startOfDay(end).getTime()) end = new Date(t.completed_at);
  return { start: start ?? new Date(), due: end };
}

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

export function TimelineWithGanttPage() {
  const { data: departments } = useDepartments();
  const [selectedDeptId, setSelectedDeptId] = usePersistedState('timeline.selectedDeptId', '');
  const [activeTab, setActiveTab] = usePersistedState<Tab>('timeline.activeTab', 'gantt');
  const [activeFilter, setActiveFilter] = usePersistedState<TimelineFilter>('timeline.activeFilter', 'all');
  // 0 = the current month; the Gantt shows one calendar month at a time.
  const [monthOffset, setMonthOffset] = usePersistedState('timeline.monthOffset', 0);
  const [datePreset, setDatePreset] = usePersistedState<DatePreset>('timeline.datePreset', 'month');
  const [assigneeFilter, setAssigneeFilter] = usePersistedState('timeline.assigneeFilter', '');
  const [sortKey, setSortKey] = usePersistedState<SortKey>('timeline.sortKey', 'due_date');
  const [sortDir, setSortDir] = usePersistedState<SortDir>('timeline.sortDir', 'asc');
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // Bumped by the "Today" button so the chart re-aligns to today.
  const [todayTick, setTodayTick] = useState(0);

  const {
    currentUser,
    isManagerOrAdmin,
    canViewAllTasks,
    hasOrgWideAccess,
    canSwitchDepartment,
    effectiveDeptId,
  } = useRoleScope();

  // For employees/managers the department is always locked to their own dept.
  const departmentId = effectiveDeptId(selectedDeptId || undefined);
  const lockedDeptName = !hasOrgWideAccess
    ? departments?.find((d) => d.id === departmentId)?.name
    : undefined;

  // Gantt data
  const { data, isLoading: ganttLoading, refetch } = useTasks({ department_id: departmentId || undefined, limit: '200' });

  // Customer calls for the month shown (a small marker on each day) and, below, for the timesheet period
  const callMonth = useMemo(() => {
    const t = new Date();
    const first = new Date(t.getFullYear(), t.getMonth() + monthOffset, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { from: key(first), to: key(last) };
  }, [monthOffset]);
  const { data: callsMonth } = useCallsSummary({ department_id: departmentId || undefined, owner_id: assigneeFilter || undefined, ...callMonth }, activeTab === 'gantt');
  const callsOnDay = useMemo(() => new Map((callsMonth?.by_day ?? []).map((d) => [d.date, d])), [callsMonth]);

  // Timesheet data
  const tsRange = presetRange(datePreset);
  const { data: timesheetData, isLoading: tsLoading } = useTimesheetRows({
    department_id: departmentId || undefined,
    from: tsRange?.from,
    to: tsRange?.to,
    user_id: assigneeFilter || undefined,
  });

  const { data: callsTs } = useCallsSummary({ department_id: departmentId || undefined, owner_id: assigneeFilter || undefined, from: tsRange?.from, to: tsRange?.to }, activeTab === 'timesheet');

  // Members for assignee filter (manager/head/admin only)
  const { data: members } = useUsers(isManagerOrAdmin ? departmentId || undefined : undefined);

  const allTasks = useMemo(() => (Array.isArray(data) ? data : (data?.items ?? [])) as unknown as TaskRow[], [data]);
  const dated = useMemo(() => allTasks.filter((t) => t.start_date || t.due_date), [allTasks]);
  const undatedCount = allTasks.length - dated.length;

  const sorted = useMemo(
    () =>
      [...dated].sort((a, b) => {
        const aDates = getEffectiveDates(a);
        const bDates = getEffectiveDates(b);
        return aDates.start.getTime() - bDates.start.getTime();
      }),
    [dated],
  );


  const counts = useMemo(() => {
    const c = { all: sorted.length, todo: 0, inProgress: 0, inReview: 0, blocked: 0, onHold: 0, done: 0, cancelled: 0, overdue: 0 };
    for (const t of sorted) {
      const stage = taskStage(t.status as any);
      if (stage === 'todo') c.todo++;
      else if (stage === 'in_progress') c.inProgress++;
      else if (stage === 'in_review') c.inReview++;
      else if (stage === 'blocked') c.blocked++;
      else if (stage === 'on_hold') c.onHold++;
      else if (stage === 'done') c.done++;
      else c.cancelled++;
      if (stage !== 'done' && stage !== 'cancelled' && t.due_date && isTaskOverdue(t)) c.overdue++;
    }
    return c;
  }, [sorted]);

  const filteredTasks = useMemo(() => {
    return sorted.filter((t) => {
      if (activeFilter === 'all') return true;
      const stage = taskStage(t.status as any);
      if (activeFilter === 'overdue') return stage !== 'done' && stage !== 'cancelled' && t.due_date && isTaskOverdue(t);
      return stage === activeFilter;
      return true;
    });
  }, [sorted, activeFilter]);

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
      else if (sortKey === 'due_date') { av = a.due_date ?? ''; bv = b.due_date ?? ''; }
      else { av = a.total_logged_minutes; bv = b.total_logged_minutes; }
      const cmp = String(av).localeCompare(String(bv), undefined, { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [timesheetData, sortKey, sortDir]);

  // for managers and above: what was finished in the period, and what is running or waiting now
  const work = useMemo(() => {
    const rows = timesheetData ?? [];
    const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA');
    const flag = (r: (typeof rows)[number], camel: string, snake: string) => !!((r.status as any)?.[camel] || (r.status as any)?.[snake]);
    const open = rows.filter((r) => r.status?.category !== 'done' && r.status?.category !== 'cancelled');
    const review = open.filter((r) => flag(r, 'isReviewStatus', 'is_review_status')).length;
    const hold = open.filter((r) => flag(r, 'requiresHoldReason', 'requires_hold_reason')).length;
    const running = open.filter((r) => r.status?.category === 'in_progress' && !flag(r, 'isReviewStatus', 'is_review_status') && !flag(r, 'requiresHoldReason', 'requires_hold_reason')).length;
    // finished in the period, by the same month rule as the scorecard
    const finished = rows.filter((r) => {
      const done = (r as { completed_at?: string | null }).completed_at;
      if (r.status?.category !== 'done' || !done) return false;
      const on = countedFinishDay(day(done), (r as { effective_due_date?: string | null }).effective_due_date?.slice(0, 10) ?? r.due_date?.slice(0, 10));
      return !tsRange || (on >= tsRange.from && on <= tsRange.to);
    });
    const onTime = finished.filter((r) => {
      const end = (r as { effective_due_date?: string | null }).effective_due_date ?? r.due_date;
      return !end || day((r as { completed_at?: string }).completed_at!) <= end.slice(0, 10);
    }).length;
    return { finished: finished.length, onTime, running, review, hold };
  }, [timesheetData, tsRange]);

  // KPI stats for timesheet
  const kpi = useMemo(() => {
    const callMins = callsTs?.total_minutes ?? 0;
    if (!timesheetData?.length) return { totalHours: callMins / 60, totalMins: callMins, taskMins: 0, callMins, trackedTasks: 0, avgHours: 0, overdue: 0 };
    const totalMins = timesheetData.reduce((s, r) => s + r.total_logged_minutes, 0);
    const trackedTasks = timesheetData.filter((r) => r.total_logged_minutes > 0).length;
    const overdue = timesheetData.filter(
      (r) => r.status?.category !== 'done' && r.status?.category !== 'cancelled' && r.due_date && isTaskOverdue(r),
    ).length;
    return {
      // total worked time: the hours on tasks plus the time on customer calls
      totalHours: (totalMins + callMins) / 60,
      totalMins: totalMins + callMins,
      taskMins: totalMins,
      callMins,
      trackedTasks,
      avgHours: trackedTasks > 0 ? totalMins / 60 / trackedTasks : 0,
      overdue,
    };
  }, [timesheetData, callsTs]);


  /* ── Gantt rendering ── */

  // Open the Gantt at today (not at the 1st of the month): today's column sits at the left edge of the chart. (Before the first paint, so the chart never jumps.)
  useLayoutEffect(() => {
    if (activeTab !== 'gantt' || ganttLoading) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const now = new Date();
    const left = monthOffset === 0 ? Math.max(0, (now.getDate() - 1) * MIN_DAY_WIDTH) : 0;
    el.scrollTo({ left });
  }, [activeTab, ganttLoading, monthOffset, todayTick]);

  if (ganttLoading && activeTab === 'gantt') {
    return (
      <div className="flex h-64 items-center justify-center">
        <ContentLoader />
      </div>
    );
  }

  const today = startOfDay(new Date());

  let ganttContent: React.ReactNode = null;

  if (activeTab === 'gantt') {
    if (sorted.length === 0) {
      ganttContent = (
        <div className="mt-6 neu-card p-8 shadow-sm rounded-2xl">
          <EmptyState
            icon={<Calendar className="w-8 h-8 text-[color:var(--ink-3)]" />}
            title="No Scheduled Tasks Found"
            subtitle="Tasks with start or due dates will appear on this interactive Gantt schedule."
          />
        </div>
      );
    } else {
      const rangeStart = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
      const rangeEnd = new Date(rangeStart.getFullYear(), rangeStart.getMonth() + 1, 0);
      // Only tasks that overlap the month on screen.
      const monthTasks = filteredTasks.filter((t) => {
        const eff = getEffectiveDates(t);
        return eff.start.getTime() <= rangeEnd.getTime() && eff.due.getTime() >= rangeStart.getTime();
      });
      const totalDays = rangeEnd.getDate();
      const dayWidth = MIN_DAY_WIDTH;
      const chartWidth = totalDays * dayWidth;

      const xForDate = (isoOrDate: string | Date) => {
        const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
        const diff = Math.round((startOfDay(d).getTime() - rangeStart.getTime()) / DAY_MS);
        return Math.min(Math.max(0, diff * dayWidth), totalDays * dayWidth);
      };

      const todayX =
        today >= rangeStart && today <= rangeEnd
          ? Math.round((today.getTime() - rangeStart.getTime()) / DAY_MS) * dayWidth
          : null;

      const handleScrollToToday = () => {
        setMonthOffset(0);
        setTodayTick((n) => n + 1);
      };

      // Build month groups for header
      const monthGroups: { label: string; x: number; width: number }[] = [];
      let curMonth = -1, curStart = 0;
      for (let i = 0; i < totalDays; i++) {
        const d = new Date(rangeStart.getTime() + i * DAY_MS);
        if (d.getMonth() !== curMonth) {
          if (curMonth !== -1) monthGroups.push({ label: new Date(rangeStart.getTime() + curStart * DAY_MS).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), x: curStart * dayWidth, width: (i - curStart) * dayWidth });
          curMonth = d.getMonth();
          curStart = i;
        }
      }
      monthGroups.push({ label: new Date(rangeStart.getTime() + curStart * DAY_MS).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), x: curStart * dayWidth, width: (totalDays - curStart) * dayWidth });

      const days: { date: Date; x: number; isWeekend: boolean; isToday: boolean; holiday?: string }[] = [];
      for (let i = 0; i < totalDays; i++) {
        const d = new Date(rangeStart.getTime() + i * DAY_MS);
        const dayOfWeek = d.getDay();
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        days.push({ date: d, x: i * dayWidth, isWeekend: dayOfWeek === 0 || dayOfWeek === 6, isToday: d.getTime() === today.getTime(), holiday: holidayName(key) });
      }

      ganttContent = (
        <>
          {/* Month navigator */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-[var(--surface)] px-3 py-2 shadow-sm">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setMonthOffset((m) => m - 1)} className="nav-icon-btn !w-8 !h-8" aria-label="Previous month" title="Previous month">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="min-w-36 text-center text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                {rangeStart.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </span>
              <button type="button" onClick={() => setMonthOffset((m) => m + 1)} className="nav-icon-btn !w-8 !h-8" aria-label="Next month" title="Next month">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-[color:var(--ink-3)]">
              <span>{monthTasks.length} task{monthTasks.length === 1 ? '' : 's'} this month</span>
            </div>
          </div>

          {/* Filters + legend */}
          <div className="flex flex-wrap items-center gap-3">
            <FilterMenu activeCount={activeFilter !== 'all' ? 1 : 0} onReset={() => setActiveFilter('all')}>
              <FilterField label="Status">
                <div className="status-grid">
                <FilterLegendButton label="All" count={counts.all} isActive={activeFilter === 'all'} onClick={() => setActiveFilter('all')} color="#475569" />
                <FilterLegendButton label="To Do" count={counts.todo} isActive={activeFilter === 'todo'} onClick={() => setActiveFilter('todo')} color={CATEGORY_COLOR.todo} />
                <FilterLegendButton label="In Progress" count={counts.inProgress} isActive={activeFilter === 'in_progress'} onClick={() => setActiveFilter('in_progress')} color={CATEGORY_COLOR.in_progress} />
                <FilterLegendButton label="In Review" count={counts.inReview} isActive={activeFilter === 'in_review'} onClick={() => setActiveFilter('in_review')} color="#7c5cf0" />
                <FilterLegendButton label="Blocked" count={counts.blocked} isActive={activeFilter === 'blocked'} onClick={() => setActiveFilter('blocked')} color="#e2566c" />
                <FilterLegendButton label="On Hold" count={counts.onHold} isActive={activeFilter === 'on_hold'} onClick={() => setActiveFilter('on_hold')} color="#0d59d2" />
                <FilterLegendButton label="Completed" count={counts.done} isActive={activeFilter === 'done'} onClick={() => setActiveFilter('done')} color={CATEGORY_COLOR.done} />
                <FilterLegendButton label="Cancelled" count={counts.cancelled} isActive={activeFilter === 'cancelled'} onClick={() => setActiveFilter('cancelled')} color={CATEGORY_COLOR.cancelled} />
                <FilterLegendButton label="Overdue" count={counts.overdue} isActive={activeFilter === 'overdue'} onClick={() => setActiveFilter('overdue')} color="#dc2626" />

                </div>
              </FilterField>
            </FilterMenu>
            <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--ink-3)]">
              <span className="inline-block h-3 border-l-2 border-dashed border-indigo-600 dark:border-indigo-400" />
              <span>Today</span>
            </div>
            {/* What the bar colours mean */}
            <div className="hidden lg:flex items-center gap-3 text-[11px] font-semibold" style={{ color: "var(--ink-2)" }} aria-label="Bar colours">
              {[['To do', 'var(--bar-blue)'], ['In progress', 'var(--bar-violet)'], ['In review', 'var(--bar-rose)'], ['On hold', 'var(--bar-amber)'], ['Completed', 'var(--bar-green)'], ['Overdue', 'var(--bar-coral)']].map(([label, color]) => (
                <span key={label} className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-5 rounded-full" style={{ background: color }} />
                  {label}
                </span>
              ))}
            </div>
            <button onClick={handleScrollToToday} className="btn-neu !py-1.5 !px-3 !text-xs ml-auto">
              <Navigation className="w-3.5 h-3.5" /> Today
            </button>
          </div>

          {undatedCount > 0 && (
            <div className="flex items-center gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <Clock className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{undatedCount} task(s) without start or due dates are omitted from the Gantt schedule.</span>
            </div>
          )}

          {monthTasks.length === 0 ? (
            <div className="neu-card p-8 shadow-sm rounded-2xl">
              <EmptyState
                icon={<Filter className="w-8 h-8 text-[color:var(--ink-3)]" />}
                title={activeFilter === 'all' ? 'No tasks in this month' : 'No Tasks Match Filter'}
                subtitle={`No tasks found matching "${activeFilter.replace('_', ' ')}". Click "All" to reset.`}
              />
            </div>
          ) : (
            <div className="flex neu-card !p-0 overflow-hidden shadow-md rounded-2xl">
              {/* Left frozen column */}
              <div className="w-96 shrink-0 border-r border-[var(--neu-dark)] bg-[var(--neu-bg)] z-10">
                {/* Two-row header to match chart */}
                <div className="border-b border-[color:var(--line)] bg-[var(--surface-2)] flex flex-col" style={{ height: 98 }}>
                  <div className="flex items-end px-4 pb-2 flex-1">
                    <span className="text-xs font-semibold uppercase tracking-wider text-[color:var(--ink-3)]">
                      Task Name ({monthTasks.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 px-4 border-t border-[color:var(--line)]" style={{ height: 30 }}>
                    <Phone className="w-3 h-3" style={{ color: 'var(--t-blue)' }} />
                    <span className="text-[11px] font-bold" style={{ color: 'var(--ink-2)' }}>Customer calls</span>
                    <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>{callsMonth && callsMonth.total_calls > 0 ? `${callsMonth.total_calls} this month` : 'none this month'}</span>
                  </div>
                </div>
                {monthTasks.map((t) => {
                  const isDone = t.status?.category === 'done';
                  const isOverdue = !isDone && t.due_date && isTaskOverdue(t);
                  const isSelfAssigned = (t as any).assignee_id === currentUser?.id || (t as any).assignee?.id === currentUser?.id;
                  const canOpenTask = canViewAllTasks || isSelfAssigned;

                  return (
                    <div
                      key={t.id}
                      className="flex items-center justify-between border-b border-[color:var(--line)] px-4 last:border-0 hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                      style={{ height: ROW_HEIGHT }}
                    >
                      <div className="flex items-center gap-2 min-w-0 pr-2 overflow-hidden">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: t.priority?.color ?? '#94a3b8' }}
                          title={`Priority: ${t.priority?.label ?? 'Normal'}`}
                        />
                        {canOpenTask ? (
                          <Link
                            to={taskPath(t)} state={taskState(t)}
                            className={`break-words leading-tight text-sm font-medium hover:text-brand-600 dark:hover:text-brand-400 transition-colors ${isDone ? 'line-through text-[color:var(--ink-3)]' : 'text-[color:var(--ink)]'}`}
                            title={t.title}
                          >
                            {t.title}
                          </Link>
                        ) : (
                          <span className={`break-words leading-tight text-sm font-medium cursor-default select-none ${isDone ? 'line-through text-[color:var(--ink-3)]' : 'text-[color:var(--ink)]'}`}>
                            {t.title}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {isOverdue && (
                          <span className="inline-flex items-center rounded-full bg-[var(--surface)] border-2 border-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-[color:var(--ink)] ">
                            Overdue
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Right scrollable chart */}
              <div className="flex-1 overflow-x-auto" ref={scrollContainerRef}>
                <div style={{ width: `calc(${chartWidth}px + 60%)`, minWidth: '100%', position: 'relative' }}>
                  {/* Month group header */}
                  <div className="flex border-b border-[color:var(--line)] bg-[var(--surface-2)] select-none" style={{ height: 32 }}>
                    {monthGroups.map((mg, i) => (
                      <div
                        key={i}
                        className="absolute flex items-center px-3 text-[11px] font-bold text-[color:var(--ink-2)] border-r border-[color:var(--line)] overflow-hidden"
                        style={{ left: mg.x, width: mg.width, height: 32 }}
                      >
                        {mg.label}
                      </div>
                    ))}
                  </div>

                  {/* Day header */}
                  <div className="flex border-b border-[color:var(--line)] bg-slate-50/80 select-none" style={{ height: 36 }}>
                    {days.map((d, i) => (
                      <div
                        key={i}
                        title={d.holiday}
                        className="flex flex-col items-center justify-center text-[11px] shrink-0"
                        style={{
                          width: dayWidth,
                          borderRight: '1px solid var(--line)',
                          background: d.isToday ? 'var(--brand-soft)' : d.holiday ? 'var(--rose-soft)' : d.isWeekend ? 'var(--surface-2)' : undefined,
                          color: d.isToday ? 'var(--brand)' : d.holiday ? 'var(--rose)' : d.isWeekend ? 'var(--ink-3)' : 'var(--ink-2)',
                          fontWeight: d.isToday || d.holiday ? 700 : 500,
                        }}
                      >
                        <span className="text-[9px] uppercase leading-none">{d.date.toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
                        <span className="font-medium">{d.date.getDate()}</span>
                      </div>
                    ))}
                  </div>

                  {/* Customer calls: a small marker on each day that has calls (the number of calls; hover for the time and customers) */}
                  <div className="flex border-b border-[color:var(--line)] select-none" style={{ height: 30 }}>
                    {days.map((d, i) => {
                      const key = `${d.date.getFullYear()}-${String(d.date.getMonth() + 1).padStart(2, '0')}-${String(d.date.getDate()).padStart(2, '0')}`;
                      const c = callsOnDay.get(key);
                      return (
                        <div key={i} className="flex shrink-0 items-center justify-center" style={{ width: dayWidth, borderRight: '1px solid var(--line)', background: d.isToday ? 'var(--brand-soft)' : d.isWeekend ? 'var(--surface-2)' : undefined }}>
                          {c && (
                            <Link
                              to="/tasks?view=calls"
                              className="inline-flex cursor-pointer items-center hover:brightness-95 gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums"
                              style={{ background: 'var(--fill-blue)', color: 'var(--ink-blue)' }}
                              title={`${c.calls} call${c.calls === 1 ? '' : 's'}, ${Math.floor(c.minutes / 60)}h ${c.minutes % 60}m: ${c.customers.join(', ')}${c.calls > c.customers.length ? '…' : ''}`}
                            >
                              <Phone className="w-2.5 h-2.5" />{c.calls}
                            </Link>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Weekend/today column backgrounds */}
                  <div className="absolute inset-0 top-[98px] pointer-events-none flex">
                    {days.map((d, i) => (
                      <div
                        key={i}
                        className="shrink-0 h-full"
                        style={{
                          width: dayWidth,
                          borderRight: '1px solid var(--line)',
                          background: d.isToday ? 'color-mix(in srgb, var(--brand-soft) 60%, var(--surface))' : d.holiday ? 'color-mix(in srgb, var(--rose-soft) 60%, var(--surface))' : d.isWeekend ? 'color-mix(in srgb, var(--surface-2) 80%, var(--surface))' : undefined,
                        }}
                      />
                    ))}
                  </div>

                  {/* SVG: today line */}
                  <svg
                    width={chartWidth}
                    height={monthTasks.length * ROW_HEIGHT}
                    className="absolute pointer-events-none"
                    style={{ top: 98, left: 0 }}
                  >
                    {todayX !== null && (
                      <line
                        x1={todayX + dayWidth / 2} y1={0}
                        x2={todayX + dayWidth / 2} y2={monthTasks.length * ROW_HEIGHT}
                        stroke="#4f46e5" strokeWidth={2} strokeDasharray="4,4" opacity={0.8}
                      />
                    )}
                  </svg>

                  {/* Task bars */}
                  {monthTasks.map((t) => {
                    const eff = getEffectiveDates(t);
                    const startX = xForDate(eff.start);
                    const endX = Math.min(xForDate(eff.due) + dayWidth, totalDays * dayWidth);
                    const barWidth = Math.max(140, endX - startX);
                    const isDone = t.status?.category === 'done';
                    const isOverdue = !isDone && t.due_date && isTaskOverdue(t);
                    const baseColor = stateColorOf(t.status as any);
                    const barColor = isOverdue ? '#dc2626' : baseColor;
                    const isSelfAssigned = (t as any).assignee_id === currentUser?.id || (t as any).assignee?.id === currentUser?.id;
                    const canOpenTask = isManagerOrAdmin || isSelfAssigned;
                    const assigneeName = (t as any).assignee?.fullName ?? (t as any).assignee?.full_name ?? null;

                    // a filled bar in the colour of its stage (coral when late)
                    const cat = t.status?.category;
                    const bar = isOverdue ? 'coral' : isDone ? 'green' : cat === 'cancelled' ? 'grey' : t.status?.requires_hold_reason ? 'amber' : (t.status as any)?.is_review_status ? 'rose' : cat === 'in_progress' ? 'violet' : 'blue';
                    const tone = `var(--bar-${bar})`;
                    void barColor;
                    const barStyle = {
                      left: startX + 2,
                      width: barWidth - 4,
                      background: tone,
                      color: `var(--bar-${bar}-ink)`,
                      height: 30,
                      
                      boxShadow: '0 4px 10px -8px rgba(0,0,0,0.35)',
                    };

                    const barClass = `absolute top-1/2 -translate-y-1/2 rounded-full px-1.5 text-xs font-bold flex items-center justify-between gap-1.5 z-10 overflow-hidden ${
                      canOpenTask ? 'timeline-bar cursor-pointer' : 'cursor-default select-none'
                    } $`;

                    const barTitle = `${t.title} (${t.status?.label ?? 'Todo'}${isOverdue ? ' · OVERDUE' : ''}) — ${fmtDate(t.start_date ?? eff.start)} → ${fmtDate(endOf(t) ?? eff.due)}${isDone && t.completed_at ? ` · finished ${fmtDate(t.completed_at)}` : ''}${assigneeName ? ` · ${assigneeName}` : ''}`;
                    const isWideBar = barWidth >= 130;

                    const barContent = (
                      <>
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          {assigneeName ? (
                            <>
                              <Avatar name={assigneeName} userId={(t as any).assignee?.id ?? (t as any).assignee_id} size={20} />
                              {isWideBar && (
                                <span className="truncate whitespace-nowrap text-xs font-semibold leading-none" title={assigneeName}>
                                  {assigneeName}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] italic truncate leading-none">
                              {isWideBar ? 'Unassigned' : '—'}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isDone ? (
                            <span className="bar-badge">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              {isWideBar && <span>Completed</span>}
                            </span>
                          ) : isOverdue ? (
                            <span className="bar-badge">
                              <AlertCircle className="w-3 h-3 shrink-0" />
                              {isWideBar && <span>Late</span>}
                            </span>
                          ) : t.status?.category === 'in_progress' ? (
                            <span className="bar-badge">
                              <CircleDot className="w-3 h-3 shrink-0" />
                              {isWideBar && <span>Active</span>}
                            </span>
                          ) : (
                            <CircleDot className="w-3.5 h-3.5 shrink-0 opacity-70" />
                          )}
                        </div>
                      </>
                    );

                    return (
                      <div
                        key={t.id}
                        className="relative border-b border-[color:var(--line)] last:border-0 transition-colors"
                        style={{ height: ROW_HEIGHT, width: chartWidth }}
                      >
                        {canOpenTask ? (
                          <Link to={taskPath(t)} state={taskState(t)} className={barClass} style={barStyle} title={barTitle}>
                            {barContent}
                          </Link>
                        ) : (
                          <div className={barClass} style={barStyle} title={`${barTitle} (Assigned to another employee)`}>
                            {barContent}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </>
      );
    }
  }

  /* ── Timesheet rendering ── */

  const tsContent = activeTab === 'timesheet' ? (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {isManagerOrAdmin ? (
          <>
            <KpiCard icon={<CheckCircle2 className="w-4 h-4" />} label="Finished" value={String(work.finished)} sub={work.finished > 0 ? `${work.onTime} by their end date` : 'none in this period'} color="emerald" />
            <KpiCard icon={<CircleDot className="w-4 h-4" />} label="In progress" value={String(work.running)} sub="being worked on now" color="blue" />
            <KpiCard icon={<Clock className="w-4 h-4" />} label="Waiting" value={String(work.review + work.hold)} sub={`${work.review} to review · ${work.hold} on hold`} color="violet" />
          </>
        ) : (
          <>
            <KpiCard icon={<Clock className="w-4 h-4" />} label="Total Hours" value={fmt(kpi.totalMins)} sub={kpi.callMins > 0 ? `${fmt(kpi.taskMins)} on tasks + ${fmt(kpi.callMins)} on calls` : undefined} color="blue" />
            <KpiCard icon={<BarChart3 className="w-4 h-4" />} label="Tasks Tracked" value={String(kpi.trackedTasks)} color="emerald" />
            <KpiCard icon={<TrendingUp className="w-4 h-4" />} label="Avg per Task" value={kpi.avgHours.toFixed(1) + 'h'} color="violet" />
          </>
        )}
        <KpiCard icon={<AlertCircle className="w-4 h-4" />} label="Overdue" value={String(kpi.overdue)} color={kpi.overdue > 0 ? 'red' : 'slate'} />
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
          activeCount={(datePreset !== 'month' ? 1 : 0) + (assigneeFilter ? 1 : 0) + (activeFilter !== 'all' ? 1 : 0)}
          onReset={() => { setDatePreset('month'); setAssigneeFilter(''); setActiveFilter('all'); }}
          sort={{ key: sortKey, dir: sortDir, toggle: (k: string) => handleSort(k as any) }}
          sortOptions={[{ key: 'title', label: 'Task' }, ...(isManagerOrAdmin ? [{ key: 'assignee', label: 'Assignee' }] : []), ...(canSwitchDepartment ? [{ key: 'department', label: 'Department' }] : []), { key: 'status', label: 'Status' }, { key: 'start_date', label: 'Start' }, { key: 'due_date', label: 'Due date' }, { key: 'hours', label: 'Hours logged' }]}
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
          {isManagerOrAdmin && (members as any[])?.length > 0 && (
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
          <ul className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
            {callsTs.by_person.map((p) => (
              <li key={p.owner_id} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2" style={{ background: 'var(--surface-2)' }}>
                <span className="min-w-0 break-words text-sm font-semibold" style={{ color: 'var(--ink)' }}>{p.owner_name}</span>
                <span className="shrink-0 text-xs font-bold tabular-nums" style={{ color: 'var(--ink-2)' }}>{p.calls} · {Math.floor(p.minutes / 60)}h {p.minutes % 60}m{p.pending_details > 0 ? ` · ${p.pending_details} to fill in` : ''}</span>
              </li>
            ))}
          </ul>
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
            <table className="neu-table w-full table-fixed">
              <thead>
                <tr className="border-b border-[color:var(--line)] bg-[var(--surface-2)]">
                  <SortTh label="Task" sortKey="title" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[31%] pl-5" />
                  {isManagerOrAdmin && (
                    <SortTh label="Assignee" sortKey="assignee" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[16%]" />
                  )}
                  {canSwitchDepartment && <SortTh label="Department" sortKey="department" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[14%]" />}
                  <SortTh label="Status" sortKey="status" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[11%]" />
                  <SortTh label="Start" sortKey="start_date" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[9%]" />
                  <SortTh label="Due Date" sortKey="due_date" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[10%]" />
                  <SortTh label="Hours Logged" sortKey="hours" current={sortKey} dir={sortDir} onSort={handleSort} className="w-[9%] pr-5 text-right" />
                </tr>
              </thead>
              <tbody>
                {sortedTimesheet.map((row) => {
                  const isOverdue = row.status?.category !== 'done' && row.due_date && isTaskOverdue(row);
                  const hours = row.total_logged_minutes / 60;
                  const isSelf = row.assignee_id === currentUser?.id;
                  const canOpen = isManagerOrAdmin || isSelf;

                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors group">
                      <td className="pl-5 pr-3">
                        <div className="flex items-center gap-2.5">
                          {row.priority?.color && (
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: row.priority.color }} title={row.priority?.label ?? ''} />
                          )}
                          <div className="min-w-0">
                          {canOpen ? (
                            <Link to={taskPath(row)} state={taskState(row)} className="font-medium text-[color:var(--ink)] hover:text-brand-600 dark:hover:text-brand-400 break-words leading-snug transition-colors">
                              {row.title}
                            </Link>
                          ) : (
                            <span className="font-medium text-[color:var(--ink)] break-words leading-snug">{row.title}</span>
                          )}
                          {row.parent_title && <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Part of {row.parent_title}</p>}
                          </div>
                        </div>
                      </td>
                      {isManagerOrAdmin && (
                        <td className="px-3">
                          {row.assignee_name ? (
                            <div className="flex items-center gap-2">
                              <Avatar name={row.assignee_name} userId={row.assignee_id} size={24} />
                              <span className="text-[color:var(--ink-2)] text-xs break-words leading-snug">{row.assignee_name}</span>
                            </div>
                          ) : (
                            <span className="text-[color:var(--ink-3)] text-xs">Unassigned</span>
                          )}
                        </td>
                      )}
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
                          {fmtDate(row.due_date)}
                          {row.status?.category === 'done' && row.completed_at && <span className="block text-[10.5px]" style={{ color: 'var(--t-green)' }}>Finished {fmtDate(row.completed_at)}</span>}
                          {isOverdue && <span className="ml-1 text-[10px] rounded bg-red-100 dark:bg-red-950/60 px-1 py-0.5 text-red-600 dark:text-red-400">overdue</span>}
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
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  ) : null;

  return (
    <div className="space-y-4">
      <TimelineHeader
        departments={departments}
        departmentId={selectedDeptId}
        onChange={setSelectedDeptId}
        lockedDeptName={lockedDeptName}
        canSwitchDepartment={canSwitchDepartment}
        onRefresh={() => refetch()}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />
      {activeTab === 'gantt' ? ganttContent : tsContent}
    </div>
  );
}

/* ─── Sub-components ─────────────────────────────────────────────────────── */

function TimelineHeader({
  departments,
  departmentId,
  onChange,
  onRefresh,
  activeTab,
  onTabChange,
  canSwitchDepartment,
  lockedDeptName,
}: {
  departments?: { id: string; name: string }[];
  departmentId: string;
  onChange: (id: string) => void;
  onRefresh?: () => void;
  activeTab: Tab;
  onTabChange: (t: Tab) => void;
  canSwitchDepartment: boolean;
  lockedDeptName?: string;
}) {
  return (
    <div className="space-y-3">
      <div className="page-banner">
        <div className="flex items-center gap-3.5 min-w-0">
          <span className="page-banner-ico"><Calendar className="w-5 h-5" /></span>
          <div>
            <h1>Timeline &amp; Timesheet</h1>
            <p className="text-sm mt-0.5" style={{ color: 'var(--ink-2)' }}>Every task on a calendar, and the hours behind it</p>
          </div>
        </div>
        <div className="relative z-10 flex items-center gap-2">
          {onRefresh && (
            <button
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[color:var(--ink-2)] hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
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

      {/* Tab switcher */}
      <div className="flex items-center gap-1 rounded-xl border border-[color:var(--line)] bg-[var(--surface-3)] p-1 w-fit">
        <TabBtn icon={<BarChart3 className="w-3.5 h-3.5" />} label="Gantt" isActive={activeTab === 'gantt'} onClick={() => onTabChange('gantt')} />
        <TabBtn icon={<Table2 className="w-3.5 h-3.5" />} label="Timesheet (Tasks)" isActive={activeTab === 'timesheet'} onClick={() => onTabChange('timesheet')} />
      </div>
    </div>
  );
}

function TabBtn({ icon, label, isActive, onClick }: { icon: React.ReactNode; label: string; isActive: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-medium transition-all ${
        isActive
          ? 'bg-[var(--surface)] text-[color:var(--ink)] shadow-sm'
          : 'text-[color:var(--ink-3)] hover:text-slate-700 dark:hover:text-slate-300'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function FilterLegendButton({ label, count, isActive, onClick, icon }: { label: string; count: number; isActive: boolean; onClick: () => void; color?: string; icon?: React.ReactNode }) {
  // the same colours as everywhere else: to do blue, in progress violet, on hold amber, completed green, overdue coral
  const l = label.toLowerCase();
  const tone = /overdue/.test(l) ? 'coral' : /complet|done/.test(l) ? 'green' : /hold/.test(l) ? 'amber' : /review/.test(l) ? 'rose' : /progress/.test(l) ? 'violet' : /to ?do/.test(l) ? 'blue' : 'grey';
  return (
    <button type="button" onClick={onClick} aria-pressed={isActive} className={`status-opt tone-${tone} ${isActive ? 'is-on' : ''}`}>
      {icon ? <span className="status-opt-ico">{icon}</span> : <span className="status-opt-dot" />}
      <span className="flex-1 min-w-0 truncate text-left">{label}</span>
      <span className="status-opt-n">{count}</span>
    </button>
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
