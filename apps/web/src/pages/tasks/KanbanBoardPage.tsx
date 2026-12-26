import { prefetchTask } from '../../features/tasks/hooks';
import { endOf } from '../../lib/utils/overdue';
import { useMemo, useRef, useState } from "react";
import { createPortal } from 'react-dom';
import { ChevronRight, Search } from 'lucide-react';
import { useFlow } from '../../components/ui/useFlow';
import { Popup } from '../../components/ui/Popup';
import { useIsMobile } from '../../lib/useIsMobile';
import { stageLabel, stageOf } from '../../lib/utils/stage';
import { STAGE_ICON, WorkCard } from '../../features/tasks/WorkCard';
import { Steps } from '../../features/tasks/Steps';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { FilterBar, SearchBox } from '../../components/ui/FilterBar';
import { UserRound } from 'lucide-react';
import { MonthStepper } from '../scorecard/MonthStepper';
import { useMonthView } from '../../features/tasks/useMonthView';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { isTaskOverdue } from '../../lib/utils/overdue';
import { PageHeader } from "../../components/ui/PageHeader";
import { Avatar } from "../../components/ui/Avatar";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Kanban, ListTodo, Plus, Building2, Lock, Clock, AlertTriangle, ListTree } from "lucide-react";
import { useDepartments, useOnHoldReasons, useTasks, useWorkflowStatuses, useWorkflows } from "../../features/tasks/hooks";
import { NewTaskForm } from "../../features/tasks/NewTaskForm";
import { FilterMenu, FilterField } from "../../components/ui/FilterMenu";
import { DateRangeFilter } from "../../components/ui/DateRangeFilter";
import { showOneTaskNoticeIfApplicable } from "../../lib/toast/one-task-notice";
import { EMPTY_DATE_FILTER, dateFilterQuery, isDateFilterActive } from "../../lib/utils/dateFilter";
import { NeuSelect } from "../../components/NeuSelect";
import { usePermission } from "../../lib/permissions/usePermission";
import { useRoleScope } from "../../lib/permissions/useRoleScope";
import { apiClient } from "../../lib/api-client/client";
import { toast } from "../../lib/toast/toast-store";
import { fmtDate } from "../../lib/utils/dates";
import { ContentLoader } from '../../components/ui/ContentLoader';
import { useEndDatePrompt } from '../../components/NewEndDateDialog';
import { Portal } from '../../components/ui/Portal';
import { HoldNote } from "../../components/ui/HoldNote";
import { isDoing } from '../../lib/utils/isDoing';

type BoardTask = {
  id: string;
  title: string;
  status_id: string;
  workflow_id: string;
  due_date: string | null;
  assignee_id: string | null;
  assignee?: { id: string; full_name: string } | null;
  priority?: { label: string; color: string | null } | null;
  status?: { category: string; requires_hold_reason?: boolean };
  on_hold_reason?: { label: string } | null;
  on_hold_waiting_on?: string | null;
  /** For a subtask: the main task it belongs to (shown on its card). */
  parent_task?: { id: string; title: string; is_group?: boolean } | null;
};


const TONES = ["blue", "violet", "teal", "amber", "coral", "green"] as const;
/** A column gets its own accent, in order, so the board reads as distinct lanes. */
const toneOf = (i: number) => TONES[i % TONES.length];

function TaskCard({ task, canDrag, isMine, canOpen }: { task: BoardTask; canDrag: boolean; isMine: boolean; canOpen: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, disabled: !canDrag });
  const overdue = task.status?.category !== "done" && task.status?.category !== "cancelled" && task.due_date && isTaskOverdue(task);
  const prio = task.priority?.label ?? "";
  const prioTone = /urgent|critical/i.test(prio) ? "coral" : /high/i.test(prio) ? "amber" : /low/i.test(prio) ? "teal" : "blue";
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      data-flip-id={task.id}
      className={`kb-card transition-shadow hover:shadow-[var(--shadow-2)] ${canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-default"} ${isDragging ? "opacity-40" : ""}`}
      style={{ touchAction: canDrag ? "none" : undefined, ...(isMine ? { borderColor: "color-mix(in srgb, var(--brand) 45%, var(--surface))" } : {}) }}
    >
      {/* a priority strip on top of the card */}
      <div className="mb-2.5 flex items-center gap-1.5">
        <span className="h-1.5 w-10 rounded-full" style={{ background: `var(--${prioTone})` }} />
        {prio && <span className={`chip chip-${prioTone} !text-[10px] !py-0`}>{prio}</span>}
      </div>
      {task.parent_task && !task.parent_task.is_group && (
        <p className="mb-1 flex items-center gap-1 text-[11px] font-bold" style={{ color: "var(--ink-3)" }} title={`A subtask of ${task.parent_task.title}`}>
          <ListTree className="w-3 h-3 shrink-0" /> <span className="break-words">Part of {task.parent_task.title}</span>
        </p>
      )}
      {canOpen ? (
        <Link to={taskPath(task)} state={taskState(task)} onMouseEnter={() => prefetchTask(task.id)} onPointerDown={(e) => e.stopPropagation()} className="block text-sm font-bold leading-snug break-words hover:underline" style={{ color: "var(--ink)" }}>
          {task.title}
        </Link>
      ) : (
        <span className="block text-sm font-bold leading-snug break-words" style={{ color: "var(--ink-2)" }} title="Only the owner, people sharing it and managers can open this task">{task.title}</span>
      )}
      {task.status?.requires_hold_reason && (
        <HoldNote text={task.on_hold_reason?.label ?? "On hold"} title={[task.on_hold_reason?.label, task.on_hold_waiting_on].filter(Boolean).join(" · ") || "On hold"} />
      )}
      <div className="mt-3 flex items-center justify-between text-[11px]" style={{ color: "var(--ink-3)" }}>
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold ${overdue ? "chip-coral" : ""}`} style={overdue ? undefined : { background: "var(--surface-2)" }}>
          {overdue ? <AlertTriangle className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
          {endOf(task) ? fmtDate(endOf(task)!) : "No end date"}
        </span>
        {(task as any).work_mode === 'group' ? <span className="team-faces">{(((task as any).collaborators ?? []) as { user_id: string; full_name: string; status: string }[]).filter((c) => c.status === 'accepted').slice(0, 3).map((c) => <Avatar key={c.user_id} name={c.full_name} userId={c.user_id} size={28} />)}</span> : task.assignee ? <Avatar name={task.assignee.full_name} userId={task.assignee.id} size={28} /> : <span title="Unassigned" className="flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-extrabold" style={{ background: "var(--surface-2)", color: "var(--ink-3)" }}>-</span>}
      </div>
    </div>
  );
}

function Column({
  status,
  tasks,
  canDragTask,
  canOpenTask,
  myId,
  index = 0,
}: {
  status: { id: string; label: string; color: string | null };
  tasks: BoardTask[];
  canDragTask: (t: BoardTask) => boolean;
  canOpenTask: (t: BoardTask) => boolean;
  myId?: string;
  index?: number;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status.id });
  const tone = toneOf(index);
  return (
    <div className="kb-col flex w-[18.5rem] shrink-0 flex-col">
      <div className="flex items-center justify-between px-1.5 pb-2.5 pt-1">
        <div className="flex items-center gap-2">
          <span className={`tile tile-${tone} !w-7 !h-7 !rounded-lg text-xs font-extrabold`}>{tasks.length}</span>
          <h3 className="text-sm font-extrabold" style={{ color: "var(--ink)" }}>{status.label}</h3>
        </div>
      </div>
      <div className="h-1 rounded-full mb-2.5 mx-1.5" style={{ background: `var(--${tone})`, opacity: 0.55 }} />
      <div ref={setNodeRef} className="flex min-h-[8rem] flex-1 flex-col gap-2.5 rounded-2xl p-1 transition-colors" style={isOver ? { background: "var(--brand-soft)" } : undefined}>
        {tasks.map((t) => (
          <TaskCard key={t.id} task={t} canDrag={canDragTask(t)} canOpen={canOpenTask(t)} isMine={isDoing(t, myId)} />
        ))}
        {tasks.length === 0 && <p className="px-1 py-8 text-center text-xs rounded-xl" style={{ color: "var(--ink-3)", border: "1.5px dashed var(--line-strong)" }}>Drop tasks here</p>}
      </div>
    </div>
  );
}

const LANE_ORDER = ['todo', 'in_progress', 'on_hold', 'in_review', 'done'];
const STAGE_WORD = (status: any) => stageOf(status);

/** A column of the board on a computer: the design's lane, three cards at a time. */
function Lane({ status, tasks, canDragTask, canOpenTask, onMove, resetKey }: { status: any; tasks: BoardTask[]; canDragTask: (t: BoardTask) => boolean; canOpenTask: (t: BoardTask) => boolean; onMove: (t: BoardTask) => void; resetKey: string }) {
  const { setNodeRef, isOver } = useDroppable({ id: status.id });
  const { shown, box, bar } = useFlow(tasks, 3, resetKey);
  const stage = STAGE_WORD(status);
  const Icon = STAGE_ICON[stage];
  return (
    <div ref={setNodeRef} className={`lane s-${stage} ${isOver ? 'over' : ''}`}>
      <h2><span className="row"><Icon className="i" />{status.label}</span><span className="badge">{tasks.length}</span></h2>
      <div ref={box} className="lanecards">{shown.map((t) => <LaneCard key={t.id} task={t} canDrag={canDragTask(t)} canOpen={canOpenTask(t)} onMove={onMove} />)}</div>
      {bar}
      {tasks.length === 0 && <p className="muted small" style={{ padding: 6 }}>Nothing here</p>}
    </div>
  );
}

/** `overlay` is the copy that follows the pointer while dragging. */
function LaneCard({ task, canDrag, canOpen, onMove, overlay }: { task: BoardTask; canDrag: boolean; canOpen: boolean; onMove: (t: BoardTask) => void; overlay?: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: overlay ? `overlay-${task.id}` : task.id, disabled: overlay || !canDrag });
  const { currentUser, isManagerOrAdmin } = useRoleScope();
  const mine = isDoing(task, currentUser?.id);
  return (
    <WorkCard t={task} board canOpen={canOpen} root={{ ...attributes, ...listeners, ref: setNodeRef, style: { opacity: isDragging ? 0.4 : undefined, touchAction: canDrag ? 'none' : undefined } } as any}>
      {canDrag && <>
        <Steps t={task} mine={mine} manager={isManagerOrAdmin} only={1} />
        <button type="button" className="btn small" onPointerDown={(e) => e.stopPropagation()} onClick={() => onMove(task)}><ChevronRight className="i" />Move to…</button>
      </>}
    </WorkCard>
  );
}

/**
 * Kanban board: one column per workflow status, drag a card to change its status. Moves go
 * through the same transition endpoint as the task page, so every workflow rule (allowed
 * transitions, review gate, mandatory schedule/estimate, hold reasons, approvals) applies —
 * a rejected move simply snaps the card back and explains why.
 */
/** The board. Inside All Tasks it is shown as `embedded`: the page header, New Task button and form belong to All Tasks then. */
export function KanbanBoardPage({ embedded = false, filterSlot, monthSlot, sharedMonth }: { embedded?: boolean; /** on a computer the filters sit beside the view tabs */ filterSlot?: HTMLElement | null; /** and the month slider sits in the page banner */ monthSlot?: HTMLElement | null; /** All Tasks' own month, so List and Board never disagree */ sharedMonth?: ReturnType<typeof useMonthView> } = {}) {
  const qc = useQueryClient();
  const { data: departments } = useDepartments();
  const { currentUser, isManagerOrAdmin, isViewer, canViewAllTasks, hasOrgWideAccess, canSwitchDepartment, effectiveDeptId } = useRoleScope();
  const canCreate = usePermission("task.create");
  const [selectedDept, setSelectedDept] = usePersistedState('kanban.selectedDept', "");
  const [onlyMine, setOnlyMine] = usePersistedState('kanban.onlyMine', false);
  const [dateFilter, setDateFilter] = usePersistedState('kanban.dateFilter', EMPTY_DATE_FILTER());
  const [search, setSearch] = usePersistedState('kanban.search', "");
  const [showNewTask, setShowNewTask] = useState(false);
  const [activeTask, setActiveTask] = useState<BoardTask | null>(null);
  const [pendingHold, setPendingHold] = useState<{ taskId: string; statusId: string } | null>(null);
  const [holdReasonId, setHoldReasonId] = useState("");
  const [holdNote, setHoldNote] = useState("");
  const [moving, setMoving] = useState(false);
  const [moveFor, setMoveFor] = useState<BoardTask | null>(null);
  const isMobile = useIsMobile();

  // the board needs a concrete workflow: multi-department people start on their primary department
  const departmentId = effectiveDeptId(selectedDept || undefined) ?? (hasOrgWideAccess ? undefined : currentUser?.primary_department_id);
  const lockedDeptName = !canSwitchDepartment ? departments?.find((d) => d.id === departmentId)?.name : undefined;

  const { data: workflows } = useWorkflows();
  const workflow = workflows?.find((w) => w.is_default) ?? workflows?.[0];
  const { data: statuses } = useWorkflowStatuses(workflow?.id);
  const { data: holdReasons } = useOnHoldReasons();

  // the same month as the list, with every task of it; a search or a date filter looks across all months
  const ownMonth = useMonthView('tasks.month');
  const monthView = sharedMonth ?? ownMonth;
  const allMonths = !!search.trim() || isDateFilterActive(dateFilter);
  const { data, isLoading, isError } = useTasks({
    month: allMonths ? undefined : monthView.month,
    department_id: departmentId,
    assignee_id: onlyMine ? currentUser?.id : undefined,
    // My tasks also brings the person's subtasks, each shown with the main task it belongs to; without it the board shows tasks only
    include_subtasks: onlyMine ? "true" : undefined,
    q: search.trim() || undefined,
    ...dateFilterQuery(dateFilter),
    limit: "2000",
  });
  const tasks = ((data?.items ?? []) as unknown as BoardTask[]).filter((t) => !workflow || t.workflow_id === workflow.id);

  const sortedStatuses = useMemo(() => {
    const own = [...(statuses ?? [])].sort((a: any, b: any) => a.display_order - b.display_order) as any[];
    if (isMobile) return own;
    // the desktop board goes by stage (On hold third) and writes the usual names in plain words; a name the admin chose stays
    const at = (st: any) => (LANE_ORDER.indexOf(stageOf(st)) + 1 || LANE_ORDER.length + 1);
    const bare = (label: string) => label.toLowerCase().replace(/[^a-z]/g, '');
    return own.map((st) => (bare(st.label) === bare(stageLabel[stageOf(st)]) ? { ...st, label: stageLabel[stageOf(st)] } : st)).sort((a, b) => at(a) - at(b));
  }, [statuses, isMobile]);

  const sensors = useSensors(
    // A small drag distance keeps plain clicks (open task) distinct from drags.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
  );

  // A Completed task stays Completed: only a manager or higher can move it again.
  // a card opens only for people who may see the task: managers and above, its owner, and the people sharing it
  const canOpenTask = (t: BoardTask) => canViewAllTasks || t.assignee_id === currentUser?.id || ((t as any).collaborators ?? []).some((c: any) => (c.id ?? c.user_id) === currentUser?.id);
  // everyone on a group project moves it, like its owner
  const canDragTask = (t: BoardTask) => !isViewer && (isManagerOrAdmin || (isDoing(t, currentUser?.id) && (t as any).status?.category !== 'done'));

  const { ask: askEndDate, dialog: endDateDialog } = useEndDatePrompt();

  async function moveTask(taskId: string, statusId: string, onHoldReasonId?: string, onHoldNote?: string, endDate?: { new_due_date: string; date_reason: string; is_rework?: boolean }) {
    setMoving(true);
    // Show the card in its new column immediately; the server answer then confirms it, or the card snaps back.
    await qc.cancelQueries({ queryKey: ["tasks"] });
    const snapshots = qc.getQueriesData<any>({ queryKey: ["tasks"] });
    const target = sortedStatuses.find((st) => st.id === statusId);
    qc.setQueriesData<any>({ queryKey: ["tasks"] }, (old: any) => {
      if (!old?.items) return old;
      return { ...old, items: old.items.map((t: any) => (t.id === taskId ? { ...t, status_id: statusId, status: target ? { ...t.status, id: target.id, label: target.label, color: target.color, category: target.category, key: target.key } : t.status } : t)) };
    });
    try {
      const result = await apiClient.tasks.transition(taskId, statusId, onHoldReasonId, onHoldNote, undefined, endDate);
      if ("pending_approval" in result && result.pending_approval) {
        toast.info("That move needs approval — a request was created instead of changing the status.");
      } else {
        toast.success("Status updated");
      }
    } catch (err) {
      for (const [k, v] of snapshots) qc.setQueryData(k, v);
      if (!showOneTaskNoticeIfApplicable(err, () => apiClient.tasks.transition(taskId, statusId, onHoldReasonId, onHoldNote).finally(() => qc.invalidateQueries({ queryKey: ["tasks"] })))) toast.error(err instanceof Error ? err.message : "Could not move the task");
    } finally {
      setMoving(false);
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["dashboards"] });
    }
  }

  // phones show one column at a time: the tabs above jump to a column, and swiping moves the marked tab along
  const lanes = useRef<HTMLDivElement>(null);
  const [lane, setLane] = useState(0);
  const showLane = (i: number) => (lanes.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
  const onLaneScroll = () => {
    const el = lanes.current;
    const first = el?.children[0] as HTMLElement | undefined;
    if (el && first) setLane(Math.round(el.scrollLeft / (first.offsetWidth + 12)));
  };

  function onDragStart(e: DragStartEvent) {
    setActiveTask(tasks.find((t) => t.id === e.active.id) ?? null);
  }

  function onDragEnd(e: DragEndEvent) {
    setActiveTask(null);
    const task = tasks.find((t) => t.id === e.active.id);
    const toStatusId = e.over?.id as string | undefined;
    if (!task || !toStatusId || task.status_id === toStatusId) return;
    moveOrAsk(task, toStatusId);
  }

  function moveOrAsk(task: BoardTask, toStatusId: string) {
    const target = sortedStatuses.find((s) => s.id === toStatusId);
    if (target?.requires_hold_reason) {
      setPendingHold({ taskId: task.id, statusId: toStatusId });
      return;
    }
    // A Completed card moved out needs a new end date and the reason (only a manager can do it at all).
    if ((task as any).status?.category === 'done' && target?.category !== 'done') {
      void (async () => {
        const answer = await askEndDate({
          title: 'Reopen this task',
          message: 'The task was finished. Give it a new end date and say why it is being reopened.',
          confirmLabel: 'Reopen the task',
          askRework: true,
        });
        if (answer) void moveTask(task.id, toStatusId, undefined, undefined, answer);
      })();
      return;
    }
    void moveTask(task.id, toStatusId);
  }

  const filterMenu = (
    <FilterMenu activeCount={(selectedDept ? 1 : 0) + (onlyMine ? 1 : 0) + (isDateFilterActive(dateFilter) ? 1 : 0) + (search ? 1 : 0)} onReset={() => { setSelectedDept(""); setOnlyMine(false); setDateFilter(EMPTY_DATE_FILTER()); setSearch(""); }} align="right">
          {canSwitchDepartment && (<FilterField label="Department">
        {canSwitchDepartment ? (
          <NeuSelect
            value={selectedDept}
            onChange={setSelectedDept}
            options={[{ value: "", label: "All departments" }, ...(departments ?? []).map((d) => ({ value: d.id, label: d.name }))]}
            placeholder="All departments"
            style={{ width: "100%" }}
          />
        ) : (
          lockedDeptName && (
            <div className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-semibold" style={{ background: "var(--neu-card)", color: "var(--text-muted)" }}>
              <Building2 className="w-4 h-4" style={{ color: "var(--brand)" }} />
              {lockedDeptName}
              <Lock className="w-3 h-3 opacity-40" />
            </div>
          )
        )}
          </FilterField>)}
          <FilterField label="Date">
            <DateRangeFilter value={dateFilter} onChange={setDateFilter} fields={["due", "start", "created", "completed"]} />
          </FilterField>
        </FilterMenu>
  );

  return (
    <div className="space-y-4 animate-fade-in">
      {endDateDialog}
      {!embedded && <PageHeader
        title="Kanban Board"
        icon={<Kanban className="w-5 h-5" />}
        subtitle={<>{isViewer ? "Where every task stands" : "Drag a card to change its status"}{workflow ? ` · ${workflow.name}` : ""}</>}
        actions={
          <>
            {canCreate && (
              <button onClick={() => setShowNewTask((v) => !v)} className="btn-primary">
                <Plus className="w-4 h-4" /> New Task
              </button>
            )}
            <Link to="/tasks" className="btn-neu">
              <ListTodo className="w-4 h-4" style={{ color: "var(--brand)" }} /> List View
            </Link>
          </>
        }
      />}

      {isMobile || !filterSlot ? (
      <FilterBar>
        <SearchBox value={search} onChange={setSearch} placeholder="Search tasks…" />
        {allMonths ? <span className="chip chip-blue">All months</span> : <MonthStepper value={monthView.range} onChange={monthView.setRange} allowFuture />}
        <span className="flex-1" />
        {!isViewer && <button type="button" aria-pressed={onlyMine} onClick={() => setOnlyMine(!onlyMine)} className={`${onlyMine ? "btn-primary" : "btn-neu"} !py-2 !px-4 gap-2`}>
          <UserRound className="h-4 w-4" /> My tasks
        </button>}
        {filterMenu}
      </FilterBar>
      ) : createPortal(<>
        <label className="find"><Search className="i w-4 h-4" /><input type="search" placeholder="Search tasks" aria-label="Search tasks" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        {!isViewer && <button type="button" className={`btn ${onlyMine ? 'primary' : ''}`} aria-pressed={onlyMine} onClick={() => setOnlyMine(!onlyMine)}>My tasks</button>}
        {filterMenu}
      </>, filterSlot)}
      {filterSlot && monthSlot && createPortal(allMonths ? <span className="allmonths">All months</span> : <MonthStepper value={monthView.range} onChange={monthView.setRange} allowFuture />, monthSlot)}

      {!embedded && showNewTask && (
        <Popup title="New task" xl sticky onClose={() => setShowNewTask(false)}>
          <NewTaskForm onDone={() => setShowNewTask(false)} />
        </Popup>
      )}

      {isError && (
        <p className="text-sm text-center py-6" style={{ color: "var(--t-coral)" }}>Failed to load tasks. Check your connection and refresh.</p>
      )}

      {isLoading || !statuses ? (
        <ContentLoader />
      ) : (
        <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveTask(null)}>
          {isMobile ? <>
          <div className="m-chips m-lanes md:hidden">
            {sortedStatuses.map((s, i) => (
              <button key={s.id} type="button" className="m-chip" aria-pressed={lane === i} onClick={() => showLane(i)}>
                {s.label} <b>{tasks.filter((t) => t.status_id === s.id).length}</b>
              </button>
            ))}
          </div>
          <div ref={lanes} onScroll={onLaneScroll} className={`flex gap-3 overflow-x-auto pb-3 ${moving ? "opacity-70" : ""}`}>
            {sortedStatuses.map((s, i) => (
              <Column
                key={s.id}
                index={i}
                status={s}
                tasks={tasks.filter((t) => t.status_id === s.id)}
                canDragTask={canDragTask}
                canOpenTask={canOpenTask}
                myId={currentUser?.id}
              />
            ))}
          </div>
          </> : (
            <div className={`board ${moving ? 'opacity-70' : ''}`}>
              {sortedStatuses.filter((s) => STAGE_WORD(s) !== 'cancelled' || tasks.some((t) => t.status_id === s.id)).map((s) => <Lane key={s.id} status={s} tasks={tasks.filter((t) => t.status_id === s.id)} canDragTask={canDragTask} canOpenTask={canOpenTask} onMove={setMoveFor} resetKey={[search, onlyMine, selectedDept, monthView.month].join()} />)}
            </div>
          )}
          <DragOverlay dropAnimation={null}>
            {activeTask ? (
              <div className={`lane s-${STAGE_WORD(activeTask.status)} lifted rotate-[1.5deg] scale-[1.04] cursor-grabbing`} style={{ padding: 0, background: 'none', border: 0, boxShadow: 'none' }}>
                {isMobile
                  ? <p className="card text-sm font-semibold">{activeTask.title}</p>
                  : <LaneCard overlay task={activeTask} canDrag canOpen={false} onMove={setMoveFor} />}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      {moveFor && (
        <Popup title="Move to" subtitle={moveFor.title} onClose={() => setMoveFor(null)}>
          <div className="movelist">
            {sortedStatuses.filter((s) => s.id !== moveFor.status_id).map((s) => {
              const stage = stageOf(s);
              const Icon = STAGE_ICON[stage];
              return (
                <button type="button" key={s.id} className={`moveopt s-${stage}`} onClick={() => { const t = moveFor; setMoveFor(null); moveOrAsk(t, s.id); }}>
                  <span className="sbadge"><Icon className="i" /></span><span><b>{s.label}</b></span>
                </button>
              );
            })}
          </div>
        </Popup>
      )}

      {pendingHold && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm neu-card shadow-xl animate-pop-in space-y-3">
            <h3 className="text-sm font-semibold text-[color:var(--ink)]">
              Reason for {sortedStatuses.find((s) => s.id === pendingHold.statusId)?.label}
            </h3>
            <NeuSelect
              value={holdReasonId}
              onChange={setHoldReasonId}
              options={[{ value: "", label: "Select reason…" }, ...(holdReasons ?? []).filter((r) => r.is_active).map((r) => ({ value: r.id, label: r.label }))]}
              placeholder="Select reason…"
              compact
              style={{ width: "100%" }}
            />
            <input value={holdNote} onChange={(e) => setHoldNote(e.target.value)} placeholder="Waiting on… (optional)" className="neu-input text-xs w-full" />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingHold(null);
                  setHoldReasonId("");
                }}
                className="rounded-xl border border-[color:var(--line)] px-3 py-1.5 text-xs text-[color:var(--ink-2)] hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!holdReasonId}
                onClick={() => {
                  const p = pendingHold;
                  setPendingHold(null);
                  setHoldReasonId("");
                  setHoldNote("");
                  void moveTask(p.taskId, p.statusId, holdReasonId, holdNote);
                }}
                className="btn-primary !text-xs disabled:opacity-50"
              >
                Confirm
              </button>
            </div>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
