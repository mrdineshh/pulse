import { useViewOnly } from "../../lib/permissions/useViewOnly";
import { KanbanBoardPage } from "./KanbanBoardPage";
import { endOf } from '../../lib/utils/overdue';
import { WORK_DAY_MINUTES } from '@taskapp/shared-types';
import { useEffect, useMemo, useState } from "react";
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { UserRound } from "lucide-react";
import { MonthStepper } from "../scorecard/MonthStepper";
import { useMonthView } from "../../features/tasks/useMonthView";
import { FilterBar, SearchBox } from "../../components/ui/FilterBar";
import { isTaskOverdue } from '../../lib/utils/overdue';
import { appConfirm } from '../../components/ConfirmHost';
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { ListTree, Phone, ListTodo, Columns3, X, Plus, SlidersHorizontal, Archive, Users, Building2, Lock, CheckCircle2, XCircle, PlayCircle, PauseCircle, Circle, Trash2 } from "lucide-react";
import { useDepartments, usePriorities, useTasks, useTaskStageCounts, useUsers, useWorkflowStatuses, useWorkflows } from "../../features/tasks/hooks";
import { Badge } from "../../components/Badge";
import { EmptyState } from "../../components/EmptyState";
import { NeuSelect } from "../../components/NeuSelect";
import { NewTaskForm } from "../../features/tasks/NewTaskForm";
import { CompletedTimeChip, WorkSessionTimer } from "../../features/tasks/WorkSessionTimer";
import { apiClient } from "../../lib/api-client/client";
import { useRoleScope } from "../../lib/permissions/useRoleScope";
import { usePermission } from "../../lib/permissions/usePermission";
import { fmtDate } from "../../lib/utils/dates";
import { useTableSort } from "../../components/SortableTable";
import { MultiSelect } from "../../components/ui/MultiSelect";
import { usePersistedParams, usePersistedState } from "../../lib/utils/usePersisted";
import { SortBar } from "../../components/ui/SortBar";
import { PageHeader } from "../../components/ui/PageHeader";
import { CallFormModal } from "../../features/calls/CallFormModal";
import { CallsPanel } from "../calls/CallsPage";
import { useConvertTasksToCalls } from "../../features/calls/hooks";
import { FilterMenu, FilterField } from "../../components/ui/FilterMenu";
import { Avatar } from "../../components/ui/Avatar";
import { DateRangeFilter } from "../../components/ui/DateRangeFilter";
import { dateFilterFromParams, dateFilterQuery, describeDateFilter, isDateFilterActive, writeDateFilterParams } from "../../lib/utils/dateFilter";
import { ContentLoader } from '../../components/ui/ContentLoader';
import { taskStage } from '../../lib/utils/taskStage';
import { TaskListRow, listTemplate, LIST_COLUMNS, DEFAULT_COLUMNS } from './TaskListRow';
import { isDoing } from '../../lib/utils/isDoing';
import { useShortName } from '../../lib/names';
import { useIsMobile } from '../../lib/useIsMobile';
import { Fab } from '../../components/ui/Fab';
import { Portal } from '../../components/ui/Portal';

const SORT_OPTIONS = [
          { key: "title", label: "Title" },
          { key: "time", label: "Time" },
          { key: "department", label: "Department" },
          { key: "status", label: "Status" },
          { key: "priority", label: "Priority" },
          { key: "assignee", label: "Assigned to" },
          { key: "assigner", label: "Assigned by" },
          { key: "due", label: "Due" },
          { key: "created", label: "Created" },
        ];

export function TaskListPage() {
  const [params, setParams]           = useSearchParams();
  const isMobile = useIsMobile();
  // Filters that are about a person, department, stage or priority are kept for this tab and never put in the address bar (no ids in the address).
  const ID_KEYS = ["department_id", "assignee_id", "status_id", "priority_id"];
  const [idf, setIdf] = usePersistedState<Record<string, string>>("tasks.idfilters", {});
  const setIdFilter = (key: string, val: string) => setIdf((p) => { const n = { ...p }; if (val) n[key] = val; else delete n[key]; return n; });
  // an older link or bookmark that still carries such a filter in the address: take it in and clean the address
  useEffect(() => {
    const found = ID_KEYS.filter((k) => params.get(k));
    if (found.length === 0) return;
    setIdf((p) => { const n = { ...p }; for (const k of found) n[k] = params.get(k)!; return n; });
    setParams((p) => { const n = new URLSearchParams(p); for (const k of ID_KEYS) n.delete(k); return n; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // The filters of this list are kept for this browser tab, like on every other list: coming back to All Tasks from another page shows
  // them as they were left (a link that carries its own filters, such as one from a report, wins and becomes the new saved set).
  useEffect(() => {
    try {
      if ([...params.keys()].length === 0) {
        const saved = sessionStorage.getItem('pulse.filters.tasks.query');
        if (saved) setParams(new URLSearchParams(saved), { replace: true });
      }
    } catch { /* storage blocked: filters are just not remembered */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try {
      const q = params.toString();
      if (q) sessionStorage.setItem('pulse.filters.tasks.query', q);
      else sessionStorage.removeItem('pulse.filters.tasks.query');
    } catch { /* ignore */ }
  }, [params]);
  usePersistedParams('tasks', ['call']); // the filters are still there when you come back from opening a task
  const [showNewTask, setShowNewTask] = useState(() => params.get("new") === "1");
  const [showCallForm, setShowCallForm] = useState(() => params.get("newcall") === "1");
  // one page, three ways to look at it: the list, the board (Kanban) and the calls
  const view: 'tasks' | 'board' | 'calls' = params.get('view') === 'calls' ? 'calls' : params.get('view') === 'board' ? 'board' : 'tasks';
  const setView = (v: 'tasks' | 'board' | 'calls') => setParams((p) => { const n = new URLSearchParams(p); if (v === 'tasks') { n.delete('view'); n.delete('call'); } else { n.set('view', v); if (v === 'board') n.delete('call'); } return n; });
  const isAdminUser = usePermission("role.manage");
  const convertToCalls = useConvertTasksToCalls();
  const [selected, setSelected]       = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus]   = useState<string | null>(null);
  const [bulkPending, setBulkPending] = useState(false);
  const qc = useQueryClient();

  const {
    currentUser,
    isManagerOrAdmin,
    canViewAllTasks,
    hasOrgWideAccess,
    canSwitchDepartment,
    effectiveDeptId,
  } = useRoleScope();
  // a link such as Home's "All my tasks" asks for the person's own tasks without putting their id in the address
  const location = useLocation();
  // opened from the assistant (or a link) while already on this page: open the form it asked for
  useEffect(() => {
    if (params.get("new") === "1") setShowNewTask(true);
    if (params.get("newcall") === "1") setShowCallForm(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
  useEffect(() => {
    if ((location.state as { myTasks?: boolean } | null)?.myTasks && currentUser?.id) setIdFilter("assignee_id", currentUser.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, currentUser?.id]);
  // a person in one department never needs to sort or filter by department
  const sortOptions = canSwitchDepartment ? SORT_OPTIONS : SORT_OPTIONS.filter((o) => o.key !== 'department');

  // Granular permission flags still used in the action toolbar
  const canCreate = usePermission("task.create");
  const viewOnly = useViewOnly();
  const canAssign  = usePermission("task.assign");
  const canDelete  = usePermission("task.delete");

  // For employees/managers: department is always their own; only Admin/Management can switch.
  const selectedDeptId   = idf.department_id || undefined;
  const departmentId     = effectiveDeptId(selectedDeptId);
  const assigneeIds      = idf.assignee_id || undefined;
  const statusId         = idf.status_id || undefined;
  const priorityId       = idf.priority_id || undefined;
  const searchQuery      = params.get("q")             ?? "";
  const overdue          = params.get("overdue")       === "true";
  const overBudget       = params.get("over_budget")   === "true";
  const dueThisWeek      = params.get("due_this_week") === "true";
  const statusParam      = params.get("status")        ?? (overdue ? "overdue" : "all");
  const dateFilter       = dateFilterFromParams(params);
  const dateActive       = isDateFilterActive(dateFilter);
  const dateChip         = describeDateFilter(dateFilter);

  // Drill filters — dept chip only shown when user can actually switch it
  const hasDrillFilters = Boolean(
    (canSwitchDepartment && departmentId) || assigneeIds || statusId ||
    priorityId || searchQuery || overdue || overBudget || dueThisWeek || dateActive ||
    (statusParam !== "all")
  );

  const { data: departments } = useDepartments();
  const { data: workflows }   = useWorkflows();
  const defaultWorkflow = workflows?.find((w) => w.is_default) ?? workflows?.[0];
  const { data: statuses }    = useWorkflowStatuses(defaultWorkflow?.id);
  const { data: priorities }  = usePriorities(departmentId);
  const { data: members }     = useUsers(departmentId, canViewAllTasks);

  // Dept name for the locked-dept badge (non-org-wide users)
  const lockedDeptName = !hasOrgWideAccess
    ? departments?.find((d) => d.id === departmentId)?.name
    : undefined;

  // One month at a time, with every task of it. A search, a date filter or an "overdue" link looks across all months instead.
  const monthView = useMonthView('tasks.month');
  const allMonths = !!(searchQuery || dateActive || overdue || overBudget || dueThisWeek);
  const month = allMonths ? undefined : monthView.month;

  // the stage chosen in the filter is applied by the server
  const stageParam = ["todo", "in_progress", "in_review", "blocked", "on_hold", "done", "cancelled"].includes(statusParam) ? statusParam : undefined;
  const filterParams = {
    department_id: departmentId,
    assignee_id:   assigneeIds,
    priority_id:   priorityId,
    q:             searchQuery || undefined,
    include_subtasks: (searchQuery || params.get("include_subtasks") === "true") ? "true" : undefined,
    due_this_week: dueThisWeek ? "true" : undefined,
    month,
    ...dateFilterQuery(dateFilter),
  };
  const { data: serverCounts } = useTaskStageCounts(filterParams as Record<string, string | undefined>);
  const { data, isLoading, isError } = useTasks({
    month,
    limit: "2000",
    department_id: departmentId,
    assignee_id:   assigneeIds,
    status_id:     statusId,
    stage:         stageParam,
    priority_id:   priorityId,
    q:             searchQuery || undefined,
    // a search also finds subtasks; each one is shown as a subtask of its main task
    include_subtasks: (searchQuery || params.get("include_subtasks") === "true") ? "true" : undefined,
    // Overdue / over-budget are computed server-side (business days + the assignee's holidays,
    // logged vs. budget) so this list matches the dashboard number it was opened from.
    overdue:       overdue ? "true" : undefined,
    over_budget:   overBudget ? "true" : undefined,
    due_this_week: dueThisWeek ? "true" : undefined,
    ...dateFilterQuery(dateFilter),
  });

  const rawTasks = useMemo(() => data?.items ?? [], [data]);
  // a tick never stays on a task that is no longer shown (another month or other filters), so an action cannot reach it by accident
  const shownKey = `${month ?? 'all'}|${params.toString()}|${JSON.stringify(idf)}`;
  useEffect(() => { setSelected(new Set()); }, [shownKey]);

  // each department has its own priorities: managers can change a row's priority, so they are loaded for every department that has tasks on screen
  const deptIdsOnScreen = useMemo(() => [...new Set(((data?.items ?? []) as any[]).map((t) => t.department_id ?? t.department?.id).filter(Boolean))] as string[], [data]);
  const priorityQueries = useQueries({
    queries: deptIdsOnScreen.map((id) => ({ queryKey: ['priorities', id], queryFn: () => apiClient.priorities.list(id), enabled: isManagerOrAdmin, staleTime: 10 * 60_000 })),
  });
  const prioritiesFor = (id: string | null | undefined): any[] => {
    const i = id ? deptIdsOnScreen.indexOf(id) : -1;
    return (i >= 0 ? (priorityQueries[i]?.data as any[] | undefined) : undefined) ?? [];
  };

  const loadedCounts = useMemo(() => {
    const c = { all: 0, todo: 0, inProgress: 0, inReview: 0, blocked: 0, onHold: 0, done: 0, cancelled: 0, overdue: 0 };
    for (const taskItem of rawTasks) {
      const t = taskItem as any;
      c.all++;
      const stage = taskStage(t.status);
      if (stage === "done") c.done++;
      else if (stage === "cancelled") c.cancelled++;
      else if (stage === "on_hold") c.onHold++;
      else if (stage === "in_review") c.inReview++;
      else if (stage === "blocked") c.blocked++;
      else if (stage === "in_progress") c.inProgress++;
      else c.todo++;
      // Finished and cancelled work is never overdue.
      if (stage !== "done" && stage !== "cancelled" && t.due_date && isTaskOverdue(t)) c.overdue++;
    }
    return c;
  }, [rawTasks]);

  const counts = serverCounts
    ? { all: serverCounts.all, todo: serverCounts.todo, inProgress: serverCounts.in_progress, inReview: serverCounts.in_review, blocked: serverCounts.blocked, onHold: serverCounts.on_hold, done: serverCounts.done, cancelled: serverCounts.cancelled, overdue: serverCounts.overdue }
    : loadedCounts;

  const statusIdList = useMemo(() => (statusId ? statusId.split(',').filter(Boolean) : []), [statusId]);
  const tasks = useMemo(() => {
    return rawTasks.filter((t: any) => {
      if (statusIdList.length > 0 && !statusIdList.includes(t.status_id) && !statusIdList.includes(t.status?.id)) {
        return false;
      }
      const stage = taskStage(t.status);
      const isClosed = stage === "done" || stage === "cancelled";
      if (["todo", "in_progress", "in_review", "blocked", "on_hold", "done", "cancelled"].includes(statusParam)) return stage === statusParam;
      if (statusParam === "overdue") return overdue ? true : !isClosed && t.due_date && isTaskOverdue(t);
      return true;
    });
  }, [rawTasks, statusParam, statusId]);

  // the number of tasks the list holds under its filters: the server's count when it is known, so it does not grow as more are loaded
  const stageTotals: Record<string, number> = { all: counts.all, todo: counts.todo, in_progress: counts.inProgress, in_review: counts.inReview, blocked: counts.blocked, on_hold: counts.onHold, done: counts.done, cancelled: counts.cancelled, overdue: counts.overdue };
  const shownTotal = serverCounts && !statusId ? stageTotals[statusParam] ?? tasks.length : tasks.length;

  // Resolve chip labels from reference data, not from returned tasks
  // This ensures labels still show even when the filter returns 0 results
  const departmentName = departments?.find((d) => d.id === departmentId)?.name;
  const namesOf = (list: any[] | undefined, csv: string | undefined) => (csv ? csv.split(',').filter(Boolean).map((id) => list?.find((x: any) => x.id === id)?.label ?? id).join(', ') : null);
  const statusLabel    = namesOf(statuses as any[], statusId);
  const shortName = useShortName();
  const priorityLabel  = namesOf(priorities as any[], priorityId);
  const assigneeLabel  = useMemo(() => {
    if (!assigneeIds) return null;
    const ids = assigneeIds.split(",").filter(Boolean);
    if (ids.length === 0) return null;
    if (ids.length === 1) {
      // Resolve name from the members list only — avoids depending on `tasks`
      const member = (members as any[])?.find((m: any) => m.id === ids[0]);
      const name = member?.full_name;
      return name ? `${shortName(name)}'s tasks` : "1 person";
    }
    const names = ids.map((id) => (members as any[])?.find((m: any) => m.id === id)?.full_name).filter(Boolean);
    return names.length === ids.length && names.length <= 3 ? names.map((n) => shortName(n)).join(", ") : `${ids.length} team members`;
  }, [assigneeIds, members, shortName]);

  const { sorted: sortedTasks, sort } = useTableSort<any>(tasks, {
    title: (t) => t.title,
    time: (t) => t.total_logged_minutes ?? t.totalLoggedMinutes ?? 0,
    department: (t) => t.department?.name,
    status: (t) => t.status?.label,
    priority: (t) => t.priority?.label,
    assignee: (t) => t.assignee?.full_name,
    assigner: (t) => t.created_by?.full_name ?? t.createdBy?.full_name,
    due: (t) => (endOf(t) ? new Date(endOf(t)!) : null),
    created: (t) => (t.created_at ? new Date(t.created_at) : null),
  }, { key: 'created', dir: 'desc' });

  const selectableTasks = useMemo(() =>
    tasks.filter((t: any) => isManagerOrAdmin || isDoing(t, currentUser?.id)),
    [tasks, isManagerOrAdmin, currentUser?.id]);

  const allSelected = selectableTasks.length > 0 && selectableTasks.every((t) => selected.has(t.id));

  function toggleAll()         { setSelected(allSelected ? new Set() : new Set(selectableTasks.map((t) => t.id))); }
  function toggleOne(id: string) { setSelected((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; }); }

  async function runBulk(action: "reassign" | "transition" | "archive" | "delete", payload: { assignee_id?: string | null; status_id?: string } = {}) {
    setBulkPending(true);
    try {
      const res = await apiClient.tasks.bulk({ ids: [...selected], action, ...payload });
      setBulkStatus(res.failed > 0 ? `${res.succeeded} updated, ${res.failed} failed.` : `${res.succeeded} task(s) updated.`);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["tasks"] });
    } catch (err) { setBulkStatus(err instanceof Error ? err.message : "Bulk action failed"); }
    finally { setBulkPending(false); }
  }

  // Employees can't delete: they send each selected task to a manager as a delete request.
  async function requestBulk(actionType: 'delete' | 'convert_to_call') {
    setBulkPending(true);
    let sent = 0;
    let failed = 0;
    for (const id of selected) {
      try { await apiClient.tasks.requestAction(id, actionType); sent++; } catch { failed++; }
    }
    const what = actionType === 'delete' ? 'delete' : 'convert-to-call';
    setBulkStatus(failed > 0 ? `${sent} ${what} request(s) sent, ${failed} could not be sent (already pending?).` : `${sent} ${what} request(s) sent for approval.`);
    setSelected(new Set());
    qc.invalidateQueries({ queryKey: ["task-action-requests"] });
    setBulkPending(false);
  }

  // the order of the list is kept for the task page (previous / next task)
  useEffect(() => {
    try {
      sessionStorage.setItem('pulse.tasklist.order', JSON.stringify(sortedTasks.filter((t: any) => canViewAllTasks || isDoing(t, currentUser?.id)).map((t: any) => ({ id: t.id, title: t.title, parent_title: t.parent_task?.title ?? null }))));
    } catch { /* storage blocked: the task page just has no previous / next */ }
  }, [sortedTasks, canViewAllTasks, currentUser?.id]);

  function setParam(key: string, val: string) {
    if (ID_KEYS.includes(key)) { setIdFilter(key, val); return; }
    setParams((p) => { const n = new URLSearchParams(p); val ? n.set(key, val) : n.delete(key); return n; });
  }

  function handleStatusFilter(filter: "all" | "todo" | "in_progress" | "in_review" | "blocked" | "on_hold" | "done" | "cancelled" | "overdue") {
    setIdFilter("status_id", "");
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (filter === "all") {
        n.delete("status");
        n.delete("overdue");
        n.delete("status_id");
      } else if (filter === "overdue") {
        n.set("status", "overdue");
        n.set("overdue", "true");
        n.delete("status_id");
      } else {
        n.set("status", filter);
        n.delete("overdue");
        n.delete("status_id");
      }
      return n;
    });
  }

  const filterMenu = (
        <FilterMenu
          activeCount={[canSwitchDepartment ? departmentId : "", priorityId, assigneeIds, statusId, statusParam !== "all" ? statusParam : "", overdue, overBudget, dueThisWeek, dateActive, searchQuery].filter(Boolean).length}
          sort={sort}
          sortOptions={sortOptions}
          align="right"
        >
{canSwitchDepartment && (<FilterField label="Department">
          <NeuSelect
            value={departmentId ?? ""}
            onChange={(v) => setParam("department_id", v)}
            options={[{ value: "", label: "All Departments" }, ...(departments ?? []).map((d) => ({ value: d.id, label: d.name }))]}
            placeholder="All Departments"
            style={{ width: "100%" }}
          />
</FilterField>)}


<FilterField label="Priority">
        <MultiSelect
          value={priorityId ?? ""}
          onChange={(v) => setParam("priority_id", v)}
          options={(priorities ?? []).map((p) => ({ value: p.id, label: p.label }))}
          allLabel="All priorities"
          style={{ width: "100%" }}
        />
</FilterField>


{canViewAllTasks && <FilterField label="Assigned to">
        {canViewAllTasks && (
          <MultiSelect
            value={assigneeIds ?? ""}
            onChange={(v) => setParam("assignee_id", v)}
            options={((members as any[]) ?? []).map((m: any) => ({ value: m.id, label: m.full_name }))}
            allLabel="All members"
            style={{ width: "100%" }}
          />
        )}


</FilterField>}
          <FilterField label="Status">
            <div className="status-grid">
                      <FilterLegendButton label="All" count={counts.all} isActive={statusParam === "all"} onClick={() => handleStatusFilter("all")} color="#64748b" />
              <FilterLegendButton label="To Do" count={counts.todo} isActive={statusParam === "todo"} onClick={() => handleStatusFilter("todo")} color="#8a98b6" />
              <FilterLegendButton label="In Progress" count={counts.inProgress} isActive={statusParam === "in_progress"} onClick={() => handleStatusFilter("in_progress")} color="#2f78f2" />
              <FilterLegendButton label="In Review" count={counts.inReview} isActive={statusParam === "in_review"} onClick={() => handleStatusFilter("in_review")} color="#7c5cf0" />
              <FilterLegendButton label="Blocked" count={counts.blocked} isActive={statusParam === "blocked"} onClick={() => handleStatusFilter("blocked")} color="#e2566c" />
              <FilterLegendButton label="On Hold" count={counts.onHold} isActive={statusParam === "on_hold"} onClick={() => handleStatusFilter("on_hold")} color="#0d59d2" icon={<PauseCircle className="w-3 h-3" />} />
              <FilterLegendButton label="Completed" count={counts.done} isActive={statusParam === "done"} onClick={() => handleStatusFilter("done")} color="#2253a1" />
              <FilterLegendButton label="Cancelled" count={counts.cancelled} isActive={statusParam === "cancelled"} onClick={() => handleStatusFilter("cancelled")} color="#94a3b8" icon={<XCircle className="w-3 h-3" />} />
              <FilterLegendButton label="Overdue" count={counts.overdue} isActive={statusParam === "overdue"} onClick={() => handleStatusFilter("overdue")} color="#dc2626" />
            </div>


          </FilterField>
          <FilterField label="Date">
            <DateRangeFilter
              value={dateFilter}
              onChange={(next) => setParams((p) => writeDateFilterParams(p, next))}
              fields={["due", "start", "created", "completed"]}
            />
          </FilterField>
          <FilterField label="Exact stage">
            <MultiSelect
              value={statusId ?? ""}
              onChange={(v) => { setIdFilter("status_id", v); if (v) setParams((p) => { const n = new URLSearchParams(p); n.delete("status"); n.delete("overdue"); return n; }); }}
              options={(statuses ?? []).map((st: any) => ({ value: st.id, label: st.label }))}
              allLabel="Any stage"
              style={{ width: "100%" }}
            />
          </FilterField>
        </FilterMenu>
  );
  const monthPicker = allMonths ? <span className="chip chip-blue">All months</span> : <MonthStepper value={monthView.range} onChange={monthView.setRange} allowFuture />;
  const mine = assigneeIds === currentUser?.id;
  const toggleMine = () => setParam("assignee_id", mine ? "" : (currentUser?.id ?? ""));
  const quickStages = [["all", "All", counts.all], ["in_progress", "In progress", counts.inProgress], ["todo", "To do", counts.todo], ["overdue", "Overdue", counts.overdue], ["on_hold", "On hold", counts.onHold], ["in_review", "In review", counts.inReview], ["done", "Done", counts.done]] as const;

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Header: on a phone the top bar names the page and the + button creates */}
      {isMobile ? (
        <Fab actions={canCreate ? [{ label: "Add call", icon: Phone, onClick: () => setShowCallForm(true) }, { label: "New task", icon: ListTodo, onClick: () => setShowNewTask(true) }] : []} />
      ) : <PageHeader
        title="All Tasks"
        subtitle={view === 'calls' ? 'Customer calls: when, how long, and what happened' : view === 'board' ? (viewOnly ? 'Where every task stands' : 'Drag a card to change its status') : <>{shownTotal} task{shownTotal !== 1 ? "s" : ""}{hasDrillFilters ? " (filtered)" : ""}</>}
        actions={
          <>
            {canCreate && (
              <button type="button" onClick={() => setShowCallForm(true)} className={`${view === 'calls' ? 'btn-primary' : 'btn-neu'} gap-1.5`}>
                <Phone className="w-4 h-4" /> Add call
              </button>
            )}
            {canCreate && (
              <button onClick={() => setShowNewTask((v) => !v)} className={view === 'calls' ? 'btn-neu' : 'btn-primary'}>
                {showNewTask ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                {showNewTask ? "Cancel" : "New Task"}
              </button>
            )}
          </>
        }
      />}
      {isMobile && showNewTask && canCreate && (
        <Portal>
          <div className="fixed inset-0 z-50 flex items-center justify-center" role="dialog" aria-modal="true" aria-label="New task" style={{ background: "rgba(16,34,74,0.45)" }}>
            <div className="m-newtask">
              <div className="m-newtask-bar">
                <button type="button" onClick={() => setShowNewTask(false)} aria-label="Close"><X className="h-5 w-5" /></button>
                <h2>New task</h2>
              </div>
              <NewTaskForm onDone={() => setShowNewTask(false)} />
            </div>
          </div>
        </Portal>
      )}

      {/* List | Board | Calls */}
      <div className="seg m-views">
        <button type="button" onClick={() => setView('tasks')} aria-pressed={view === 'tasks'} className="seg-btn inline-flex items-center gap-1.5"><ListTodo className="w-4 h-4" /> List</button>
        <button type="button" onClick={() => setView('board')} aria-pressed={view === 'board'} className="seg-btn inline-flex items-center gap-1.5"><Columns3 className="w-4 h-4" /> Board</button>
        <button type="button" onClick={() => setView('calls')} aria-pressed={view === 'calls'} className="seg-btn inline-flex items-center gap-1.5"><Phone className="w-4 h-4" /> Calls</button>
      </div>

      {showCallForm && canCreate && <CallFormModal mode="create" onClose={() => setShowCallForm(false)} />}

      {view === 'calls' ? (
        <CallsPanel />
      ) : view === 'board' ? (
        <KanbanBoardPage embedded newTaskOpen={showNewTask && !isMobile} onNewTaskDone={() => setShowNewTask(false)} />
      ) : (
        <>
      {/* New task form */}
      {showNewTask && canCreate && !isMobile && (
        <div className="animate-pop-in">
          <NewTaskForm onDone={() => setShowNewTask(false)} />
        </div>
      )}


      {/* Bulk status toast */}
      {bulkStatus && (
        <div className="flex items-center justify-between rounded-2xl px-4 py-3 text-sm font-semibold animate-fade-in" style={{ background: "var(--brand-soft)", color: "var(--text-primary)" }}>
          <span>{bulkStatus}</span>
          <button onClick={() => setBulkStatus(null)} className="ml-2 text-xs font-bold hover:underline" style={{ color: "var(--brand)" }}>Dismiss</button>
        </div>
      )}

      {/* Active drill-down filters */}
      {hasDrillFilters && (
        <div className="flex flex-wrap items-center gap-2">
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--brand)" }} />
          <span className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--text-faint)" }}>Active filters</span>
          {departmentName && <Badge color="blue">{departmentName}</Badge>}
          {assigneeLabel  && <Badge color="blue">{assigneeLabel}</Badge>}
          {statusLabel    && <Badge color="blue">Status: {statusLabel}</Badge>}
          {priorityLabel  && <Badge color="blue">Priority: {priorityLabel}</Badge>}
          {statusParam !== "all" && statusParam !== "overdue" && <Badge color="blue">{{ todo: "To Do", in_progress: "In Progress", on_hold: "On Hold", done: "Completed", cancelled: "Cancelled", blocked: "Blocked" }[statusParam] ?? statusParam}</Badge>}
          {overdue        && <Badge color="red">Overdue</Badge>}
          {overBudget     && <Badge color="amber">Over Budget</Badge>}
          {dueThisWeek    && <Badge color="purple">Due This Week</Badge>}
          {dateChip       && <Badge color="blue">{dateChip}</Badge>}
          <button onClick={() => { setParams({}); setIdf({}); }} className="btn-ghost !py-1 text-xs"><X className="w-3 h-3" /> Clear all</button>
        </div>
      )}

      {/* Search + selectors in one rounded bar */}
      {isMobile ? (
        <div className="m-filters">
          <div className="m-searchline">
            <SearchBox value={searchQuery} onChange={(v) => setParam("q", v)} placeholder="Search tasks…" />
            {filterMenu}
          </div>
          <div className="m-chips" role="group" aria-label="Quick filters">
            {!viewOnly && <button type="button" className="m-chip" aria-pressed={mine} onClick={toggleMine}><UserRound className="h-3.5 w-3.5" /> My tasks</button>}
            {quickStages.map(([key, label, n]) => (key !== "all" && n === 0 && statusParam !== key ? null : (
              <button key={key} type="button" className="m-chip" aria-pressed={statusParam === key} onClick={() => handleStatusFilter(key)}>{label} <b>{n}</b></button>
            )))}
          </div>
          <div className="m-month">{monthPicker}</div>
        </div>
      ) : <FilterBar>
        <SearchBox value={searchQuery} onChange={(v) => setParam("q", v)} placeholder="Search tasks…" />
        {monthPicker}
        <span className="flex-1" />
        {!viewOnly && <button
          type="button"
          aria-pressed={assigneeIds === currentUser?.id}
          onClick={() => setParam("assignee_id", assigneeIds === currentUser?.id ? "" : (currentUser?.id ?? ""))}
          className={`${assigneeIds === currentUser?.id ? "btn-primary" : "btn-neu"} !py-2 !px-4 gap-2`}
        >
          <UserRound className="h-4 w-4" /> My tasks
        </button>}
        {filterMenu}
      </FilterBar>}

      {/* The list: one card, select and sort on top (status is chosen in Filters), a row per task with fixed columns */}
      <section className={isMobile ? "m-list" : "neu-card !p-0 overflow-hidden"}>
        {(!isMobile || selected.size > 0) && <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-3.5 pb-3" style={{ borderBottom: "1px solid var(--line)" }}>
          <div className="flex items-center gap-3">
            {!viewOnly && <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold" style={{ color: "var(--ink-2)" }}>
              <input type="checkbox" checked={allSelected} disabled={selectableTasks.length === 0} onChange={toggleAll} aria-label="Select all" className="w-4 h-4 rounded disabled:opacity-30" />
              Select all
            </label>}
            {tasks.length > 1 && (
              <SortBar
                className="phone-hide"
                options={sortOptions.map((o) => ({ ...o, firstDir: ["time", "due", "created"].includes(o.key) ? ("desc" as const) : ("asc" as const) }))}
                sortKey={sort.key}
                sortDir={sort.dir}
                onSort={(k) => sort.toggle(k)}
              />
            )}
          </div>
        </div>}
        {/* column heads (wide screens) */}
        {tasks.length > 0 && (
          <div className="task-row task-head hidden xl:grid text-[10px] font-extrabold uppercase tracking-wider" style={{ ['--task-cols' as any]: listTemplate(DEFAULT_COLUMNS), color: "var(--ink-3)", background: "var(--surface-2)", borderBottom: "1px solid var(--line)" }}>
            <span /> <span>Task</span>
            {DEFAULT_COLUMNS.map((k) => <span key={k} className={k === 'time' ? 'text-right' : ''}>{LIST_COLUMNS.find((c) => c.key === k)!.label}</span>)}
          </div>
        )}

        <div>
        {isLoading && <ContentLoader />}
        {isError && (
          <div className="p-6 text-center text-sm" style={{ color: "var(--coral)" }}>Failed to load tasks. Check your connection and refresh.</div>
        )}
        {!isLoading && !isError && tasks.length === 0 && (
          <div className="p-4">
            <EmptyState
              icon={<ListTodo className="w-8 h-8" style={{ color: "var(--ink-3)" }} />}
              title="No tasks found"
              subtitle={hasDrillFilters ? "No tasks match these filters." : "Create your first task to get started."}
              action={!hasDrillFilters ? { label: "Create Task", onClick: () => setShowNewTask(true) } : undefined}
            />
          </div>
        )}
        {sortedTasks.map((t: any) => {
          const isSelf = isDoing(t, currentUser?.id);
          return (
            <TaskListRow
              key={t.id}
              t={t}
              columns={DEFAULT_COLUMNS}
              selected={selected.has(t.id)}
              canSelect={isManagerOrAdmin || isSelf}
              canOpen={canViewAllTasks || isSelf}
              onToggle={() => toggleOne(t.id)}
              currentUserId={currentUser?.id}
              isManagerOrAdmin={isManagerOrAdmin}
              statuses={(statuses as any[]) ?? []}
              workflowId={defaultWorkflow?.id}
              prioritiesFor={prioritiesFor}
              members={(members as any[]) ?? []}
            />
          );
        })}
        </div>
      </section>

      {/* Floating bulk action bar */}
      {selected.size > 0 && (
        <div className="m-bulk fixed inset-x-0 bottom-6 z-50 flex justify-center pointer-events-none px-4">
        <div
          className="pointer-events-auto flex items-center gap-2.5 rounded-full pl-5 pr-3 py-2.5 animate-fade-in overflow-x-auto"
          style={{ background: 'var(--pop-bg)', border: "1px solid var(--line)", boxShadow: "var(--shadow-pop)", maxWidth: "100%" }}
        >
          <span className="text-sm font-bold whitespace-nowrap rounded-full px-3 py-1" style={{ background: "var(--brand-soft)", color: "var(--brand)" }}>{selected.size} selected</span>
          
          {canAssign && isManagerOrAdmin && (
            <div className="flex items-center gap-1.5 shrink-0">
              <NeuSelect
                value=""
                onChange={(v) => { if (v) runBulk("reassign", { assignee_id: v }); }}
                options={[
                  ...((members as any[]) ?? []).map((m: any) => ({ value: m.id, label: m.full_name })),
                ]}
                placeholder="Reassign to…"
                compact
                disabled={bulkPending}
                style={{ width: "11rem" }}
              />
            </div>
          )}

          <NeuSelect
            value=""
            onChange={(v) => { if (v) runBulk("transition", { status_id: v }); }}
            options={(statuses ?? []).map((s: any) => ({ value: s.id, label: s.label }))}
            placeholder="Move to status…"
            compact
            disabled={bulkPending}
            style={{ width: "11rem" }}
          />

          {canDelete && (
            <button
              disabled={bulkPending}
              onClick={async () => { if (await appConfirm({ title: `Archive ${selected.size} task(s)?`, message: 'They move to Archived Tasks in the admin panel and can be restored.', confirmLabel: 'Archive', variant: 'warning' })) runBulk("archive"); }}
              className="btn-neu !py-1.5 !px-3 !text-xs gap-1.5 shrink-0 !text-red-600"
            >
              <Archive className="w-3.5 h-3.5" /> Archive
            </button>
          )}

          {isAdminUser && (
            <button
              disabled={bulkPending || convertToCalls.isPending}
              onClick={async () => {
                if (!(await appConfirm({ title: `Convert ${selected.size} task(s) to customer calls?`, message: 'Each becomes a call for its owner.', confirmLabel: 'Convert to calls', variant: 'warning' }))) return;
                try {
                  const res = await convertToCalls.mutateAsync([...selected]);
                  setBulkStatus(res.failed > 0 ? `${res.succeeded} converted to calls, ${res.failed} could not be converted (${res.results.find((r) => !r.ok)?.error ?? 'see details'}).` : `${res.succeeded} task(s) converted to calls. Their owners can now add the details under Calls.`);
                  setSelected(new Set());
                } catch (err) { setBulkStatus(err instanceof Error ? err.message : "Conversion failed"); }
              }}
              className="btn-neu !py-1.5 !px-3 !text-xs gap-1.5 shrink-0"
            >
              <Phone className="w-3.5 h-3.5" /> Convert to calls
            </button>
          )}

          {canDelete ? (
            <button
              disabled={bulkPending}
              onClick={async () => { if (await appConfirm({ title: `Delete ${selected.size} task(s) permanently?`, message: 'This removes them for good and cannot be undone. Use Archive if you may need them again.', confirmLabel: 'Delete', variant: 'danger' })) runBulk("delete"); }}
              className="btn-neu !py-1.5 !px-3 !text-xs gap-1.5 shrink-0 !text-red-600"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
          ) : (
            <button
              disabled={bulkPending}
              onClick={async () => { if (await appConfirm({ title: `Request deletion of ${selected.size} task(s)?`, message: 'Your manager will review the request. Nothing is deleted until they approve.', confirmLabel: 'Send request', variant: 'danger' })) requestBulk('delete'); }}
              className="btn-neu !py-1.5 !px-3 !text-xs gap-1.5 shrink-0 !text-red-600"
            >
              <Trash2 className="w-3.5 h-3.5" /> Request delete
            </button>
          )}

          {!isAdminUser && (
            <button
              disabled={bulkPending}
              onClick={async () => { if (await appConfirm({ title: `Ask to convert ${selected.size} task(s) to calls?`, message: 'Nothing changes until your manager approves.', confirmLabel: 'Send request', variant: 'warning' })) requestBulk('convert_to_call'); }}
              className="btn-neu !py-1.5 !px-3 !text-xs gap-1.5 shrink-0"
            >
              <Phone className="w-3.5 h-3.5" /> Request call conversion
            </button>
          )}

          <button onClick={() => setSelected(new Set())} className="nav-icon-btn w-8 h-8 shrink-0" aria-label="Clear selection">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}

function FilterLegendButton({ label, count, isActive, onClick, icon }: { label: string; count: number; isActive: boolean; onClick: () => void; color?: string; icon?: React.ReactNode }) {
  // the same colours as everywhere else: to do blue, in progress violet, on hold amber, completed green, overdue coral
  const l = label.toLowerCase();
  const tone = /overdue/.test(l) ? 'coral' : /complet|done/.test(l) ? 'green' : /hold/.test(l) ? 'amber' : /review/.test(l) ? 'rose' : /progress/.test(l) ? 'violet' : /to ?do/.test(l) ? 'blue' : 'grey';
  return (
    <button type="button" onClick={onClick} aria-pressed={isActive} className={`status-opt tone-${tone} ${isActive ? 'is-on' : ''}`}>
      {icon ? <span className="status-opt-ico">{icon}</span> : <span className="status-opt-dot" />}
      <span className="flex-1 min-w-0 min-w-0 break-words text-left">{label}</span>
      <span className="status-opt-n">{count}</span>
    </button>
  );
}
