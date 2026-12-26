import { isWorkingNow } from '../../components/FinishTimeHost';
import { Flow } from '../../components/ui/useFlow';
import { useIsMobile } from '../../lib/useIsMobile';
import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { earliestPastDate, lastExtensionDay } from '../../features/tasks/backdate';
import { RemindFromMine } from '../../components/ui/RemindFromMine';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HoldDialog } from '../../components/HoldDialog';
import { isExplainedInDialog } from '../../lib/toast/one-task-notice';
import { isOverdueDate, isTaskOverdue } from '../../lib/utils/overdue';
import { countPlannedDays, countWorkingDays, getOrgHolidays } from '@taskapp/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';
import { Avatar } from '../../components/ui/Avatar';
import { SubtaskMiniList } from '../../features/tasks/SubtaskMiniList';
import { SubtaskForm } from '../../features/tasks/SubtaskForm';
import { SubtaskChange } from '../../features/tasks/SubtaskChange';
import { AskMoreTime } from '../../features/tasks/AskMoreTime';
import { actionPhrase, actionTitle } from '../../features/tasks/actionRequest';
import { OutcomeAdjuster } from '../../features/tasks/OutcomeAdjuster';
import { CompleteTaskDialog } from '../../features/tasks/CompleteTaskDialog';
import { CollaboratorsWidget } from '../../features/tasks/CollaboratorsWidget';
import { useCollaboration } from '../../features/tasks/collaboration';
import { useConvertTasksToCalls } from '../../features/calls/hooks';
import { FinishDateAsk, finishedLate } from '../../features/tasks/FinishDateAsk';
import { requestReasonText } from '../../features/tasks/actionRequest';
import { appConfirm } from '../../components/ConfirmHost';
import { toast } from '../../lib/toast/toast-store';
import { MarksDecisionBar } from '../../features/tasks/MarksDecisionBar';
import { askRemoveTask } from '../../lib/askKeepMarks';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { TaskPageTools } from '../../features/tasks/TaskPageTools';
import { TaskRoute } from '../../features/tasks/TaskRoute';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { useTask, useTaskActivity, useTaskComments, useAddComment, useDeleteComment, useTransitionTask, useWorkflowStatuses, useWorkflowTransitions, useOnHoldReasons, useTasks, useAssignTask, useMarkOverdue, useUsers, useReviewAction, useClockOut, useClockIn, useArchiveTask, usePermanentDeleteTask, useCreateTaskActionRequest, useTaskActionRequest, useDecideTaskActionRequest, useUpdateComment, useUpdateTask, usePriorities } from '../../features/tasks/hooks';
import { AttachmentsWidget } from '../../features/tasks/AttachmentsWidget';
import { describeActivity } from '../../features/tasks/activityText';
import { sanitizeHtml } from '../../lib/utils/sanitize';
import { Badge } from '../../components/Badge';
import { NeuSelect } from '../../components/NeuSelect';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { Eye, ListTree, Phone, ShieldAlert, ClipboardCheck, Plus, Moon, Users, Clock, CheckCircle, CheckCircle2, RotateCcw, Play, Archive, Trash2, Pencil, AlertTriangle, X, Paperclip, FileText, Activity, ChevronRight, Calendar, MessageSquare, Send, Pause, History, Hourglass, MessageSquarePlus, MoreVertical } from 'lucide-react';
import { ApprovalBanner } from '../../features/tasks/ApprovalBanner';
import { Popup, AttentionChip } from '../../components/ui/Popup';
import { UpdatedEnd } from '../../features/tasks/UpdatedEnd';
import { TaskChangeRequests } from '../../features/tasks/ChangeRequests';
import { RichTextEditor } from '../../components/RichTextEditor';
import { AdminMoveTask } from '../../features/tasks/AdminMoveTask';
import { RemindReviewer } from '../../features/tasks/RemindReviewer';
import { TaskRequestsPanel, useTaskRequests } from '../../features/tasks/TaskRequestsPanel';
import { ReviewFeedbackCard } from '../../features/tasks/ReviewFeedbackCard';
import { CustomFieldsWidget } from '../../features/tasks/CustomFieldsWidget';
import { EstimateWidget } from '../../features/tasks/EstimateWidget';
import { SlaChip } from '../../components/SlaChip';
import { RequestTimeModal, TimeLogWidget } from '../../features/tasks/TimeLogWidget';
import { useDepartmentPermission, usePermission } from '../../lib/permissions/usePermission';
import { useSessionStore } from '../../lib/auth/session-store';
import { fmtDate, fmtDateTime, todayLocalISO, toDateInputValue } from '../../lib/utils/dates';
import { useEndDatePrompt } from '../../components/NewEndDateDialog';
import { OvertimeCard } from '../../features/tasks/OvertimeCard';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { Portal } from '../../components/ui/Portal';
import { collapse } from '../../lib/motion/pulse';
import { CountUp } from '../../components/ui/CountUp';
import { FirstName } from '../../components/ui/FirstName';
import { useShortName } from '../../lib/names';

/** Where the task is on its way from To Do to Completed. */
function StageTrack({ status, isSubtask, added }: { status?: any; isSubtask: boolean; added?: string }) {
  if (!status) return null;
  const stages = [
    { key: 'todo', label: 'To do', icon: CheckCircle2 },
    { key: 'in_progress', label: 'In progress', icon: Play },
    ...(isSubtask ? [] : [{ key: 'review', label: 'In review', icon: Clock }]),
    { key: 'done', label: 'Completed', icon: CheckCircle },
  ];
  const now = status.category === 'done' ? 'done' : status.is_review_status ? 'review' : status.category === 'in_progress' ? 'in_progress' : status.category === 'todo' ? 'todo' : null;
  const at = stages.findIndex((s) => s.key === now);
  // cancelled, blocked and the like are not a step on the way
  if (at < 0) return <p className="mt-4"><span className="chip chip-coral">{status.label}</span></p>;
  return (
    <ol className="t-track">
      {stages.map((s, i) => (
        <li key={s.key} className={i < at ? 'past' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span><s.icon className="h-4 w-4" /></span>
          <div><b>{i === at ? status.label : s.label}</b><small>{i === at ? 'Now' : i === 0 && added ? `Added ${fmtDate(added)}` : i < at ? 'Passed' : 'Not yet'}</small></div>
        </li>
      ))}
    </ol>
  );
}

/** What can be done next: part of the page on a computer, a bar fixed at the bottom of the screen on a phone. */
function NextSteps({ phone, children }: { phone: boolean; children: React.ReactNode }) {
  const [all, setAll] = useState(false);
  if (!phone) return (
    <div className="mt-5 pt-4" style={{ borderTop: '1px solid var(--line)' }}>
            {children}
    </div>
  );
  return (
    <Portal>
      <div className={`m-actionbar ${all ? 'all' : ''}`} role="group" aria-label="Next step">
        {children}
        <button type="button" className="m-actionbar-more" onClick={() => setAll((v) => !v)} aria-expanded={all} aria-label="All next steps"><MoreVertical className="h-5 w-5" /></button>
      </div>
    </Portal>
  );
}

export function TaskDetailPage() {
  return <TaskRoute>{(id) => <TaskDetailView key={id} id={id} />}</TaskRoute>;
}

function TaskDetailView({ id }: { id: string }) {
  const isMobile = useIsMobile();
  // on a phone the page is three tabs; a link to the subtasks opens that one
  const [tab, setTab] = useState<'details' | 'updates' | 'subtasks'>(() => (window.location.hash === '#subtasks' ? 'subtasks' : 'details'));
  const [timeRequestOpen, setTimeRequestOpen] = useState(false);
  const [completeDialog, setCompleteDialog] = useState<{ toStatusId: string; late: boolean; noTime: boolean; offDay: boolean } | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // Permission checks — cosmetic gates only; the API enforces the same rules server-side.
  // These must be computed BEFORE useUsers so we can pass fetchAll correctly.
  const currentUser = useSessionStore((s) => s.currentUser);
  // "Manager or above" is exactly "holds task.delete" (Admin, Head, Manager) — the same line the API
  // draws. Management is org-wide read-only, so it deliberately does not count.
  const isAdminUser = usePermission('role.manage');
  const convertToCall = useConvertTasksToCalls();
  // Management is org-wide and read-only: it may open any task, but edit controls stay off.
  // (a Viewer is shown no control at all that adds, changes or deletes)
  const viewOnly = useViewOnly();
  const isReadOnlyViewer = viewOnly || Boolean(currentUser?.roles?.some((r: any) => (typeof r === 'string' ? r : r?.name) === 'Management'));
  const [activityOpen, setActivityOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  // the one pop-up behind the Request button (and the small Reviews button): which part of it is showing
  const [panel, setPanel] = useState<null | 'menu' | 'estimate' | 'time' | 'overtime' | 'reviews' | 'people' | 'adjust' | 'files' | 'requests' | 'moretime'>(null);

  const { data: task, isLoading, error: taskError } = useTask(id);
  // manager rights are per department: someone who manages one department may be only an employee in another
  const canDeleteTask = useDepartmentPermission('task.delete', task?.department_id);
  const isManagerOrAdmin = canDeleteTask;
  const { data: activity } = useTaskActivity(id);
  const { data: comments } = useTaskComments(id);
  const { data: statuses } = useWorkflowStatuses(task?.workflow_id);
  const location = useLocation();
  const moveRef = useRef<((toStatusId: string) => void) | null>(null);
  const { data: transitions } = useWorkflowTransitions(task?.workflow_id);
  const { data: onHoldReasons } = useOnHoldReasons();
  const { data: subtasks } = useTasks(id ? { parent_task_id: id } : undefined);
  const taskRequests = useTaskRequests([id!, ...((subtasks?.items ?? []).map((x: any) => x.id as string))]);
  const { data: parentTask } = useTask(task?.parent_task_id ?? undefined);
  // A subtask only says "I am working on this part": no estimate, dependencies, subtasks, sharing, custom fields or review flow of its own.
  const isSubtask = !!(task as any)?.parent_task_id && !!parentTask && !(parentTask as any).is_group;
  const transitionTask = useTransitionTask(id!);
  const assignTask = useAssignTask(id!);
  const { ask: askEndDate, dialog: endDateDialog } = useEndDatePrompt();
  const markOverdue = useMarkOverdue(id!);
  const reviewAction = useReviewAction(id!);
  const clockOut = useClockOut(id!);
  const clockIn = useClockIn(id!);
  const archiveTask = useArchiveTask();
  const permanentDelete = usePermanentDeleteTask();
  const createActionRequest = useCreateTaskActionRequest();
  const { data: pendingActionRequest } = useTaskActionRequest(id);
  const decideActionRequest = useDecideTaskActionRequest();
  // fetchAll=true for managers/admins so they can see ALL team members across departments.
  const { data: members } = useUsers(task?.department_id, isManagerOrAdmin);
  const addComment = useAddComment(id!);
  const deleteComment = useDeleteComment(id!);
  const updateComment = useUpdateComment(id!);
  const updateTask = useUpdateTask(id!);
  const { data: priorities } = usePriorities(task?.department_id);
  const [timelineEditing, setTimelineEditing] = useState(false);
  const [editStartDate, setEditStartDate] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [timelineSaving, setTimelineSaving] = useState(false);
  const [editReason, setEditReason] = useState('');
  const [detailsEditing, setDetailsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editPriorityId, setEditPriorityId] = useState('');

  // Keep the schedule editor in sync with the server copy — but never clobber what someone is
  // in the middle of typing when the 15s background refresh lands.
  useEffect(() => {
    if (task && !timelineEditing) {
      setEditStartDate(toDateInputValue(task.start_date));
      setEditDueDate(toDateInputValue((task as any).effective_due_date ?? task.due_date));
    }
  }, [task?.start_date, task?.due_date, (task as any)?.effective_due_date, timelineEditing]);

  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState('');

  // on a group project everyone on it is doing the task, the same as its owner
  const shortName = useShortName();
  const isProject = (task as any)?.work_mode === 'group';
  const team = (((task as any)?.team_members ?? []) as { user_id: string; full_name: string; clock_running: boolean; logged_minutes?: number }[]);
  const isAssignee = task?.assignee_id === currentUser?.id || (task as any)?.assignee?.id === currentUser?.id || !!(task as any)?.am_member;
  const { data: collabList, isLoading: collabLoading } = useCollaboration(id);
  const isAcceptedCollaborator = collabList?.my_part?.status === 'accepted';
  // Someone invited to share the task (or who accepted and is waiting for their turn) must be able to open it to answer the invitation and to see their part.
  const hasCollabPart = !!collabList?.my_part && collabList.my_part.status !== 'declined';
  const isCreator = Boolean(
    (task as any)?.created_by_id === currentUser?.id ||
    (task as any)?.createdById === currentUser?.id ||
    (task as any)?.created_by?.id === currentUser?.id ||
    (task as any)?.createdBy?.id === currentUser?.id
  );
  const isUnassignedSelfCreator = !task?.assignee_id && isCreator;
  const canReviewTask = Boolean((task as any)?.can_review);
  const canAccessTask = isManagerOrAdmin || isReadOnlyViewer || isAssignee || isUnassignedSelfCreator || canReviewTask || hasCollabPart;
  const canEditTaskSettings = !viewOnly && (isManagerOrAdmin || isAssignee || isUnassignedSelfCreator);
  const canManageSubtasks = !viewOnly && (isManagerOrAdmin || isAssignee || isUnassignedSelfCreator);
  const datesLocked = !!(task as any)?.entered_for_past_dates && !isManagerOrAdmin;
  // Entered for dates that are already over: it can be marked Completed, but starting it or putting it on hold would make it overdue.
  const pastLocked = datesLocked && !!task?.due_date && String(task.due_date).slice(0, 10) < new Date().toLocaleDateString('en-CA');
  const canMarkOverdue = isManagerOrAdmin && !!(task as any)?.overdue_waived && (!isAssignee || isAdminUser);
  const canReassignTask = isManagerOrAdmin && !isProject; // employees can only take an unassigned task for themselves
  const [ownerOpen, setOwnerOpen] = useState(false);

  const [commentBody, setCommentBody] = useState('');
  const [commentKey, setCommentKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [holdDialogOpen, setHoldDialogOpen] = useState(false);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewFiles, setReviewFiles] = useState<Array<{ file_name: string; mime_type: string; size_bytes: number; content_base64: string }>>([]);
  const [attention, setAttention] = useState<null | 'turn' | 'cancelled' | 'marks' | 'request' | 'review' | 'schedule' | 'finish'>(null);
  const [decisionNote, setDecisionNote] = useState('');
  // a short message (an approval was asked for instead of changing the status) is a toast now, not a box in the page
  useEffect(() => { if (notice) { toast.info(notice); setNotice(null); } }, [notice]);
  const reviewFileInputRef = useRef<HTMLInputElement>(null);
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [requestActionType, setRequestActionType] = useState<'archive' | 'delete' | 'convert_to_call'>('archive');
  const [requestReason, setRequestReason] = useState('');
  const [requestKeepMarks, setRequestKeepMarks] = useState(true);
  const [requestSubmitting, setRequestSubmitting] = useState(false);

  function handleReviewFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    // Review files travel inside the JSON request (base64), so keep them small; bigger files belong
    // in the task's Attachments section.
    const MAX_REVIEW_FILE_BYTES = 5 * 1024 * 1024;
    files.forEach((file) => {
      if (file.size > MAX_REVIEW_FILE_BYTES) {
        toast.error(`“${file.name}” is over 5 MB — attach larger files to the task instead.`);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const base64Data = (reader.result as string).split(',')[1];
        if (base64Data) {
          setReviewFiles((prev) => [
            ...prev,
            {
              file_name: file.name,
              mime_type: file.type || 'application/octet-stream',
              size_bytes: file.size,
              content_base64: base64Data,
            },
          ]);
        }
      };
      reader.readAsDataURL(file);
    });

    e.target.value = '';
  }

  async function handleDirectArchive() {
    const choice = await askRemoveTask({ title: 'Archive this task?', message: 'You can restore it later from Admin.' });
    if (choice) {
      await archiveTask.mutateAsync({ taskId: id!, keepMarks: choice === 'keep' });
      navigate('/tasks');
    }
  }

  async function handleDirectDelete() {
    const choice = await askRemoveTask({ title: 'Delete this task?', message: 'It leaves every list. This cannot be undone.', deleting: true });
    if (choice) {
      await permanentDelete.mutateAsync({ taskId: id!, keepMarks: choice === 'keep' });
      navigate('/tasks');
    }
  }

  async function handleConvertToCall() {
    if (!id) return;
    if (!(await appConfirm({ title: 'Convert this task to a customer call?', message: 'It becomes a call owned by its assignee.', confirmLabel: 'Convert to call', variant: 'warning' }))) return;
    const res = await convertToCall.mutateAsync([id]);
    if (res.succeeded > 0) navigate(`/tasks?view=calls&call=${res.results[0].callId}`);
    else toast.error(res.results[0]?.error ?? 'Could not convert this task');
  }

  async function handleDecideRequest(decision: 'approved' | 'rejected') {
    if (!pendingActionRequest) return;
    await decideActionRequest.mutateAsync({
      requestId: pendingActionRequest.id,
      decision,
      actionType: (pendingActionRequest as any).action_type,
      asked: (pendingActionRequest as any).keep_marks === true,
    });
    if (decision === 'approved') {
      navigate('/tasks');
    }
  }

  async function handleSubmitActionRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!id) return;
    setRequestSubmitting(true);
    try {
      await createActionRequest.mutateAsync({
        taskId: id,
        actionType: requestActionType,
        reason: requestReason.trim() || undefined,
        keepMarks: requestActionType === 'convert_to_call' ? undefined : requestKeepMarks,
      });
      setRequestModalOpen(false);
      setRequestReason('');
    } finally {
      setRequestSubmitting(false);
    }
  }

  // A button on the task list asked for a move that needs this page (a finish date, a hold reason, a review): start it once it has loaded.
  const askedMove = (location.state as { moveTo?: string } | null)?.moveTo;
  useEffect(() => {
    if (!askedMove || !task || !statuses || !moveRef.current) return;
    navigate(location.pathname + location.search, { replace: true, state: { ...(location.state as object), moveTo: undefined } });
    moveRef.current(askedMove);
  }, [askedMove, task, statuses]);

  // The server said no (a task of another department, or one that does not exist or was removed): say so instead of spinning for ever
  const taskErrorStatus = (taskError as { status?: number } | null)?.status;
  if (!task && (taskErrorStatus === 403 || taskErrorStatus === 404)) {
    return (
      <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-8 text-center max-w-lg mx-auto mt-12 shadow-sm">
        <ShieldAlert className="w-12 h-12 text-amber-600 dark:text-amber-400 mx-auto mb-3" />
        <h2 className="text-base font-semibold text-[color:var(--ink)]">{taskErrorStatus === 404 ? 'This task was not found' : 'You cannot open this task'}</h2>
        <p className="mt-2 text-sm text-[color:var(--ink-2)]">
          {taskErrorStatus === 404 ? 'It may have been archived or deleted.' : 'It is not your task, and not a group project you are on.'}
        </p>
        <Link to="/tasks" className="mt-5 inline-flex items-center gap-1.5 btn-primary transition-colors">← Back to All Tasks</Link>
      </div>
    );
  }

  if (isLoading || !task) return <ContentLoader />;

  // the invitation is looked up before the page decides whether this person may open it, so an invited person never sees a flash of Access Restricted
  if (!canAccessTask && collabLoading) return <ContentLoader />;

  if (!canAccessTask) {
    return (
      <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-8 text-center max-w-lg mx-auto mt-12 shadow-sm">
        <ShieldAlert className="w-12 h-12 text-amber-600 dark:text-amber-400 mx-auto mb-3" />
        <h2 className="text-base font-semibold text-[color:var(--ink)]">Task Access Restricted</h2>
        <p className="mt-2 text-sm text-[color:var(--ink-2)]">
          This task is assigned to <strong>{(task as any)?.assignee?.full_name ?? 'another team member'}</strong>. Regular employees can only open, edit, and view settings for tasks assigned to themselves.
        </p>
        <Link
          to="/tasks"
          className="mt-5 inline-flex items-center gap-1.5 btn-primary transition-colors"
        >
          ← Back to All Tasks
        </Link>
      </div>
    );
  }

  // Derive timer values
  const timerStartedAt = (task as any).timerStartedAt ?? (task as any).timer_started_at ?? null;
  const totalLoggedMinutes = (task as any).totalLoggedMinutes ?? (task as any).total_logged_minutes ?? 0;
  const isRunning = Boolean(timerStartedAt);

  const currentStatus = statuses?.find((s: any) => s.id === (task.status_id ?? (task as any).statusId));
  const isReviewStatus = Boolean(
    currentStatus?.is_review_status ||
    (task as any).status?.isReviewStatus ||
    (task as any).status?.is_review_status ||
    currentStatus?.key === 'in_review' ||
    (task as any).status?.key === 'in_review' ||
    currentStatus?.label?.toLowerCase().includes('review') ||
    (task as any).status?.label?.toLowerCase().includes('review')
  );
  // Being worked on right now: in progress, not waiting for review and not paused (On Hold has no timer and earns nothing).
  const isInProgressStatus = Boolean(
    currentStatus?.category === 'in_progress' && !isReviewStatus && !currentStatus?.requires_hold_reason
  );

  const estimateVal = (task as any)?.estimate_value ?? (task as any)?.estimateValue ?? null;
  const isMissingSchedule = !task?.start_date || !task?.due_date || estimateVal === null;
  const todayStr = todayLocalISO();
  const originalStart = toDateInputValue(task.start_date);
  const originalDue = toDateInputValue((task as any).effective_due_date ?? task.due_date);
  // The start date can be put up to 2 working days back; one that is already older stays selectable.
  const startFloor = earliestPastDate();
  const startPickerMin = isAdminUser ? undefined : originalStart && originalStart < startFloor ? originalStart : startFloor;
  // The same rules for the end date as the server applies: nobody but an admin moves it back into the past, and the person doing the
  // task moves it later by themselves only once, on its end date or the two working days before it, by up to three working days.
  const nearEnd = !!originalDue && todayStr <= originalDue && countWorkingDays(todayStr, originalDue) <= 3;
  const extensionUsed = (((task as any).date_notes ?? []) as { kind: string }[]).some((n) => n.kind === 'self_extension');
  const mayMoveLater = isManagerOrAdmin || !originalDue || (!extensionUsed && nearEnd);
  const endPickerMax = isManagerOrAdmin || !originalDue ? undefined : mayMoveLater ? lastExtensionDay(originalDue) : originalDue;
  const earliestEnd = isAdminUser || !originalDue ? '' : originalDue < todayStr ? originalDue : todayStr;
  const endPickerMin = [editStartDate, earliestEnd].filter(Boolean).sort().pop() || undefined;

  async function handleSaveTimeline() {
    if (!editStartDate || !editDueDate) {
      toast.error('Both Start Date and Due Date are required.');
      return;
    }
    if (editDueDate < editStartDate) {
      toast.error('Due Date cannot be earlier than Start Date.');
      return;
    }
    // Send only what actually changed: editing just the end date of a task that started weeks
    // ago must not re-submit (and re-validate) the old start date.
    const changes: Record<string, string> = {};
    if (editStartDate !== originalStart) changes.start_date = editStartDate;
    if (editDueDate !== originalDue) changes.due_date = editDueDate;
    if (Object.keys(changes).length === 0) {
      setTimelineEditing(false);
      return;
    }
    // moving an end date that was already set needs a reason: it is shown on the task, next to the end date
    if (changes.due_date && originalDue && !isManagerOrAdmin && changes.due_date > originalDue && editReason.trim().length < 5) {
      toast.error('Say why you need more time, in a few words at least.');
      return;
    }
    if (changes.due_date && originalDue && editReason.trim().length < 3) {
      toast.error('Say why the end date is changing: it is shown on the task for everybody.');
      return;
    }
    if (changes.due_date && editReason.trim()) (changes as Record<string, string>).date_reason = editReason.trim();
    setTimelineSaving(true);
    try {
      await updateTask.mutateAsync(changes);
      setEditReason('');
      setTimelineEditing(false);
      toast.success('Task schedule updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update timeline');
    } finally {
      setTimelineSaving(false);
    }
  }

  const rawTransitions = (transitions ?? []).filter((t: any) => t.from_status_id === task.status_id);
  const doneStatus = statuses?.find((s: any) => s.category === 'done' || s.key === 'done');
  const isDoneCategory = currentStatus?.category === 'done' || currentStatus?.key === 'done';

  const hasDoneTransition = rawTransitions.some((t: any) => {
    const toS = statuses?.find((s: any) => s.id === t.to_status_id);
    return toS?.category === 'done' || toS?.key === 'done';
  });

  // Whoever works on a task may move it to Completed; "In Review" stays available as an optional hand-off.
  const mayCloseDirectly = true;
  // A finished task can be moved back to any stage by whoever may move it (it may have been completed by mistake).
  const reopenTransitions = isDoneCategory
    ? (statuses ?? []).filter((st: any) => st.id !== task.status_id).map((st: any) => ({ id: `reopen-${st.id}`, workflow_id: task.workflow_id, from_status_id: task.status_id, to_status_id: st.id, required_permission: null, requires_approval: false }))
    : [];
  const availableTransitions = isDoneCategory ? reopenTransitions : [...rawTransitions];
  if (mayCloseDirectly && !isDoneCategory && doneStatus && !hasDoneTransition) {
    availableTransitions.unshift({
      id: `virtual-done-${doneStatus.id}`,
      workflow_id: task.workflow_id,
      from_status_id: task.status_id,
      to_status_id: doneStatus.id,
      required_permission: null,
      requires_approval: false,
    });
  }

  // no dates or estimate yet: it cannot be started
  const blocked = (t: any) => {
    const to: any = statuses?.find((x: any) => x.id === t.to_status_id);
    return to?.category === 'in_progress' && !to?.is_review_status && isMissingSchedule && !isAdminUser;
  };

  // The status that means "being worked on" (not paused, not waiting for review), and the one that means "paused".
  const workStatus = statuses?.find((st: any) => st.key === 'in_progress') ?? statuses?.find((st: any) => st.category === 'in_progress' && !st.requires_hold_reason && !st.is_review_status);
  const holdStatus = statuses?.find((st: any) => st.requires_hold_reason);
  const isOnHold = !!currentStatus?.requires_hold_reason;
  const canHoldNow = !pastLocked && isInProgressStatus && !isOnHold && !isReviewStatus && !!holdStatus && (isAssignee || canEditTaskSettings);
  const canResumeNow = isOnHold && !!workStatus && (isAssignee || canEditTaskSettings);
  // To Do is only for work that has not started; and putting a task on hold has its own button (it needs a reason).
  const visibleTransitions = availableTransitions.filter((t: any) => {
    // a Completed task stays Completed for the person who did it: only a manager or higher reopens it
    if (currentStatus?.category === 'done' && !isManagerOrAdmin) return false;
    const to = statuses?.find((st: any) => st.id === t.to_status_id);
    if (to?.requires_hold_reason) return false;
    // "Resume work" already does this move; showing "In progress" beside it is the same button twice.
    if (canResumeNow && to?.id === workStatus?.id) return false;
    if (pastLocked && to?.category === 'in_progress' && !to?.is_review_status) return false;
    if (to?.category === 'todo' && currentStatus?.category !== 'todo' && !isManagerOrAdmin) return false;
    return true;
  });

  const statusLabel = (statusId: string) => statuses?.find((s: any) => s.id === statusId)?.label ?? statusId;
  const statusRequiresHoldReason = (statusId: string) => !!statuses?.find((s: any) => s.id === statusId)?.requires_hold_reason;

  const inProgressStatus = statuses?.find(
    (s: any) => s.category === 'in_progress' || s.key === 'in_progress' || s.label?.toLowerCase() === 'in progress'
  );
  const reviewStatus = statuses?.find(
    (s: any) => s.is_review_status || s.key === 'in_review' || s.label?.toLowerCase().includes('review')
  );

  async function handleMarkReviewAsRead() {
    if (inProgressStatus && task?.status_id !== inProgressStatus.id) {
      await runTransition(inProgressStatus.id);
      toast.success('Feedback acknowledged — task moved to In Progress');
    }
  }

  function handleRequestReview() {
    if (reviewStatus) {
      handleTransition(reviewStatus.id);
    } else {
      toast.info('No In Review status available in this workflow');
    }
  }

  /** The overtime answer given when completing on a weekend or holiday becomes an overtime request for today (the manager decides). */
  async function sendOvertimeAnswer(answer: { hours?: number; note: string }) {
    try {
      await apiClient.tasks.requestOvertime(id!, { day: new Date().toLocaleDateString('en-CA'), ...(answer.hours ? { minutes: Math.round(answer.hours * 60) } : {}), note: answer.note });
      toast.success('The task is completed and your overtime request was sent to your manager');
      void queryClient.invalidateQueries({ queryKey: ['tasks', id, 'overtime'] });
      void queryClient.invalidateQueries({ queryKey: ['scorecards'] });
    } catch (err) {
      toast.error(`${err instanceof Error ? err.message : 'The overtime request could not be sent'}. You can send it again from Change or request, Worked outside working hours.`);
    }
  }

  async function runTransition(toStatusId: string, onHoldReasonId?: string, onHoldNote?: string, finish?: { finished_on?: string; finish_note?: string }, endDate?: { new_due_date: string; date_reason: string; is_rework?: boolean }) {
    try {
      const result = await transitionTask.mutateAsync({ toStatusId, onHoldReasonId, onHoldNote, finish, endDate });
      if ('pending_approval' in result && result.pending_approval) {
        setNotice('This move requires approval — a pending approval request was created instead of changing status immediately.');
      } else {
        setNotice(null);
      }
      setHoldDialogOpen(false);
      return true;
    } catch (err) {
      if (!isExplainedInDialog(err)) toast.error(err instanceof Error ? err.message : 'Transition failed'); // that one is explained in a pop-up
      return false;
    }
  }

  // Giving an overdue task to someone else needs new dates first: the new owner is never marked late for the time before they had it.
  async function reassign(to: string | null) {
    if (to && task?.assignee_id && to !== task.assignee_id && pastItsEnd && currentStatus?.category !== 'done' && currentStatus?.category !== 'cancelled') {
      const answer = await askEndDate({
        title: 'Give this task a new end date',
        message: 'It is past its end date: set a new end date first.',
        confirmLabel: 'Give it to them',
        maxDate: isSubtask ? ((parentTask as any)?.effective_due_date ?? (parentTask as any)?.due_date)?.slice(0, 10) ?? null : null,
      });
      if (answer) assignTask.mutate({ assigneeId: to, endDate: answer });
      return;
    }
    assignTask.mutate(to);
  }

  // already past the end date it is judged against (its end date plus the days it waited On Hold), whatever it is waiting for
  const pastItsEnd = !!task?.due_date && (typeof (task as any).is_overdue === 'boolean' ? (task as any).is_overdue : isOverdueDate((task as any).effective_due_date ?? task.due_date, undefined, (task as any).grace_days ?? 1));

  // Managers and heads: the work was finished but it was not satisfactory. The task goes back to work with a new end date, and the
  // owner's finishing marks are reduced for the rework (the extra paid for finishing early stays explained on the scorecard).
  async function reopenNotSatisfactory() {
    const target: any = workStatus ?? statuses?.find((st: any) => st.category === 'in_progress' && !st.is_review_status && !st.requires_hold_reason);
    if (!target) { toast.error('There is no In Progress stage to send it back to.'); return; }
    const answer = await askEndDate({
      title: 'Reopen: the work was not satisfactory',
      message: 'It goes back to In Progress with the new end date.',
      confirmLabel: 'Reopen for rework',
      askRework: true,
      reworkDefault: true,
      maxDate: isSubtask ? ((parentTask as any)?.effective_due_date ?? (parentTask as any)?.due_date)?.slice(0, 10) ?? null : null,
    });
    if (answer) void runTransition(target.id, undefined, undefined, undefined, { ...answer, is_rework: true });
  }

  moveRef.current = handleTransition;
  function handleTransition(toStatusId: string) {
    // Reopening a finished task, or sending an overdue one back to To Do, needs a new end date and the reason.
    const target: any = statuses?.find((st: any) => st.id === toStatusId);
    const reopening = currentStatus?.category === 'done' && target?.category !== 'done';
    const waitedInReview = !!(task as any)?.waited_over_a_day_in_review;
    const sendingBack = !reopening && !!currentStatus && isReviewStatus && target?.category === 'todo' && (pastItsEnd || waitedInReview);
    if (reopening || sendingBack) {
      void (async () => {
        const answer = await askEndDate({
          title: reopening ? 'Reopen this task' : 'Send this task back',
          message: reopening
            ? 'The task was finished. Give it a new end date and say why it is being reopened.'
            : 'Give it more time if the delay was not their fault.',
          confirmLabel: reopening ? 'Reopen the task' : 'Send it back',
          askRework: reopening,
          maxDate: isSubtask ? ((parentTask as any)?.effective_due_date ?? (parentTask as any)?.due_date)?.slice(0, 10) ?? null : null,
        });
        if (answer) void runTransition(toStatusId, undefined, undefined, undefined, answer);
      })();
      return;
    }
    if (statusRequiresHoldReason(toStatusId)) {
      setHoldDialogOpen(true);
      return;
    }
    // Completing: make sure the result is clear for scoring (when it really finished; time worked on hour-based tasks).
    const toS: any = statuses?.find((st: any) => st.id === toStatusId);
    // Completed on a weekend or a company holiday by the person who did the work: ask whether it was worked outside working hours
    const todayKey = new Date().toLocaleDateString('en-CA');
    const todayOff = new Date(`${todayKey}T00:00:00Z`).getUTCDay() % 6 === 0 || getOrgHolidays().has(todayKey);
    // (a task planned entirely on weekend or holiday days is counted as overtime by itself: nothing to ask)
    const sd = String((task as any)?.start_date ?? '').slice(0, 10), dd = String((task as any)?.due_date ?? '').slice(0, 10);
    const plannedAllOff = ((task as any)?.estimate_unit ?? (task as any)?.estimateUnit) === 'days' && !!sd && !!dd && dd >= sd && (() => { for (let t = Date.parse(`${sd}T00:00:00Z`), n = 0; t <= Date.parse(`${dd}T00:00:00Z`) && n < 60; t += 86_400_000, n++) { const k = new Date(t).toISOString().slice(0, 10); if (!(new Date(`${k}T00:00:00Z`).getUTCDay() % 6 === 0 || getOrgHolidays().has(k))) return false; } return true; })();
    const offDay = toS?.category === 'done' && todayOff && !plannedAllOff && (isAssignee || isAcceptedCollaborator) && !(task as any)?.is_group;
    if (offDay && isAdminUser) {
      setCompleteDialog({ toStatusId, late: false, noTime: false, offDay: true });
      return;
    }
    if (toS?.category === 'done' && !isAdminUser) {
      const loggedAfter = isSubtask && !!(task as any)?.created_at && String((task as any).created_at).slice(0, 10) > String(task?.due_date ?? '').slice(0, 10);
      // outside working hours the finish-time question asks the date and time itself (see FinishTimeHost)
      const late = !!task?.due_date && isTaskOverdue(task) && !loggedAfter && isWorkingNow();
      const hourBased = ((task as any)?.estimate_unit ?? (task as any)?.estimateUnit) === 'hours';
      const noTime = hourBased && (((task as any)?.total_logged_minutes ?? (task as any)?.totalLoggedMinutes ?? 0) === 0) && !(task as any)?.timer_started_at;
      if (late || noTime || offDay) {
        setCompleteDialog({ toStatusId, late, noTime, offDay });
        return;
      }
    }
    runTransition(toStatusId);
  }

  async function handleSaveDetails() {
    const changes: Record<string, string> = {};
    if (editTitle.trim() !== task!.title) changes.title = editTitle.trim();
    if (editDescription !== (task!.description ?? '')) changes.description = editDescription;
    const currentPriority = task!.priority_id ?? (task as any).priority?.id ?? '';
    if (editPriorityId && editPriorityId !== currentPriority) changes.priority_id = editPriorityId;
    if (Object.keys(changes).length === 0) {
      setDetailsEditing(false);
      return;
    }
    try {
      await updateTask.mutateAsync(changes);
      setDetailsEditing(false);
    } catch {
      // error toast comes from the global mutation handler
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    const stripped = commentBody.replace(/<[^>]+>/g, '').trim();
    if (!stripped) return;
    await addComment.mutateAsync(commentBody);
    setCommentBody('');
    setCommentKey((k) => k + 1); // force RTE remount to clear editor content
  }

  const ownerName: string | undefined = (members as { id: string; full_name: string }[] | undefined)?.find((m) => m.id === task.assignee_id)?.full_name
    ?? (task as any).assignee?.full_name ?? (task as any).assignee?.fullName;
  // the owner asks for time to be added; a manager or reviewer writes it in
  const openTime = () => {
    if (isManagerOrAdmin || canReviewTask || !isAssignee) setPanel('time');
    else { setPanel(null); setTimeRequestOpen(true); }
  };
  const startDetailsEdit = () => {
    setEditTitle(task.title);
    setEditDescription(task.description ?? '');
    setEditPriorityId(task.priority_id ?? (task as any).priority?.id ?? '');
    setDetailsEditing(true);
  };

  return (
    <div className="space-y-4 m-task" data-tab={tab}>
      {endDateDialog}
      {isMobile && (
        <div className="m-tabsrow" role="tablist" aria-label="Parts of this task">
          {([['details', 'Details'], ['updates', `Updates${comments?.length ? ` (${comments.length})` : ''}`], ...(isSubtask ? [] : [['subtasks', `Subtasks${subtasks?.items?.length ? ` (${subtasks.items.length})` : ''}`]])] as ['details' | 'updates' | 'subtasks', string][]).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
      )}
      {/* above both columns, so the title card and the Stage panel start on the same line */}
      {isMobile && <TaskPageTools taskId={id!} />}
      {/* What needs attention on this task: small buttons that open a pop-up, instead of boxes in the page */}
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        <ApprovalBanner taskId={id!} />
        {isManagerOrAdmin && <TaskChangeRequests taskId={id!} />}
        {(task as any).collaborated && !isProject && isAssignee && !isManagerOrAdmin && currentStatus?.category === 'todo' && (
          <AttentionChip label="Your turn on this shared task" tone="blue" icon={<Users className="h-3.5 w-3.5" />} onClick={() => setAttention('turn')} />
        )}
        {currentStatus?.category === 'cancelled' && isManagerOrAdmin && !(task as any)?.marks_status && (
          <AttentionChip label="Decide the marks of this cancelled task" tone="amber" icon={<AlertTriangle className="h-3.5 w-3.5" />} onClick={() => setAttention('cancelled')} />
        )}
        {(task as any)?.marks_status === 'pending' && (
          <AttentionChip label={isManagerOrAdmin ? 'Marks waiting for your decision' : viewOnly ? 'Marks waiting for a decision' : 'Marks waiting for your manager'} tone="amber" icon={<AlertTriangle className="h-3.5 w-3.5" />} onClick={() => setAttention('marks')} />
        )}
        {pendingActionRequest && (
          <AttentionChip label={`${pendingActionRequest.action_type === 'archive' ? 'Archive' : pendingActionRequest.action_type === 'convert_to_call' ? 'Convert-to-call' : actionTitle(pendingActionRequest.action_type)} request pending`} tone="amber" icon={<AlertTriangle className="h-3.5 w-3.5" />} onClick={() => setAttention('request')} />
        )}
        {isAssignee && !pendingActionRequest && finishedLate(task as any) && (
          <AttentionChip label="Counted as late: finished earlier?" tone="amber" icon={<Clock className="h-3.5 w-3.5" />} onClick={() => setAttention('finish')} />
        )}
        {isReviewStatus && !isSubtask && (
          canReviewTask
            ? <AttentionChip label="Review this task" tone="violet" icon={<Clock className="h-3.5 w-3.5" />} onClick={() => setAttention('review')} />
            : null
        )}
        {isMissingSchedule && !viewOnly && (
          <AttentionChip label="Add the dates and planned time to start" tone="amber" icon={<AlertTriangle className="h-3.5 w-3.5" />} onClick={() => setAttention('schedule')} />
        )}
        {canMarkOverdue && (task as any).entered_for_past_dates && !(task as any).overdue_marked_at && (
          <button
            type="button"
            disabled={markOverdue.isPending}
            onClick={async () => { if (await appConfirm({ title: 'Mark this entry overdue?', message: 'It will then count as overdue.', confirmLabel: 'Mark overdue', variant: 'danger' })) markOverdue.mutate(undefined); }}
            className="btn-neu !py-1 !px-3 !text-xs !text-red-500 disabled:opacity-50"
          >
            Mark as overdue
          </button>
        )}
      </div>
        <div className="card !p-0 relative m-p-details t-head">
          <div className="p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              {(task as any).department?.name && <p className="t-kicker">{(task as any).department.name}</p>}
              {parentTask && (task as any).parent_task_id && (
                <Link to={taskPath(parentTask) + '#subtasks'} state={taskState(parentTask)} className="mb-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold hover:underline" style={{ background: 'color-mix(in srgb,#0e48a5 14%,transparent)', color: 'var(--t-blue)' }}>
                  <ListTree className="w-3 h-3" /> Part of {parentTask.title}
                </Link>
              )}
              <div className="flex items-center gap-2">
                <h1 className="text-[23px] leading-tight sm:text-[30px]">{task.title}</h1>
              </div>
              {(task as any).priority?.label && <p className="t-kicker">{(task as any).priority.label} priority</p>}
            </div>
            <div className="flex shrink-0 items-center gap-2 self-start">
              {!isMobile && <TaskPageTools taskId={id!} />}
              <button type="button" onClick={() => setActivityOpen(true)} className="btn gap-1.5"><History className="h-4 w-4" /> Activity{activity?.length ? <span className="chip chip-blue !py-0">{activity.length}</span> : null}</button>
            </div>
          </div>
          <StageTrack status={(task as any).status} isSubtask={isSubtask} added={(task as any).created_at} />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <SlaChip sla={(task as any).sla} />
            {(task as any).on_hold_reason_id &&
              (() => {
                const reason = onHoldReasons?.find((r) => r.id === (task as any).on_hold_reason_id);
                return reason ? <Badge label={`On Hold: ${reason.label}`} color="#a855f7" /> : null;
              })()}
          </div>
          {(task as any).parent_task?.is_group && (
            <div className="mt-3 rounded-xl border-2 border-blue-500 bg-blue-50/60 dark:bg-blue-950/20 px-3 py-2 text-xs" style={{ color: 'var(--text-primary)' }}>
              Your part of a group task: <Link to={taskPath((task as any).parent_task)} state={taskState((task as any).parent_task)} className="font-semibold underline">{(task as any).parent_task.title}</Link>. Everyone on it has their own timer and status.
            </div>
          )}
          {(task as any).group && (
            <div className="mt-3 rounded-xl border-2 border-blue-500 p-3 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold uppercase tracking-wide" style={{ color: 'var(--text-faint)' }}>Group task · {(task as any).group.done}/{(task as any).group.total} done</span>
                <span style={{ color: 'var(--text-muted)' }}>Completes automatically when everyone is done</span>
              </div>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {(task as any).group.members.map((m: any) => (
                  <li key={m.task_id} className="flex items-center justify-between gap-2 py-1.5">
                    <Link to={taskPath({ id: m.task_id, title: task.title })} state={taskState({ id: m.task_id })} className="font-semibold hover:underline" style={{ color: 'var(--text-primary)' }}>{m.assignee?.full_name ?? 'Unassigned'}</Link>
                    <span className="flex items-center gap-2">
                      <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>{Math.floor((m.logged_minutes ?? 0) / 60)}h {(m.logged_minutes ?? 0) % 60}m</span>
                      <Badge label={m.status.label} color={m.status.color} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-4 text-xs">
            {timelineEditing && (
              <Portal><div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-10" style={{ background: 'rgba(16,34,74,0.45)' }} onClick={() => { setTimelineEditing(false); setEditStartDate(originalStart); setEditDueDate(originalDue); }}>
              <div className="w-full max-w-lg animate-pop-in" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
                  <h2 className="flex items-center gap-2 text-base font-extrabold"><span className="tile tile-blue !w-8 !h-8 !rounded-xl"><Calendar className="w-4 h-4" /></span> Change the dates</h2>
                  <button type="button" className="nav-icon-btn !w-8 !h-8" aria-label="Close" onClick={() => { setTimelineEditing(false); setEditStartDate(originalStart); setEditDueDate(originalDue); }}><X className="w-4 h-4" /></button>
                </div>
                <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-bold mb-1">Start date</label>
                    <NeuDatePicker
                      value={editStartDate}
                      onChange={(v) => {
                        setEditStartDate(v);
                        if (editDueDate && editDueDate < v) setEditDueDate(v);
                      }}
                      min={startPickerMin}
                      placeholder="Start date"
                      style={{ width: '100%' }}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">End date</label>
                    <NeuDatePicker
                      value={editDueDate}
                      onChange={setEditDueDate}
                      min={endPickerMin}
                      max={endPickerMax}
                      disabled={datesLocked}
                      placeholder="End date"
                      style={{ width: '100%' }}
                    />
                  </div>
                  {!isManagerOrAdmin && (
                    <p className="sm:col-span-2 text-xs" style={{ color: 'var(--ink-3)' }}>
                      Need more time, or a start date further back than 2 working days?{' '}
                      <button type="button" className="font-bold underline" style={{ color: 'var(--brand)' }} onClick={() => { setTimelineEditing(false); setEditStartDate(originalStart); setEditDueDate(originalDue); setPanel('moretime'); }}>Ask your manager</button>
                    </p>
                  )}
                  {!isManagerOrAdmin && !datesLocked && originalDue && (
                    <p className="sm:col-span-2 text-xs" style={{ color: 'var(--ink-3)' }}>
                      {mayMoveLater
                        ? 'You can add up to 3 working days to the end date, once.'
                        : 'You can move the end date later yourself only once, on the end date or the 2 working days before it. For more time, use Request a change.'}
                    </p>
                  )}
                  {originalDue && editDueDate !== originalDue && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold mb-1">Why is the end date changing? *</label>
                      <input value={editReason} onChange={(e) => setEditReason(e.target.value)} maxLength={500} placeholder="For example: the customer asked for more" className="neu-input w-full" />
                    </div>
                  )}
                  <div className="sm:col-span-2 flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSaveTimeline}
                      disabled={timelineSaving || !editStartDate || !editDueDate}
                      className="btn-primary gap-1.5 disabled:opacity-50 order-2"
                    >
                      <CheckCircle className="w-4 h-4" />
                      {timelineSaving ? 'Saving…' : 'Save dates'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTimelineEditing(false);
                        setEditStartDate(originalStart);
                        setEditDueDate(originalDue);
                      }}
                      className="btn-neu order-1"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
              </div></Portal>
            )}
          </div>

          <div className="t-actions">
          {!isMobile && !viewOnly && (() => {
            const kind = (t: any) => {
              const to: any = statuses?.find((x: any) => x.id === t.to_status_id);
              return to?.category === 'done' ? 'done' : to?.is_review_status ? 'review' : to?.category === 'in_progress' && currentStatus?.category === 'todo' ? 'start' : 'other';
            };
            const main = ['start', 'review', 'done'].flatMap((k) => visibleTransitions.filter((t: any) => kind(t) === k).slice(0, 1).map((t: any) => ({ t, k })));
            const rest = visibleTransitions.filter((t: any) => !main.some((m) => m.t.id === t.id));
            const off = (t: any) => transitionTask.isPending || (!canEditTaskSettings && !isAssignee) || blocked(t);
            const hint = currentStatus?.category === 'done' ? 'Finished.' : currentStatus?.category === 'cancelled' ? 'This task was cancelled.' : isOnHold ? 'Paused. Waiting time earns nothing.' : isReviewStatus ? 'Waiting for someone to approve it.' : currentStatus?.category === 'todo' ? 'Start it on the day you begin, so those days count.' : 'Keep it in progress while you work on it.';
            return (
              <>
                <p className="small muted" style={{ margin: '14px 0 10px', flexBasis: '100%' }}>{hint}</p>
                <div className="row">
                  {canResumeNow && <button type="button" className="btn primary" disabled={transitionTask.isPending} onClick={() => workStatus && handleTransition(workStatus.id)}><Play className="h-4 w-4" /> Resume work</button>}
                  {main.map(({ t, k }, i) => (
                    <button key={t.id} type="button" className={`btn${i === 0 && !canResumeNow ? ' primary' : ''}`} data-tone={k === 'done' ? 'green' : k === 'review' ? 'violet' : undefined} disabled={off(t)} onClick={() => handleTransition(t.to_status_id)}>
                      {k === 'done' ? <><CheckCircle2 className="h-4 w-4" /> Mark completed</> : k === 'review' ? <><Eye className="h-4 w-4" /> {canReviewTask ? 'Move to review' : 'Send for manager review'}</> : <><Play className="h-4 w-4" /> Start work</>}
                      {t.requires_approval ? ' *' : ''}
                    </button>
                  ))}
                  {currentStatus?.category === 'done' && isManagerOrAdmin && <button type="button" className="btn" data-tone="amber" title="The work was not right" onClick={() => void reopenNotSatisfactory()}><RotateCcw className="h-4 w-4" /> Reopen</button>}
                  {canHoldNow && <button type="button" className="btn" data-tone="amber" disabled={transitionTask.isPending} title="Pause this task. You will be asked for a reason." onClick={() => setHoldDialogOpen(true)}><Pause className="h-4 w-4" /> Put on hold</button>}
                  {rest.length > 0 && <button type="button" className="btn" onClick={() => setMoveOpen(true)}><ChevronRight className="h-4 w-4" /> Move to…</button>}
                  {!isReadOnlyViewer && <button type="button" onClick={() => setPanel('menu')} className="btn"><Send className="w-4 h-4" /> {isManagerOrAdmin ? 'Change or request' : 'Request something'}</button>}
                </div>
                {moveOpen && (
                  <Popup title="Move to" subtitle="Choose the stage." icon={<ChevronRight className="h-5 w-5" />} onClose={() => setMoveOpen(false)}>
                    <div className="row">
                      {rest.map((t: any) => <button key={t.id} type="button" className="btn" disabled={off(t)} onClick={() => { setMoveOpen(false); handleTransition(t.to_status_id); }}>{statusLabel(t.to_status_id)}{t.requires_approval ? ' *' : ''}</button>)}
                    </div>
                  </Popup>
                )}
              </>
            );
          })()}
          {isMobile && !viewOnly && (visibleTransitions.length > 0 || canHoldNow || canResumeNow) && (
            <NextSteps phone>
              <div className="step-grid m-compact">
                {canResumeNow && (
                  <button type="button" onClick={() => workStatus && handleTransition(workStatus.id)} disabled={transitionTask.isPending} className="step-card tone-green" title="Start working on this task again">
                    <span className="step-ico"><Play className="h-4 w-4" /></span><span><b>Resume work</b><small>Pick it up again</small></span>
                  </button>
                )}
                {currentStatus?.category === 'done' && isManagerOrAdmin && (
                  <button type="button" onClick={() => void reopenNotSatisfactory()} className="step-card tone-amber">
                    <span className="step-ico"><RotateCcw className="h-4 w-4" /></span><span><b>Reopen</b><small>The work was not right</small></span>
                  </button>
                )}
                {visibleTransitions.map((t: any) => {
                  const toStatus = statuses?.find((s: any) => s.id === t.to_status_id);
                  const isDone = toStatus?.category === 'done' || toStatus?.key === 'done';
                  const isReview = toStatus?.key === 'in_review' || toStatus?.is_review_status || toStatus?.label?.toLowerCase().includes('review');
                  const isCancelled = toStatus?.category === 'cancelled' || toStatus?.key === 'cancelled';
                  const isToInProgress = toStatus?.category === 'in_progress' || toStatus?.key === 'in_progress' || toStatus?.label?.toLowerCase() === 'in progress';
                  const isBlockedBySchedule = isToInProgress && isMissingSchedule && !isAdminUser;
                  const tone = isDone ? 'tone-green' : isReview ? 'tone-violet' : isCancelled ? 'tone-coral' : isToInProgress ? 'tone-blue' : 'tone-teal';
                  const Icon = isDone ? CheckCircle2 : isReview ? Clock : isCancelled ? X : isToInProgress ? Play : ChevronRight;
                  const hint = isDone ? 'Finish the task' : isReview ? 'Ask for a review' : isCancelled ? 'Stop this task' : isToInProgress ? 'Start working' : 'Move it here';
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        if (isBlockedBySchedule) {
                          toast.error('Cannot move to In Progress: Start Date, Due Date, and Effort Estimation must be filled first.');
                          return;
                        }
                        handleTransition(t.to_status_id);
                      }}
                      disabled={transitionTask.isPending || (!canEditTaskSettings && !isAssignee) || isBlockedBySchedule}
                      className={`step-card ${tone}`}
                      title={isBlockedBySchedule ? 'Set the start date, end date and estimate first' : undefined}
                    >
                      <span className="step-ico"><Icon className="h-4 w-4" /></span>
                      <span><b>{isReview && !canReviewTask && isAssignee ? 'Send for review' : statusLabel(t.to_status_id)}{t.requires_approval ? ' *' : ''}</b><small>{hint}</small></span>
                    </button>
                  );
                })}
                {canHoldNow && (
                  <button type="button" onClick={() => setHoldDialogOpen(true)} disabled={transitionTask.isPending} className="step-card tone-amber" title="Pause this task. You will be asked for a reason.">
                    <span className="step-ico"><Pause className="h-4 w-4" /></span><span><b>Put on hold</b><small>Pause with a reason</small></span>
                  </button>
                )}
              </div>
            </NextSteps>
          )}
          {isMobile && !isReadOnlyViewer && (
            <button type="button" onClick={() => setPanel('menu')} className="btn-neu gap-1.5">
              <Send className="w-4 h-4" /> {isManagerOrAdmin ? 'Change or request' : 'Request something'}
            </button>
          )}

          </div>
          </div>
        </div>




      {(() => {
            const st: any = (task as any).status;
            const startK: string | null = ((task as any).start_date ?? (task as any).startDate ?? '')?.slice(0, 10) || null;
            const endRaw = isDoneCategory ? ((task as any).completed_at ?? (task as any).completedAt ?? null) : null;
            const dk = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            const dueForCap: string | null = ((task as any).due_date ?? (task as any).dueDate ?? '')?.slice(0, 10) || null;
            const rawEndK = endRaw ? dk(new Date(endRaw)) : dk(new Date());
            // A subtask is its planned start-to-end span, so finishing it late does not add days.
            const endK = (isSubtask || (task as any).overdue_waived) && endRaw && dueForCap && dueForCap < rawEndK ? dueForCap : rawEndK;
            const dayCount = startK && endK >= startK ? countPlannedDays(startK, endK) : null;
            const mineMinutes = (task as any).am_member ? Number((task as any).my_logged_minutes ?? 0) : null;
            const shownMinutes = mineMinutes ?? totalLoggedMinutes;
            const hh = Math.floor(shownMinutes / 60);
            const mm = shownMinutes % 60;
            const daysOnly = ((task as any).estimate_unit ?? (task as any).estimateUnit) === 'days';
            const dueK: string | null = ((task as any).due_date ?? (task as any).dueDate ?? '')?.slice(0, 10) || null;
            const fmtK = (k: string | null) => (k ? new Date(`${k}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
            const hoursTxt = shownMinutes > 0 ? (hh > 0 ? (mm ? `${hh}h ${mm}m` : `${hh}h`) : `${mm}m`) : '0h';
        const effK = (((task as any).effective_due_date ?? '') as string).slice(0, 10);
        const createdK = (task as any).created_at ? dk(new Date((task as any).created_at)) : null;
        const finishedK = endRaw ? dk(new Date(endRaw)) : null;
        // the day Completed was clicked: it can be later than the day the work was finished
        const markedAt = finishedK ? ((activity ?? []) as any[]).filter((a) => a.action === 'status_changed' && a.metadata?.to === (task as any).status_id).map((a) => String(a.created_at)).sort().pop() : undefined;
        const markedK = markedAt ? dk(new Date(markedAt)) : null;
        return (
          <div className="t-tiles m-p-details">
            <div className="t-tile"><span className="t-ico"><Play className="h-4 w-4" /></span><div><small>Start date</small><b>{startK ? fmtK(startK) : '—'}</b><small>{createdK ? `Created ${fmtK(createdK)}` : 'when the work began'}{(task as any).entered_for_past_dates ? ', added for past dates' : ''}</small></div></div>
            <div className="t-tile"><span className="t-ico"><Calendar className="h-4 w-4" /></span><div>
              <small>End date</small><b>{dueK ? fmtK(dueK) : <span style={{ color: 'var(--amber)' }}>Not set</span>}</b>
              {dueK && effK && effK !== dueK && <div className="prop-row"><span>Updated end</span><UpdatedEnd value={fmtK(effK)} notes={((task as any).date_notes ?? []) as { id: string; kind: string; reason: string | null; created_at: string; days: number }[]} /></div>}
              <small>{finishedK ? `Finished on ${fmtK(finishedK)}${markedK && markedK !== finishedK ? `, marked as finished ${fmtK(markedK)}` : ''}` : (task as any).is_overdue ? `${(task as any).working_days_late} working day${(task as any).working_days_late === 1 ? '' : 's'} late` : (task as any).held_days ? `moved ${(task as any).held_days} day${(task as any).held_days === 1 ? '' : 's'} for waiting` : 'when it is due'}</small>
              <small>Marks count from start date to end date</small>
            </div></div>
            <div className="t-tile"><span className="t-ico"><Clock className="h-4 w-4" /></span><div>
                  <small>Time</small>
                  <p className="text-[1.4rem] font-extrabold leading-none tabular-nums" style={{ color: 'var(--ink)' }}>
                    {daysOnly ? ((task as any).worked_minutes != null ? <CountUp value={Math.round((task as any).worked_minutes / 60)} /> : !isDoneCategory ? <CountUp value={0} /> : dayCount != null ? <CountUp value={dayCount * ((task as any).day_portion ? 4 : 8)} /> : '—') : hoursTxt}<span className="ml-1.5 text-sm font-bold" style={{ color: 'var(--ink-3)' }}>{daysOnly ? 'hours used' : mineMinutes !== null ? 'logged by you' : (isDoneCategory ? 'total time' : 'logged')}</span>
                  </p>
                  {!daysOnly && mineMinutes !== null && <p className="mt-1 text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>{Math.round((totalLoggedMinutes / 60) * 10) / 10}h by everyone</p>}
                  {!daysOnly && ((task as any).planned_counted_minutes ?? 0) > 0 && (
                    <p className="mt-1 text-xs" style={{ color: 'var(--ink-3)' }}>
                      Includes {Math.round((((task as any).planned_counted_minutes as number) / 60) * 10) / 10}h added without the clock.
                    </p>
                  )}
                  {!daysOnly && isInProgressStatus && isAssignee && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isRunning) { clockOut.mutate(); return; }
                        if (isMissingSchedule && !isAdminUser) { toast.error('Start Date, Due Date, and Effort Estimation are required before clocking in.'); return; }
                        clockIn.mutate();
                      }}
                      disabled={clockIn.isPending || clockOut.isPending}
                      className={`mt-2.5 ${isRunning ? 'btn-neu' : 'btn-primary'} !min-h-[2rem] !text-xs`}
                    >
                      {isRunning ? <><span className="h-2 w-2 rounded-full animate-pulse" style={{ background: 'var(--green)' }} /> Clock out</> : <><Play className="w-3.5 h-3.5 fill-current" /> Clock in</>}
                    </button>
                  )}
                  <small>{daysOnly ? `8 hours a day · day-based task${startK && dueK ? ` · ${countPlannedDays(startK, dueK) * 8} hours in all` : ''}` : `Planned ${(task as any).estimate_value ?? '—'} ${Number((task as any).estimate_value) === 1 ? 'hour' : 'hours'} a day`}</small>
            </div></div>
          </div>
        );
      })()}
      <div className="grid gap-4 items-start xl:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="space-y-4 min-w-0">

        {attention === 'schedule' && isMissingSchedule && (
          <Popup title="Add the dates and the planned time to start this task" subtitle={isManagerOrAdmin ? 'Add the dates and planned time so work can start.' : 'Add the dates and planned time to start.'} icon={<Calendar className="h-5 w-5" />} onClose={() => setAttention(null)}>
            <div className="flex flex-wrap items-center gap-2">
              {!task.start_date && <span className="chip chip-coral !text-[11px]">Missing Start Date</span>}
              {!task.due_date && <span className="chip chip-coral !text-[11px]">Missing Due Date</span>}
              {estimateVal === null && <span className="chip chip-coral !text-[11px]">Missing Effort Estimation</span>}
            </div>
            {canEditTaskSettings && !timelineEditing && (!task.start_date || !task.due_date) && (!isSubtask || isManagerOrAdmin) && !datesLocked && (
              <div className="flex justify-end">
                <button type="button" onClick={() => { setTimelineEditing(true); setAttention(null); }} className="btn-primary gap-1.5"><Calendar className="h-3.5 w-3.5" /> Set Dates Now</button>
              </div>
            )}
          </Popup>
        )}

        {attention === 'turn' && (
          <Popup title="It is your turn on this shared task" subtitle="Need more days? Ask your manager before you start." icon={<Users className="h-5 w-5" />} onClose={() => setAttention(null)}>
            <SubtaskChange subtask={task as any} />
          </Popup>
        )}

        {attention === 'cancelled' && (
          <Popup title="Cancelled task" subtitle="The days worked still count. Choose No marks if they should not." icon={<AlertTriangle className="h-5 w-5" />} onClose={() => setAttention(null)}>
            <MarksDecisionBar taskId={id!} onlyRefuse />
          </Popup>
        )}

        {attention === 'finish' && (
          <Popup title="When was it really finished?" subtitle="Your manager decides. Until then it counts as late." icon={<Clock className="h-5 w-5" />} onClose={() => setAttention(null)}>
            <FinishDateAsk task={task as any} onSent={() => setAttention(null)} />
          </Popup>
        )}

        {attention === 'marks' && (
          <Popup
            title={isManagerOrAdmin ? 'Marks waiting for your decision' : viewOnly ? 'Waiting for a decision' : 'Waiting for your manager'}
            subtitle={(task as any).marks_pending_reason === 'past_dates' ? 'Entered for past dates: a manager approves it first.' : (task as any).marks_pending_reason === 'under_plan' ? 'Finished having used much less than planned: a manager decides.' : 'Finished without being In Progress: a manager decides.'}
            icon={<AlertTriangle className="h-5 w-5" />}
            onClose={() => setAttention(null)}
          >
            {isManagerOrAdmin ? <MarksDecisionBar taskId={id} /> : <RemindFromMine kind="marks" id={id} />}
          </Popup>
        )}

        {attention === 'request' && pendingActionRequest && (
          <Popup
            title={pendingActionRequest.action_type === 'archive' ? 'Archive request' : pendingActionRequest.action_type === 'convert_to_call' ? 'Convert-to-call request' : `${actionTitle(pendingActionRequest.action_type)} request`}
            subtitle={`Sent ${fmtDate(pendingActionRequest.created_at)}`}
            icon={<AlertTriangle className="h-5 w-5" />}
            onClose={() => setAttention(null)}
          >
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              <strong style={{ color: 'var(--text-primary)' }}>{pendingActionRequest.requester?.full_name ?? 'A team member'}</strong> wants to <strong>{actionPhrase(pendingActionRequest.action_type)}</strong>.
            </p>
            {pendingActionRequest.reason && (
              <p className="rounded-xl px-3 py-2 text-sm" style={{ background: 'var(--surface-2)', color: 'var(--text-primary)' }}><strong>Reason:</strong> {requestReasonText(pendingActionRequest.reason)}</p>
            )}
            {isManagerOrAdmin ? (
              <>
                <div>
                  <label className="section-label">Your message to {pendingActionRequest.requester?.full_name ?? 'them'} (optional)</label>
                  <textarea value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} rows={3} maxLength={2000} className="neu-input w-full text-sm" placeholder="Write anything you want them to read" />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" disabled={decideActionRequest.isPending} onClick={async () => { await handleDecideRequest('rejected'); setAttention(null); setDecisionNote(''); }} className="btn-neu gap-1.5"><RotateCcw className="h-3.5 w-3.5" /> Decline</button>
                  <button type="button" disabled={decideActionRequest.isPending} onClick={async () => { await handleDecideRequest('approved'); setAttention(null); setDecisionNote(''); }} className="btn-primary gap-1.5"><CheckCircle className="h-3.5 w-3.5" /> {pendingActionRequest.action_type === 'finish_date' ? 'Approve the date' : `Approve & ${actionTitle(pendingActionRequest.action_type)}`}</button>
                </div>
              </>
            ) : (
              <RemindFromMine kind="task_action" id={pendingActionRequest.id} />
            )}
          </Popup>
        )}

        {attention === 'review' && canReviewTask && (
          <Popup title="Review this task" subtitle="Add notes or files, then approve or send back." icon={<Clock className="h-5 w-5" />} onClose={() => setAttention(null)}>
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-[color:var(--ink-2)] mb-1">
                        Feedback / comments (required when requesting changes):
                      </label>
                      <textarea
                        value={reviewComment}
                        onChange={(e) => setReviewComment(e.target.value)}
                        placeholder="Add review feedback, required changes, or approval remarks…"
                        rows={3}
                        className="w-full rounded-xl border border-[color:var(--line)] bg-[var(--surface)] p-2.5 text-xs text-[color:var(--ink)] placeholder:text-slate-400 focus:ring-1 focus:ring-brand-500 focus:outline-none"
                      />
                    </div>

                    {/* Reference File Attachments for Review */}
                    <div>
                      <input
                        type="file"
                        multiple
                        ref={reviewFileInputRef}
                        onChange={handleReviewFilesSelected}
                        className="hidden"
                      />
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => reviewFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors "
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          Attach Reference Files (Screenshots, Mockups, Specs)
                        </button>
                        {reviewFiles.length > 0 && (
                          <span className="text-[11px] text-[color:var(--ink-3)]">
                            {reviewFiles.length} file{reviewFiles.length > 1 ? 's' : ''} attached
                          </span>
                        )}
                      </div>

                      {reviewFiles.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {reviewFiles.map((file, idx) => (
                            <span
                              key={idx}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-100 dark:bg-indigo-900/60 px-2.5 py-1 text-xs text-indigo-900 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800"
                            >
                              <FileText className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                              <span className="max-w-[220px] break-all" title={file.file_name}>
                                {file.file_name}
                              </span>
                              <button
                                type="button"
                                onClick={() => setReviewFiles((prev) => prev.filter((_, i) => i !== idx))}
                                className="ml-1 text-indigo-500 hover:text-indigo-700 dark:hover:text-indigo-200"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={reviewAction.isPending}
                        onClick={async () => {
                          await reviewAction.mutateAsync({
                            action: 'approve',
                            comment: reviewComment || undefined,
                            attachments: reviewFiles.length > 0 ? reviewFiles : undefined,
                          });
                          setReviewComment('');
                          setReviewFiles([]);
                          setAttention(null);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border-2 border-emerald-600 bg-[var(--surface)] px-3.5 py-1.5 text-xs font-semibold text-[color:var(--ink)] hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors disabled:opacity-50 "
                      >
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                        Approve &amp; Mark Completed
                      </button>
                      <button
                        type="button"
                        disabled={reviewAction.isPending || !reviewComment.trim()}
                        title={!reviewComment.trim() ? 'Please provide feedback comments explaining what changes are needed' : undefined}
                        onClick={async () => {
                          if (!reviewComment.trim()) {
                            toast.error('Please provide feedback comments explaining what changes are needed.');
                            return;
                          }
                          let endDate: { new_due_date: string; date_reason: string } | undefined;
                          if (pastItsEnd || (task as any)?.waited_over_a_day_in_review) {
                            const answer = await askEndDate({
                              title: 'Send this task back',
                              message: 'The person is not to blame for the wait.',
                              confirmLabel: 'Send it back',
                              maxDate: isSubtask ? ((parentTask as any)?.effective_due_date ?? (parentTask as any)?.due_date)?.slice(0, 10) ?? null : null,
                            });
                            if (!answer) return;
                            endDate = answer;
                          }
                          await reviewAction.mutateAsync({
                            action: 'request_changes',
                            comment: reviewComment.trim(),
                            attachments: reviewFiles.length > 0 ? reviewFiles : undefined,
                            endDate,
                          });
                          setReviewComment('');
                          setReviewFiles([]);
                          setAttention(null);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border-2 border-amber-500 bg-[var(--surface)] px-3.5 py-1.5 text-xs font-semibold text-[color:var(--ink)] hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors disabled:opacity-50 "
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
                        Request Changes (back to To Do)
                      </button>
                    </div>
                  </div>

          </Popup>
        )}

        <section className="card m-p-details">
          <header><h2 className="row"><span className="hicon hi-tasks"><ListTree className="h-4 w-4" /></span>About</h2></header>
          {detailsEditing ? (
            <div className="mt-3 space-y-3 rounded-xl border-2 border-blue-500 bg-blue-50/40 dark:bg-blue-950/20 p-3">
              <div>
                <label className="block text-[11px] font-bold text-[color:var(--ink-2)] mb-1">Title</label>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  maxLength={300}
                  className="w-full neu-input text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[color:var(--ink-2)] mb-1">Priority</label>
                <NeuSelect
                  value={editPriorityId}
                  onChange={setEditPriorityId}
                  options={(priorities ?? []).map((p: any) => ({ value: p.id, label: p.label }))}
                  placeholder="Priority…"
                  compact
                  style={{ minWidth: '160px' }}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[color:var(--ink-2)] mb-1">Description</label>
                <RichTextEditor
                  content={editDescription}
                  onChange={setEditDescription}
                  placeholder="Describe the work, acceptance criteria, links…"
                  members={(members as { id: string; full_name: string }[] | undefined) ?? []}
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveDetails}
                  disabled={updateTask.isPending || !editTitle.trim()}
                  className="inline-flex items-center gap-1 rounded-xl border-2 border-emerald-600 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ink)] hover:bg-emerald-50 dark:hover:bg-emerald-950/40  transition-all disabled:opacity-50"
                >
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                  {updateTask.isPending ? 'Saving…' : 'Save changes'}
                </button>
                <button
                  type="button"
                  onClick={() => setDetailsEditing(false)}
                  className="rounded-xl border-2 border-[color:var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ink-2)] hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            task.description ? (
              <div
                className="mt-2 prose dark:prose-invert prose-sm max-w-none text-sm text-[color:var(--ink-2)]"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(task.description) }}
              />
            ) : <p className="mt-2 text-sm" style={{ color: 'var(--ink-3)' }}>No description added.</p>
          )}
        </section>

        <div className="m-p-details empty:hidden">
        {!isSubtask && <CustomFieldsWidget
          taskId={id!}
          departmentId={task.department_id}
          existingValues={(task as any).customFieldValues ?? (task as any).custom_field_values}
          canEdit={canEditTaskSettings}
        />}
        </div>

        {/* Subtasks: a small version of the All Tasks list, right here (no separate page) */}
        {!isSubtask && (
          <div className="m-p-subtasks">
            <SubtaskMiniList
              items={subtasks?.items ?? []}
              footer={canManageSubtasks && !isDoneCategory && !(task as any).parent_task_id ? <SubtaskForm parent={task as any} /> : undefined}
            />
          </div>
        )}

      </div>

      {holdDialogOpen && holdStatus && (
        <HoldDialog
          taskTitle={task.title}
          pending={transitionTask.isPending}
          onConfirm={(reasonId, note) => runTransition(holdStatus.id, reasonId, note)}
          onClose={() => setHoldDialogOpen(false)}
        />
      )}

      <aside className="space-y-4 min-w-0">
        <section className="card m-p-details">
          <header>
            <h2 className="row"><span className="hicon hi-tasks"><Users className="h-4 w-4" /></span>Details</h2>
            {canEditTaskSettings && !detailsEditing && <button type="button" className="btn small" onClick={startDetailsEdit}>Edit</button>}
          </header>
          <dl className="facts">
            <dt>{isProject ? 'Owners' : 'Owner'}</dt>
            <dd>
              {isProject ? team.map((m) => (
                <span key={m.user_id} className="row" style={{ justifyContent: 'flex-end' }}>
                  <Avatar name={m.full_name} userId={m.user_id} size={26} /><FirstName name={m.full_name} />
                  {m.clock_running && <span className="h-2 w-2 shrink-0 animate-pulse rounded-full" style={{ background: 'var(--green)' }} title="Clock on" />}
                </span>
              )) : task.assignee_id ? (
                <span className="row" style={{ justifyContent: 'flex-end' }}><Avatar name={ownerName} userId={task.assignee_id} size={26} /><FirstName name={ownerName} fallback="Assigned" /></span>
              ) : 'No one yet'}
            </dd>
            {(task as any).created_by && (
              <>
                <dt>Created by</dt>
                <dd><FirstName name={(task as any).created_by?.full_name ?? (task as any).createdBy?.full_name} fallback="Unknown" /></dd>
              </>
            )}
          </dl>
          <div className="row" style={{ marginTop: 12 }}>
            {canReassignTask && <button type="button" className="btn small" disabled={assignTask.isPending} onClick={() => setOwnerOpen(true)}><Users className="h-4 w-4" /> {task.assignee_id ? 'Change owner' : 'Give to…'}</button>}
            {!canReassignTask && !isProject && !task.assignee_id && currentUser && !viewOnly && <button type="button" className="btn small" disabled={assignTask.isPending} onClick={() => assignTask.mutate(currentUser.id)}>Assign to me</button>}
            {(!isSubtask || isProject) && (
              <button type="button" className="btn small" onClick={() => setPanel('people')}>
                <Users className="h-4 w-4" /> {isProject ? 'Group project' : 'People'}
                {(isProject || !!collabList?.work_mode) && <span className="chip">{isProject ? team.length : (collabList?.collaborators ?? []).filter((c) => c.status !== 'declined' && c.status !== 'left').length}</span>}
              </button>
            )}
            {!viewOnly && ((task as any).estimate_unit ?? (task as any).estimateUnit) !== 'days' && <button type="button" className="btn small" onClick={openTime}><Clock className="h-4 w-4" /> {isAssignee || isManagerOrAdmin ? 'Add time' : 'Time entries'}</button>}
            {!isSubtask && <button type="button" className="btn small" onClick={() => setPanel('reviews')}><ClipboardCheck className="h-4 w-4" /> Reviews</button>}
            {!viewOnly && taskRequests.length > 0 && <button type="button" className="btn small" onClick={() => setPanel('requests')}><Hourglass className="h-4 w-4" /> Pending requests <span className="chip chip-amber">{taskRequests.length}</span></button>}
            {viewOnly && <button type="button" className="btn small" onClick={() => setPanel('files')}><Paperclip className="h-4 w-4" /> Files</button>}
          </div>
          {ownerOpen && (
            <Popup title={task.assignee_id ? 'Change owner' : 'Give this task to'} subtitle={task.title} onClose={() => setOwnerOpen(false)}>
              <NeuSelect
                value={task.assignee_id ?? ''}
                onChange={(v) => { if (v) { setOwnerOpen(false); void reassign(v); } }}
                options={((members as { id: string; full_name: string }[] | undefined) ?? []).map((m) => ({ value: m.id, label: shortName(m.full_name) }))}
                placeholder="Choose an owner"
                compact
                disabled={assignTask.isPending}
                style={{ width: '100%' }}
              />
            </Popup>
          )}
        </section>

        <div className="card m-p-updates">
          <header>
            <h2 className="row"><span className="hicon hi-inbox"><MessageSquare className="h-4 w-4" /></span>Work notes and updates{comments?.length ? <span className="chip">{comments.length}</span> : null}</h2>
            {(isAssignee || isManagerOrAdmin || isAdminUser) && (isReviewStatus || pendingActionRequest || (task as any).has_pending_approval) && <RemindReviewer taskId={id!} />}
          </header>
          <div>
            <Flow items={(comments ?? []) as any[]} size={4} className="notelist" follow resetKey={id}>
            {(c: any) => {
              const isOwnComment = c.author?.id === currentUser?.id || c.author_id === currentUser?.id;
              const canDeleteThis = isOwnComment || isManagerOrAdmin;
              const isEditing = editingCommentId === c.id;
              return (
                <div key={c.id} data-note={c.id} className="note">
                  <Avatar name={c.author?.full_name ?? 'Someone'} size={28} />
                  <div className="bubble">
                    <b><FirstName name={c.author?.full_name} fallback="Someone" /></b>{' '}
                    <span className="small muted">{new Date(c.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{c.updated_at && c.updated_at !== c.created_at ? ' · edited' : ''}</span>
                  {isEditing ? (
                    <div className="mt-2 space-y-2">
                      <textarea value={editingCommentBody} onChange={(e) => setEditingCommentBody(e.target.value)} rows={3} className="neu-input w-full text-sm" />
                      <div className="flex items-center justify-end gap-2">
                        <button type="button" onClick={() => setEditingCommentId(null)} className="btn-neu !py-1 !px-3 !text-xs">Cancel</button>
                        <button
                          type="button"
                          disabled={updateComment.isPending || !editingCommentBody.trim()}
                          onClick={async () => { await updateComment.mutateAsync({ commentId: c.id, body: editingCommentBody.trim() }); setEditingCommentId(null); }}
                          className="btn-primary !py-1 !px-3 !text-xs disabled:opacity-50"
                        >
                          {updateComment.isPending ? 'Saving…' : 'Save'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="note-body prose dark:prose-invert prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: sanitizeHtml(c.body) }} />
                  )}
                    {!isEditing && (isOwnComment || canDeleteThis) && (
                      <div className="row" style={{ marginTop: 6 }}>
                        {isOwnComment && <button type="button" className="btn small" onClick={() => { setEditingCommentId(c.id); setEditingCommentBody(c.body.replace(/<[^>]*>?/gm, '')); }}>Edit</button>}
                        {canDeleteThis && (
                          <button type="button" className="btn small danger" disabled={deleteComment.isPending} onClick={async () => { if (await appConfirm({ title: 'Delete this comment?', message: 'This cannot be undone.', confirmLabel: 'Delete', variant: 'danger' })) { void collapse(document.querySelector(`[data-note="${c.id}"]`)); deleteComment.mutate(c.id); } }}>Delete</button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            }}
            </Flow>

            {comments?.length === 0 && <div className="note-empty">No updates yet.</div>}
          </div>
          {!viewOnly && <form onSubmit={handleAddComment} className="note-compose mt-3">
            <RichTextEditor
              key={commentKey}
              content={commentBody}
              onChange={(html) => setCommentBody(html)}
              placeholder="Write an update… (use @ to tell someone)"
              compact
              members={(members as { id: string; full_name: string }[] | undefined) ?? []}
            />
            <div className="flex items-center justify-between gap-2 pt-2">
              <button type="button" onClick={() => setPanel('files')} className="btn-ghost !min-h-[2rem] !text-xs" title="Files on this task">
                <Paperclip className="w-3.5 h-3.5" /> Attach a file
              </button>
              <button type="submit" disabled={addComment.isPending || !commentBody || commentBody === '<p></p>'} className="btn-primary !min-h-[2.2rem] !text-xs disabled:opacity-50">
                <Send className="w-3.5 h-3.5" /> Post update
              </button>
            </div>
          </form>}
        </div>

      {/* Activity log: its own pop-up, with a close button */}
      {activityOpen && createPortal(
        <Portal><div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-10" style={{ background: 'rgba(16,34,74,0.45)' }} onClick={() => setActivityOpen(false)}>
          <div className="w-full max-w-xl animate-pop-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3" style={{ borderBottom: '1px solid var(--line)' }}>
              <h2 className="flex items-center gap-2.5 text-base font-extrabold">
                <span className="tile tile-teal !w-8 !h-8 !rounded-xl"><History className="h-4 w-4" /></span>
                <span>Activity log<span className="block text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>Every change on this task, newest first</span></span>
              </h2>
              <button type="button" className="nav-icon-btn !w-8 !h-8" aria-label="Close" onClick={() => setActivityOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <ul className="activity-list max-h-[65vh] overflow-y-auto px-5 py-4">
              {activity?.map((a: any) => (
                <li key={a.id}>
                  <span className="activity-dot" />
                  <div className="min-w-0">
                    {a.subtask && (
                      <p className="mb-0.5 text-[11px] font-bold" style={{ color: 'var(--ink-3)' }}>
                        Subtask · <Link to={taskPath({ id: a.subtask.id, title: a.subtask.title, parent_title: task.title })} state={taskState(a.subtask)} className="hover:underline" style={{ color: 'var(--t-blue)' }}>{a.subtask.title}</Link>
                      </p>
                    )}
                    <p className="text-[13px]" style={{ color: 'var(--ink)' }}>
                      <span className="font-bold"><FirstName name={a.actor?.full_name} fallback="System" /></span>{' '}
                      {describeActivity(a, {
                        statusLabel: (sid) => statuses?.find((st: any) => st.id === sid)?.label ?? 'another status',
                        userName: (uid) => (members as any[] | undefined)?.find((m) => m.id === uid)?.full_name ?? 'a team member',
                      })}
                    </p>
                    <p className="mt-0.5 text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>{fmtDateTime(a.created_at)}</p>
                  </div>
                </li>
              ))}
              {activity?.length === 0 && <li className="text-sm" style={{ color: 'var(--ink-3)' }}>No activity yet.</li>}
            </ul>
          </div>
        </div></Portal>,
        document.body,
      )}

      </aside>
      </div>{/* close grid */}

      {completeDialog && (
        <CompleteTaskDialog
          late={completeDialog.late}
          noTime={completeDialog.noTime}
          offDay={completeDialog.offDay}
          dayBased={((task as any)?.estimate_unit ?? (task as any)?.estimateUnit) === 'days'}
          dueDate={task?.due_date ? String((task as any).effective_due_date ?? task.due_date).slice(0, 10) : null}
          startDate={task?.start_date ? String(task.start_date).slice(0, 10) : null}
          busy={transitionTask.isPending}
          onAddTime={() => { setCompleteDialog(null); setTimeRequestOpen(true); }}
          onClose={() => setCompleteDialog(null)}
          onConfirm={async (finish, overtime) => { const d = completeDialog; const ok = await runTransition(d.toStatusId, undefined, undefined, finish); setCompleteDialog(null); if (ok && overtime) await sendOvertimeAnswer(overtime); }}
        />
      )}
      {timeRequestOpen && <RequestTimeModal taskId={id!} onClose={() => setTimeRequestOpen(false)} />}

      {/* The one pop-up: choose what to change or ask for. Each choice opens its own small form. */}
      {panel && (
        <Portal><div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-8" style={{ background: 'rgba(16,34,74,0.45)' }} onClick={() => setPanel(null)}>
          <div className="w-full rounded-xl" style={{ maxWidth: panel === 'menu' ? '34rem' : '46rem', background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
              <div className="flex items-center gap-2 min-w-0">
                {panel !== 'menu' && panel !== 'reviews' && panel !== 'people' && panel !== 'files' && panel !== 'requests' && (
                  <button type="button" className="nav-icon-btn !w-7 !h-7" onClick={() => setPanel('menu')} aria-label="Back to the list"><ChevronRight className="w-3.5 h-3.5 rotate-180" /></button>
                )}
                <h2 className="text-sm font-bold break-words" style={{ color: 'var(--text-primary)' }}>
                  {panel === 'menu' ? (isManagerOrAdmin ? 'Change or request' : 'What do you want to ask for?') : panel === 'reviews' ? 'Manager review and feedback' : panel === 'requests' ? 'Pending requests' : panel === 'estimate' ? 'Hours a day' : panel === 'time' ? 'Time added by hand' : panel === 'people' ? 'People on this task' : panel === 'adjust' ? 'Adjust time or finish date' : panel === 'moretime' ? 'Ask for more time' : panel === 'files' ? 'Attachments' : 'Worked outside working hours'}
                </h2>
              </div>
              <button type="button" className="nav-icon-btn !w-7 !h-7" onClick={() => setPanel(null)} aria-label="Close"><X className="w-3.5 h-3.5" /></button>
            </div>

            {panel === 'menu' && (
              <div className="p-2">
                {(() => {
                  const hoursTask = ((task as any).estimate_unit ?? (task as any).estimateUnit) !== 'days';
                  const closed = isDoneCategory || currentStatus?.category === 'cancelled';
                  const canDates = canEditTaskSettings && (!isSubtask || isManagerOrAdmin);
                  const waiting = Boolean(pendingActionRequest);
                  type Item = { key: string; tone: string; icon: JSX.Element; title: string; text: string; run: () => void; show: boolean; off?: string | false; serious?: boolean };
                  const items: Item[] = [
                    { key: 'dates', tone: 'blue', icon: <Calendar className="w-4 h-4" />, title: isManagerOrAdmin ? 'Change the dates' : 'Change my dates', text: isManagerOrAdmin ? 'Set a new start or end date.' : datesLocked ? 'Change the start date (up to 2 working days back). The end date is changed by a manager.' : mayMoveLater ? 'Move the start date back (up to 2 working days) or extend the end date once.' : 'Move the start date back (up to 2 working days). Need more than that? You can ask your manager from there.', run: () => { setPanel(null); setTimelineEditing(true); }, show: canDates && !closed },
                    { key: 'moretime', tone: 'amber', icon: <MessageSquarePlus className="w-4 h-4" />, title: 'Ask for more time or an earlier start', text: 'Ask your manager for a later end date, or a start date more than 2 working days back.', run: () => setPanel('moretime'), show: !canDates && !isManagerOrAdmin && !closed && (isAssignee || isAcceptedCollaborator || isCreator) }, // with the date editor on offer, "Ask your manager" sits inside it
                    { key: 'estimate', tone: 'teal', icon: <Clock className="w-4 h-4" />, title: 'Hours a day', text: 'Change how many hours a day this task is planned for (8 at most).', run: () => setPanel('estimate'), show: hoursTask && canEditTaskSettings && !isSubtask && !closed },
                    { key: 'time', tone: 'green', icon: <Plus className="w-4 h-4" />, title: 'Add time by hand', text: 'Add time for a day inside the task dates.', run: openTime, show: hoursTask && (isAssignee || isManagerOrAdmin || canReviewTask) },
                    { key: 'overtime', tone: 'violet', icon: <Moon className="w-4 h-4" />, title: 'Worked outside working hours', text: 'Ask to count work outside working hours.', run: () => setPanel('overtime'), show: !(task as any).is_group && (isAssignee || isAcceptedCollaborator || isManagerOrAdmin || canReviewTask) && currentStatus?.category !== 'todo' },
                    { key: 'adjust', tone: 'indigo', icon: <Pencil className="w-4 h-4" />, title: 'Adjust time or finish date', text: 'Correct the time used or the day it was finished (admin only).', run: () => setPanel('adjust'), show: isAdminUser },
                    { key: 'call', tone: 'teal', icon: <Phone className="w-4 h-4" />, title: isAdminUser ? 'Convert to a call' : 'This was really a customer call', text: isAdminUser ? 'Turn this task into a call.' : 'Ask for this task to be turned into a call.', run: () => { setPanel(null); if (isAdminUser) void handleConvertToCall(); else { setRequestActionType('convert_to_call'); setRequestModalOpen(true); } }, show: !isSubtask && (isAdminUser || !isManagerOrAdmin), off: !isAdminUser && waiting && 'A request is already waiting on this task.' },
                    { key: 'archive', tone: 'amber', icon: <Archive className="w-4 h-4" />, title: isManagerOrAdmin ? 'Archive this task' : 'Ask to archive this task', text: 'It leaves the lists. You choose whether the marks for the work done stay.', run: () => { setPanel(null); if (isManagerOrAdmin) void handleDirectArchive(); else { setRequestActionType('archive'); setRequestModalOpen(true); } }, show: true, off: !isManagerOrAdmin && waiting && 'A request is already waiting on this task.' },
                    { key: 'delete', tone: 'coral', icon: <Trash2 className="w-4 h-4" />, title: isManagerOrAdmin ? 'Delete this task' : 'Ask to delete this task', text: 'It is removed for good. You choose whether the marks for the work done stay.', run: () => { setPanel(null); if (isManagerOrAdmin) void handleDirectDelete(); else { setRequestActionType('delete'); setRequestModalOpen(true); } }, show: true, off: !isManagerOrAdmin && waiting && 'A request is already waiting on this task.', serious: true },
                  ];
                  return (
                    <ul className="space-y-1">
                      {items.filter((x) => x.show).map((x) => (
                        <li key={x.key}>
                          <button type="button" disabled={!!x.off} onClick={x.run} title={x.off || undefined}
                            className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left disabled:opacity-50 hover:bg-[var(--brand-soft)]">
                            <span className={`tile tile-solid tile-${x.tone} !w-9 !h-9 mt-0.5`}>{x.icon}</span>
                            <span className="min-w-0">
                              <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{x.title}</span>
                              <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{x.off || x.text}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  );
                })()}
                {/* anything else about the dates, the owner or days/hours goes to the manager as one request */}
                {!isManagerOrAdmin && !isDoneCategory && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2.5" style={{ background: 'var(--neu-card)', border: '1px solid var(--line)' }}>
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Need other dates, another owner, or days instead of hours? Your manager decides.</span>
                    <SubtaskChange subtask={task as any} />
                  </div>
                )}
                {isAdminUser && !(subtasks?.items?.length) && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg px-3 py-2.5" style={{ background: 'var(--neu-card)', border: '1px solid var(--line)' }}>
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Move this task under another task, or make it a main task.</span>
                    <AdminMoveTask task={task as any} />
                  </div>
                )}
              </div>
            )}

            {panel !== 'menu' && (
              <div className="p-4 [&>.neu-card]:!border-0 [&>.neu-card]:!p-0 [&>*>.neu-card]:!border-0 [&>*>.neu-card]:!p-0">
                {panel === 'reviews' && (
                  <ReviewFeedbackCard taskId={id!} isAssignee={isAssignee} isManagerOrAdmin={isManagerOrAdmin} isInReviewStatus={isReviewStatus} onRequestReview={reviewStatus ? handleRequestReview : undefined} onMarkAsRead={handleMarkReviewAsRead} />
                )}
                {panel === 'moretime' && <AskMoreTime task={task as any} onDone={() => setPanel(null)} />}
                {panel === 'estimate' && (
                  <EstimateWidget taskId={id!} estimateValue={(task as any).estimate_value ?? (task as any).estimateValue} estimateUnit={(task as any).estimate_unit ?? (task as any).estimateUnit} startDate={(task as any).start_date ?? null} dueDate={(task as any).due_date ?? null} canEdit={canEditTaskSettings} />
                )}
                {panel === 'time' && (
                  <TimeLogWidget taskId={id!} canLogDirectly={isManagerOrAdmin} isAssignee={isAssignee} canReview={canReviewTask || isManagerOrAdmin} people={isProject ? team : undefined} />
                )}
                {panel === 'requests' && <TaskRequestsPanel requests={taskRequests} subtaskTitle={(tid) => (tid === id ? null : ((subtasks?.items ?? []).find((x: any) => x.id === tid)?.title ?? null))} />}
                {panel === 'people' && <CollaboratorsWidget taskId={id!} departmentId={(task as any).department_id} taskOpen={!isDoneCategory && currentStatus?.category !== 'cancelled'} />}
                {panel === 'files' && <AttachmentsWidget taskId={id!} canUpload={canEditTaskSettings} isManager={isManagerOrAdmin} />}
                {panel === 'adjust' && (() => {
                  const startK2: string | null = ((task as any).start_date ?? '')?.slice(0, 10) || null;
                  const done2 = isDoneCategory ? String((task as any).completed_at ?? '').slice(0, 10) || null : null;
                  return <OutcomeAdjuster onClose={() => setPanel(null)} people={isProject ? team : undefined} taskId={id!} isDone={isDoneCategory} completedOn={done2} totalMinutes={totalLoggedMinutes - ((task as any).planned_counted_minutes ?? 0)} startDate={startK2} daysOnly={((task as any).estimate_unit ?? (task as any).estimateUnit) === 'days'} />;
                })()}
                {panel === 'overtime' && (
                  <OvertimeCard taskId={id!} dayBased={((task as any).estimate_unit ?? (task as any).estimateUnit) === 'days'} canAsk={(isAssignee || isAcceptedCollaborator) && !(task as any).is_group} canDecide={isManagerOrAdmin || canReviewTask} startDay={((task as any).start_date ?? '').slice(0, 10) || null} dueDay={((task as any).due_date ?? '').slice(0, 10) || null} endDay={isDoneCategory ? String((task as any).completed_at ?? '').slice(0, 10) || null : null} />
                )}
              </div>
            )}
          </div>
        </div></Portal>
      )}

      {/* Request Archive / Delete Modal */}
      {requestModalOpen && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md p-5 animate-pop-in">
            <div className="flex items-center justify-between mb-2">
              <h3 className="flex items-center gap-2 text-base font-extrabold">
                <span className={`tile ${requestActionType === 'delete' ? 'tile-coral' : requestActionType === 'archive' ? 'tile-amber' : 'tile-teal'} !w-8 !h-8 !rounded-xl`}>{requestActionType === 'delete' ? <Trash2 className="w-4 h-4" /> : requestActionType === 'archive' ? <Archive className="w-4 h-4" /> : <Phone className="w-4 h-4" />}</span>
                {requestActionType === 'archive' ? 'Ask to archive' : requestActionType === 'convert_to_call' ? 'Ask to make it a call' : 'Ask to delete'}
              </h3>
              <button
                type="button"
                onClick={() => setRequestModalOpen(false)}
                className="nav-icon-btn !w-8 !h-8"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs mb-4" style={{ color: 'var(--ink-2)' }}>
              {requestActionType === 'convert_to_call' ? 'Your manager decides. Once approved, you add what happened on the call.' : 'Your manager decides.'}
            </p>
            <form onSubmit={handleSubmitActionRequest} className="space-y-4">
              <div>
                <label className="block text-xs font-bold mb-1">Note (optional)</label>
                <textarea
                  rows={3}
                  value={requestReason}
                  onChange={(e) => setRequestReason(e.target.value)}
                  placeholder={requestActionType === 'convert_to_call' ? 'What was the call about?' : 'Why?'}
                  className="neu-input w-full text-sm"
                />
              </div>
              {requestActionType !== 'convert_to_call' && (
                <div>
                  <label className="block text-xs font-bold mb-1">Work already done</label>
                  <div className="seg w-full">
                    <button type="button" aria-pressed={requestKeepMarks} onClick={() => setRequestKeepMarks(true)} className="seg-btn flex-1">Keep its marks</button>
                    <button type="button" aria-pressed={!requestKeepMarks} onClick={() => setRequestKeepMarks(false)} className="seg-btn flex-1">Remove its marks</button>
                  </div>
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRequestModalOpen(false)}
                  className="btn-neu"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={requestSubmitting}
                  className={requestActionType === 'delete' ? 'btn-danger disabled:opacity-50' : 'btn-primary disabled:opacity-50'}
                >
                  {requestSubmitting ? 'Sending…' : 'Send to my manager'}
                </button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
