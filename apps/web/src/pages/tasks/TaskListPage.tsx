import { askFinishTime, isWorkingNow } from "../../components/FinishTimeHost";
import { useViewOnly } from "../../lib/permissions/useViewOnly";
import { KanbanBoardPage } from "./KanbanBoardPage";
import { endOf } from '../../lib/utils/overdue';
import { WORK_DAY_MINUTES } from '@taskapp/shared-types';
import { useEffect, useMemo, useState } from "react";
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { UserRound } from "lucide-react";
import { MonthStepper } from "../scorecard/MonthStepper";
import { useMonthView } from "../../features/tasks/useMonthView";
import { SearchBox } from "../../components/ui/FilterBar";
import { isTaskOverdue } from '../../lib/utils/overdue';
import { appConfirm } from '../../components/ConfirmHost';
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { ListTree, Phone, ListTodo, Columns3, X, Plus, Archive, XCircle, PauseCircle, Trash2, Search } from "lucide-react";
import { useDepartments, usePriorities, useTasks, useTaskStageCounts, useUsers, useWorkflowStatuses, useWorkflows } from "../../features/tasks/hooks";
import { useFlow } from "../../components/ui/useFlow";
import { FloatBar } from "../../components/ui/FloatBar";
import { toast } from "../../lib/toast/toast-store";
import { NeuSelect } from "../../components/NeuSelect";
import { NewTaskForm } from "../../features/tasks/NewTaskForm";
import { CompletedTimeChip, WorkSessionTimer } from "../../features/tasks/WorkSessionTimer";
import { apiClient } from "../../lib/api-client/client";
import { useRoleScope } from "../../lib/permissions/useRoleScope";
import { usePermission } from "../../lib/permissions/usePermission";
import { useTableSort } from "../../components/SortableTable";
import { MultiSelect } from "../../components/ui/MultiSelect";
import { usePersistedParams, usePersistedState } from "../../lib/utils/usePersisted";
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
import { TaskListRow } from './TaskListRow';
import { isDoing } from '../../lib/utils/isDoing';
import { useShortName } from '../../lib/names';
import { useIsMobile } from '../../lib/useIsMobile';
import { Fab } from '../../components/ui/Fab';
import { Portal } from '../../components/ui/Portal';
import { Popup } from '../../components/ui/Popup';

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
  const [monthSlot, setMonthSlot] = useState<HTMLElement | null>(null);
  const [filterSlot, setFilterSlot] = useState<HTMLElement | null>(null);
  const [showCallForm, setShowCallForm] = useState(() => params.get("newcall") === "1");
  // one page, three ways to look at it: the list, the board (Kanban) and the calls
  const view: 'tasks' | 'board' | 'calls' = params.get('view') === 'calls' ? 'calls' : params.get('view') === 'board' ? 'board' : 'tasks';
  const setView = (v: 'tasks' | 'board' | 'calls') => setParams((p) => { const n = new URLSearchParams(p); if (v === 'tasks') { n.delete('view'); n.delete('call'); } else { n.set('view', v); if (v === 'board') n.delete('call'); } return n; });
  const isAdminUser = usePermission("role.manage");
  const convertToCalls = useConvertTasksToCalls();
  const [selected, setSelected]       = useState<Set<string>>(new Set());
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

  async function runBulk(action: "reassign" | "transition" | "archive" | "delete", payload: { assignee_id?: string | null; status_id?: string } = {}) {
    let finish: Awaited<ReturnType<typeof askFinishTime>> = null;
    // marking tasks Completed outside working hours: when were they finished?
    if (action === "transition" && !isWorkingNow() && (statuses ?? []).some((s: any) => s.id === payload.status_id && s.category === "done")) {
      finish = await askFinishTime();
      if (!finish) return;
    }
    setBulkPending(true);
    try {
      const res = await apiClient.tasks.bulk({ ids: [...selected], action, ...payload, ...finish });
      (res.failed > 0 ? toast.error(`${res.succeeded} updated, ${res.failed} failed.`) : toast.success(`${res.succeeded} task(s) updated.`));
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["tasks"] });
    } catch (err) { toast.error(err instanceof Error ? err.message : "Bulk action failed"); }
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
    if (failed > 0) toast.error(`${sent} ${what} request(s) sent, ${failed} could not be sent (already pending?).`); else toast.success(`${sent} ${what} request(s) sent for approval.`);
    setSelected(new Set());
    qc.invalidateQueries({ queryKey: ["task-action-requests"] });
    setBulkPending(false);
  }

  const flow = useFlow<any>(sortedTasks, 15, `${shownKey}|${sort.key}|${sort.dir}`);
  const pageIds = flow.shown.filter((t: any) => selectableTasks.some((x: any) => x.id === t.id)).map((t: any) => t.id as string);
  const allSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  function toggleAll()         { setSelected(allSelected ? new Set() : new Set(pageIds)); }
  function toggleOne(id: string) { setSelected((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  // a column head: up, down, then back to the usual order
  const th = (key: string, label: string) => (
    <button type="button" aria-pressed={sort.key === key} title={`Sort by ${label}`} onClick={() => sort.toggle(key)}>{label}<i>{sort.key !== key ? '↕' : sort.dir === 'asc' ? '↑' : '↓'}</i></button>
  );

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
  const monthPicker = allMonths ? <span className={isMobile ? "chip chip-blue" : "allmonths"}>All months</span> : <MonthStepper value={monthView.range} onChange={monthView.setRange} allowFuture />;
  const mine = assigneeIds === currentUser?.id;

  const toggleMine = () => setParam("assignee_id", mine ? "" : (currentUser?.id ?? ""));
  const quickStages = [["all", "All", counts.all], ["in_progress", "In progress", counts.inProgress], ["todo", "To do", counts.todo], ["overdue", "Overdue", counts.overdue], ["on_hold", "On hold", counts.onHold], ["in_review", "In review", counts.inReview], ["done", "Done", counts.done]] as const;

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Header: on a phone the top bar names the page and the + button creates */}
      {isMobile ? (
        <Fab actions={canCreate ? [{ label: "Add call", icon: Phone, onClick: () => setShowCallForm(true) }, { label: "New task", icon: ListTodo, onClick: () => setShowNewTask(true) }] : []} />
      ) : <PageHeader
        title={view === 'calls' ? 'Calls' : 'All Tasks'}
        icon={view === 'calls' ? <Phone className="w-5 h-5" /> : <ListTodo className="w-5 h-5" />}
        subtitle={view === 'calls' ? 'Customer calls: when, how long, and what happened' : view === 'board' && viewOnly ? 'Where every task stands' : `${shownTotal} task${shownTotal !== 1 ? 's' : ''} · ${allMonths ? 'All months' : new Date(`${monthView.range.start}T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}${mine ? ' · yours' : ''}`}
        actions={
          <>
            {view === 'tasks' && monthPicker}
            {view !== 'tasks' && <span ref={setMonthSlot} className="contents" />}
            {canCreate && (
              <button type="button" onClick={() => setShowCallForm(true)} className={`btn ${view === 'calls' ? 'primary' : ''}`}>
                <Phone className="i w-4 h-4" /> Add call
              </button>
            )}
            {canCreate && view !== 'calls' && (
              <button onClick={() => setShowNewTask(true)} type="button" className="btn primary">
                <Plus className="i w-4 h-4" />
                New task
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

      {showCallForm && canCreate && <CallFormModal mode="create" onClose={() => setShowCallForm(false)} />}

      <div className="stack">
      {(() => {
        const tabs = (
          <nav className="tabs" aria-label="Views">
            {([['tasks', 'List', ListTodo], ['board', 'Board', Columns3], ['calls', 'Calls', Phone]] as const).map(([k, label, Icon]) => (
              <a key={k} href={k === 'tasks' ? '/tasks' : `/tasks?view=${k}`} aria-current={view === k ? 'page' : undefined} onClick={(e) => { e.preventDefault(); setView(k); }}><Icon className="i w-4 h-4" />{label}</a>
            ))}
          </nav>
        );
        if (isMobile) return <div className="m-views">{tabs}</div>;
        return (
          <div className="card filterbox">
            <div className="toolbar">
              {tabs}
              {view !== 'tasks' && <div className="filters" ref={setFilterSlot} />}
              {view === 'tasks' && (
                <div className="filters">
                  <label className="find"><Search className="i w-4 h-4" /><input type="search" placeholder="Search tasks" aria-label="Search tasks" value={searchQuery} onChange={(e) => setParam('q', e.target.value)} /></label>
                  {!viewOnly && <button type="button" className={`btn ${mine ? 'primary' : ''}`} aria-pressed={mine} onClick={toggleMine}>My tasks</button>}
                  {filterMenu}
                  {overdue && <button type="button" className="btn" onClick={() => handleStatusFilter('all')}>Overdue only <X className="i w-3.5 h-3.5" /></button>}
                  {overBudget && <button type="button" className="btn" onClick={() => setParam('over_budget', '')}>Over budget only <X className="i w-3.5 h-3.5" /></button>}
                  {dueThisWeek && <button type="button" className="btn" onClick={() => setParam('due_this_week', '')}>Due this week only <X className="i w-3.5 h-3.5" /></button>}
                  {hasDrillFilters && <button type="button" className="btn" onClick={() => { setParams({}); setIdf({}); }}>Clear all</button>}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* New task form */}
      {showNewTask && canCreate && !isMobile && (
        <Popup title="New task" xl sticky onClose={() => setShowNewTask(false)}>
          <NewTaskForm onDone={() => setShowNewTask(false)} />
        </Popup>
      )}

      {view === 'calls' ? (
        <CallsPanel filterSlot={filterSlot} monthSlot={isMobile ? null : monthSlot} />
      ) : view === 'board' ? (
        <KanbanBoardPage embedded sharedMonth={monthView} monthSlot={isMobile ? null : monthSlot} filterSlot={filterSlot} />
      ) : (
        <>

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
      ) : null}

      {/* The list: a row per task under column heads that sort */}
      {isLoading && <ContentLoader />}
      {isError && <div className="p-6 text-center text-sm" style={{ color: "var(--coral)" }}>Failed to load tasks. Check your connection and refresh.</div>}
      {!isLoading && !isError && tasks.length === 0 && (
        <section className="card">
          <div className="empty greet">
            <b>No tasks match</b>{hasDrillFilters ? 'Clear the filters to see more.' : 'Try another month with the arrows, or add a task.'}
          </div>
        </section>
      )}
      {!isLoading && tasks.length > 0 && (
        <>
          <div ref={flow.box} className={isMobile ? "m-list" : "rows tasks"}>
            {!isMobile && (
              <div className="item trow cols-head">
                <span className="row">{!viewOnly && <input type="checkbox" data-selall checked={allSelected} disabled={pageIds.length === 0} onChange={toggleAll} aria-label="Select all" />}{th('title', 'Task')}</span>
                <span>{th('status', 'Status')}</span>
                <span className="wide">{th('assignee', 'Owner')}</span>
                <span className="wide">{th('time', 'Time')}</span>
                <span className="endcol">{th('due', 'End date')}</span>
              </div>
            )}
            {flow.shown.map((t: any) => {
              const isSelf = isDoing(t, currentUser?.id);
              return (
                <TaskListRow
                  key={t.id}
                  t={t}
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
          {flow.bar}
        </>
      )}

      {/* Floating bulk action bar */}
      {selected.size > 0 && (
        <FloatBar count={selected.size} names={tasks.filter((t: any) => selected.has(t.id)).map((t: any) => t.title)} onClear={() => setSelected(new Set())}>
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
              className="btn small danger"
            >
              <Archive className="i w-3.5 h-3.5" /> Archive
            </button>
          )}

          {isAdminUser && (
            <button
              disabled={bulkPending || convertToCalls.isPending}
              onClick={async () => {
                if (!(await appConfirm({ title: `Convert ${selected.size} task(s) to customer calls?`, message: 'Each becomes a call for its owner.', confirmLabel: 'Convert to calls', variant: 'warning' }))) return;
                try {
                  const res = await convertToCalls.mutateAsync([...selected]);
                  if (res.failed > 0) toast.error(`${res.succeeded} converted to calls, ${res.failed} could not be converted (${res.results.find((r) => !r.ok)?.error ?? 'see details'}).`); else toast.success(`${res.succeeded} task(s) converted to calls. Their owners can now add the details under Calls.`);
                  setSelected(new Set());
                } catch (err) { toast.error(err instanceof Error ? err.message : "Conversion failed"); }
              }}
              className="btn small"
            >
              <Phone className="i w-3.5 h-3.5" /> Convert to calls
            </button>
          )}

          {canDelete ? (
            <button
              disabled={bulkPending}
              onClick={async () => { if (await appConfirm({ title: `Delete ${selected.size} task(s) permanently?`, message: 'This removes them for good and cannot be undone. Use Archive if you may need them again.', confirmLabel: 'Delete', variant: 'danger' })) runBulk("delete"); }}
              className="btn small danger"
            >
              <Trash2 className="i w-3.5 h-3.5" /> Delete
            </button>
          ) : (
            <button
              disabled={bulkPending}
              onClick={async () => { if (await appConfirm({ title: `Request deletion of ${selected.size} task(s)?`, message: 'Your manager will review the request. Nothing is deleted until they approve.', confirmLabel: 'Send request', variant: 'danger' })) requestBulk('delete'); }}
              className="btn small danger"
            >
              <Trash2 className="i w-3.5 h-3.5" /> Request delete
            </button>
          )}

          {!isAdminUser && (
            <button
              disabled={bulkPending}
              onClick={async () => { if (await appConfirm({ title: `Ask to convert ${selected.size} task(s) to calls?`, message: 'Nothing changes until your manager approves.', confirmLabel: 'Send request', variant: 'warning' })) requestBulk('convert_to_call'); }}
              className="btn small"
            >
              <Phone className="i w-3.5 h-3.5" /> Request call conversion
            </button>
          )}

        </FloatBar>
      )}
        </>
      )}
      </div>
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
