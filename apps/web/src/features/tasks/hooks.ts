import { ApiError } from '@taskapp/api-client';
import { askRemoveTask } from '../../lib/askKeepMarks';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { actingRoleNames } from '../../lib/auth/roles';
import { useSessionStore } from '../../lib/auth/session-store';

// Near-real-time polling: changes made by other people (new task, status transition, assignment)
// appear within a few seconds. Polling pauses while the tab is hidden (react-query's default) —
// background tabs shouldn't hammer the API; they refetch on focus instead.
const TASK_POLL_MS = 45_000;
/** Scorecards, leaderboards and the leadership card refresh on their own, so a change made by someone else shows up without a click. */
const SCORE_POLL_MS = 45_000;
const DASHBOARD_POLL_MS = 60_000;

export function useTasks(params?: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ['tasks', params],
    queryFn: () => apiClient.tasks.list(params),
    refetchInterval: TASK_POLL_MS,
    // changing a filter keeps the list on screen until the new one is ready, instead of flashing the loader
    placeholderData: (prev) => prev,
  });
}

export type TaskListParams = Record<string, string | undefined>;

/** Cursor-paginated task list: fetches pages of 50 on demand ("Load more"). */
export function useInfiniteTasks(params: TaskListParams) {
  return useInfiniteQuery({
    queryKey: ['tasks', 'infinite', params],
    queryFn: ({ pageParam }) => apiClient.tasks.list({ ...params, limit: '50', cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    refetchInterval: TASK_POLL_MS,
    placeholderData: (prev) => prev,
  });
}

/** How many tasks are in each stage under the list's filters, over every task on the server (not only the ones already loaded). */
export function useTaskStageCounts(params: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ['tasks', 'stage-counts', params],
    queryFn: () => apiClient.tasks.stageCounts(params),
    refetchInterval: TASK_POLL_MS,
    placeholderData: (prev) => prev,
  });
}

export function useTimesheetRows(params?: { department_id?: string; from?: string; to?: string; user_id?: string }) {
  return useQuery({
    queryKey: ['tasks', 'timesheet', params],
    queryFn: () => apiClient.tasks.timesheetRows(params),
    refetchInterval: TASK_POLL_MS,
    placeholderData: (prev) => prev,
  });
}

export function useEmployeeTimesheetDetail(
  userId: string | undefined,
  params?: { department_id?: string; from?: string; to?: string },
) {
  return useQuery({
    queryKey: ['tasks', 'timesheet', 'employee', userId, params],
    queryFn: () => apiClient.tasks.employeeTimesheetDetail(userId!, params),
    enabled: !!userId,
    refetchInterval: TASK_POLL_MS,
  });
}

/** One person's day-by-day timesheet (tasks worked, hours, calls, score) for a period. */
export function useUserTimesheet(userId: string | undefined, range: { from: string; to: string } | null) {
  return useQuery({
    queryKey: ['tasks', 'timesheet-user', userId, range],
    queryFn: () => apiClient.timesheet.forUser(userId!, range!.from, range!.to),
    enabled: !!userId && !!range,
    refetchInterval: TASK_POLL_MS,
  });
}

export function useTask(id: string | undefined) {
  return useQuery({
    queryKey: ['tasks', id],
    queryFn: () => apiClient.tasks.get(id!),
    enabled: !!id,
    refetchInterval: TASK_POLL_MS,
    // a task the person may not open (or that is gone) will not become available by asking again
    retry: (count, err) => ![401, 403, 404].includes((err as { status?: number } | null)?.status ?? 0) && count < 2,
  });
}

export function useTaskActivity(id: string | undefined) {
  return useQuery({
    queryKey: ['tasks', id, 'activity'],
    queryFn: () => apiClient.tasks.activity(id!),
    enabled: !!id,
    refetchInterval: TASK_POLL_MS,
  });
}

export function useTaskComments(id: string | undefined) {
  return useQuery({
    queryKey: ['tasks', id, 'comments'],
    queryFn: () => apiClient.tasks.comments(id!),
    enabled: !!id,
    refetchInterval: TASK_POLL_MS,
  });
}

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => apiClient.tasks.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success('Task created');
    },
    onError: (err: Error) => toast.error(err.message ?? 'Failed to create task'),
  });
}

export function useUpdateTask(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => apiClient.tasks.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success('Task updated');
    },
  });
}

/** A manager marks a past entry overdue, because the entry is not valid. */
export function useMarkOverdue(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (note?: string) => apiClient.tasks.markOverdue(id, note),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success('Marked overdue');
    },
  });
}

export function useAssignTask(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: string | null | { assigneeId: string | null; endDate?: { new_due_date: string; date_reason: string } }) =>
      typeof v === 'object' && v !== null ? apiClient.tasks.assign(id, v.assigneeId, v.endDate) : apiClient.tasks.assign(id, v as string | null),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success('Task assigned');
    },
  });
}

export function useTransitionTask(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ toStatusId, onHoldReasonId, onHoldNote, finish, endDate }: { toStatusId: string; onHoldReasonId?: string; onHoldNote?: string; finish?: { finished_on?: string; finish_note?: string }; endDate?: { new_due_date: string; date_reason: string; is_rework?: boolean } }) =>
      apiClient.tasks.transition(id, toStatusId, onHoldReasonId, onHoldNote, finish, endDate),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'activity'] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'comments'] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'time-logs'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success('Status updated');
    },
  });
}

// --- Phase 2: effort estimation (docs/10-OPEN-DECISIONS.md §H2) ---
export function useSubmitEstimate(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ value, unit }: { value: number; unit: 'hours' | 'days' }) => apiClient.tasks.submitEstimate(id, value, unit),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'activity'] });
      toast.success('Estimate submitted');
    },
  });
}

export function useTaskAttachments(id: string | undefined) {
  return useQuery({
    queryKey: ['tasks', id, 'attachments'],
    queryFn: () => apiClient.tasks.attachments(id!),
    enabled: !!id,
    // Signed download links expire after 15 minutes — keep them fresh while the page is open.
    refetchInterval: 10 * 60_000,
  });
}

export function useUploadAttachment(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => apiClient.tasks.uploadAttachment(id, file),
    onSuccess: (_res, file) => {
      qc.invalidateQueries({ queryKey: ['tasks', id, 'attachments'] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'activity'] });
      toast.success(`Uploaded ${file.name}`);
    },
  });
}

export function useRemoveAttachment(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) => apiClient.tasks.removeAttachment(attachmentId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id, 'attachments'] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'activity'] });
      toast.success('Attachment removed');
    },
  });
}

export function useOnHoldReasons() {
  return useQuery({ queryKey: ['on-hold-reasons'], queryFn: () => apiClient.onHoldReasons.list() });
}

export function useAddComment(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => apiClient.tasks.addComment(id, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id, 'comments'] });
      toast.success('Comment added');
    },
  });
}

/** Departments the signed-in person can work in: everything for Admin/Management, otherwise their own teams. */
export function useDepartments() {
  const user = useSessionStore((s) => s.currentUser) as any;
  const acting = actingRoleNames(user);
  const orgWide = acting.has('Admin') || acting.has('Management') || acting.has('Viewer');
  const own = new Set<string>([user?.primary_department_id, ...(user?.department_ids ?? [])].filter(Boolean));
  return useQuery({
    queryKey: ['departments'],
    queryFn: () => apiClient.departments.list(),
    select: (list) => (orgWide || own.size === 0 ? list : list.filter((d: any) => own.has(d.id))),
  });
}

/** Department members, for the assignee pickers. A department always narrows the list to its own people;
 * fetchAll=true only lets org-wide users load everyone when no department is chosen. */
export function useUsers(departmentId?: string, fetchAll = false, includeViewers = false) {
  return useQuery({
    queryKey: ['users', departmentId ?? 'all'],
    queryFn: () => apiClient.users.list({ department_id: departmentId, is_active: true }),
    // a Viewer only looks: they are never offered as somebody to give work to, add to a task or thank
    select: (list) => (includeViewers ? list : list.filter((u) => !(u as { roles?: { name: string }[] }).roles?.some((r) => r.name === 'Viewer'))),
    // Always enabled for org-wide users (fetchAll=true); otherwise only when a department is selected.
    enabled: fetchAll || !!departmentId,
  });
}

export function useUpdateComment(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ commentId, body }: { commentId: string; body: string }) =>
      apiClient.comments.edit(commentId, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'comments'] });
      toast.success('Comment updated');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

export function useDeleteComment(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (commentId: string) => apiClient.comments.remove(commentId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'comments'] });
      toast.success('Comment deleted');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

export function usePriorities(departmentId?: string) {
  return useQuery({
    queryKey: ['priorities', departmentId],
    queryFn: () => apiClient.priorities.list(departmentId),
  });
}

export function useWorkflows() {
  return useQuery({ queryKey: ['workflows'], queryFn: () => apiClient.workflows.list() });
}

export function useWorkflowStatuses(workflowId: string | undefined) {
  return useQuery({
    queryKey: ['workflows', workflowId, 'statuses'],
    queryFn: () => apiClient.workflows.statuses(workflowId!),
    enabled: !!workflowId,
  });
}

export function useWorkflowTransitions(workflowId: string | undefined) {
  return useQuery({
    queryKey: ['workflows', workflowId, 'transitions'],
    queryFn: () => apiClient.workflows.transitions(workflowId!),
    enabled: !!workflowId,
  });
}

export function usePersonalDashboard() {
  return useQuery({
    queryKey: ['dashboards', 'personal'],
    queryFn: () => apiClient.dashboards.personal(),
    refetchInterval: DASHBOARD_POLL_MS,
  });
}

// --- Phase 4: employee scorecard + department leaderboard ---

export function useMyScorecard(start: string, end: string) {
  return useQuery({
    queryKey: ['scorecards', 'me', start, end],
    queryFn: () => apiClient.scorecards.me(start, end),
    refetchInterval: SCORE_POLL_MS,
  });
}

export function useUserScorecard(userId: string | undefined, start: string, end: string) {
  return useQuery({
    queryKey: ['scorecards', 'users', userId, start, end],
    queryFn: () => apiClient.scorecards.forUser(userId!, start, end),
    refetchInterval: SCORE_POLL_MS,
    enabled: !!userId,
  });
}

export function useLeaderboard(departmentId: string | undefined, start: string, end: string) {
  return useQuery({
    queryKey: ['scorecards', 'leaderboard', departmentId, start, end],
    queryFn: () => apiClient.scorecards.leaderboard(departmentId!, start, end),
    refetchInterval: SCORE_POLL_MS,
    enabled: !!departmentId,
  });
}

/** The leadership scorecard: managers and heads. A person who is not allowed to see it gets an error, so it is not retried. */
export function useLeadership(start: string, end: string, enabled = true) {
  return useQuery({
    queryKey: ['scorecards', 'leadership', start, end],
    queryFn: () => apiClient.scorecards.leadership(start, end),
    refetchInterval: SCORE_POLL_MS,
    retry: false,
    enabled,
  });
}

export function useScorecardConfig() {
  return useQuery({ queryKey: ['scorecards', 'config'], queryFn: () => apiClient.scorecards.getConfig() });
}


export function useUpdateScorecardConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ weights, settings }: { weights: Parameters<typeof apiClient.scorecards.updateConfig>[0]; settings?: Parameters<typeof apiClient.scorecards.updateConfig>[1] }) => apiClient.scorecards.updateConfig(weights, settings),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['scorecards', 'config'] });
      qc.invalidateQueries({ queryKey: ['scorecards'] });
      toast.success('Scoring saved');
    },
  });
}

// --- v1.1: time tracking, dependencies, approvals ---

export function useTimeLogs(id: string | undefined, opts?: { enabled?: boolean }) {
  return useQuery({ queryKey: ['tasks', id, 'time-logs'], queryFn: () => apiClient.tasks.timeLogs(id!), enabled: !!id && (opts?.enabled ?? true) });
}

export function useAddTimeLog(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ minutes, note, loggedAt, userId }: { minutes: number; note?: string; loggedAt?: string; userId?: string }) =>
      apiClient.tasks.addTimeLog(id, minutes, note, loggedAt, userId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'time-logs'] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'activity'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success('Time logged');
    },
  });
}

/** 30-minute self-edit window + Admin override, enforced server-side (docs/10-OPEN-DECISIONS.md §H3). */
export function useTimeRequests(id: string | undefined) {
  return useQuery({ queryKey: ['tasks', id, 'time-requests'], queryFn: () => apiClient.tasks.timeRequests(id!), enabled: !!id, refetchInterval: 30_000 });
}

export function useRequestTime(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ minutes, note, loggedAt }: { minutes: number; note: string; loggedAt?: string }) =>
      apiClient.tasks.requestTime(id, minutes, note, loggedAt),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id, 'time-requests'] });
      qc.invalidateQueries({ queryKey: ['time-requests', 'pending'] });
      toast.success('Time added to the task');
      qc.invalidateQueries({ queryKey: ['tasks', id] });
    },
  });
}

export function usePendingTimeRequests() {
  return useQuery({ queryKey: ['time-requests', 'pending'], queryFn: () => apiClient.tasks.pendingTimeRequests(), refetchInterval: 30_000 });
}

export function useDecideTimeRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, decision, reviewerNote }: { requestId: string; decision: 'approved' | 'rejected'; reviewerNote?: string }) =>
      apiClient.tasks.decideTimeRequest(requestId, decision, reviewerNote),
    onSuccess: (_r, vars) => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['time-requests'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success(vars.decision === 'approved' ? 'Approved — time added to the task' : 'Request declined');
    },
  });
}

export function useDeleteTimeLog(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (logId: string) => apiClient.tasks.deleteTimeLog(id, logId),
    onSuccess: () => {
      for (const k of [['tasks', id], ['tasks', id, 'time-logs'], ['tasks', id, 'activity'], ['tasks'], ['dashboards']]) qc.invalidateQueries({ queryKey: k });
      toast.success('Time entry deleted');
    },
  });
}

export function useUpdateTimeLog(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ logId, data }: { logId: string; data: { minutes?: number; note?: string; logged_at?: string } }) =>
      apiClient.tasks.updateTimeLog(id, logId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', id] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'time-logs'] });
      qc.invalidateQueries({ queryKey: ['tasks', id, 'activity'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success('Time log updated');
    },
  });
}

export function useApprovalSteps(id: string | undefined) {
  return useQuery({ queryKey: ['tasks', id, 'approval-steps'], queryFn: () => apiClient.tasks.approvalSteps(id!), enabled: !!id });
}

export function useDecideApprovalStep(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ stepId, decision, comment }: { stepId: string; decision: 'approved' | 'rejected'; comment?: string }) =>
      apiClient.approvalSteps.decide(stepId, decision, comment),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', taskId] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'approval-steps'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'activity'] });
      toast.success('Approval decision recorded');
    },
  });
}

/** Manager approve / request-changes on a review-status task with optional reference attachments. */
export function useReviewAction(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      action,
      comment,
      attachments,
      endDate,
    }: {
      action: 'approve' | 'request_changes';
      comment?: string;
      attachments?: { file_name: string; mime_type: string; size_bytes: number; content_base64: string }[];
      endDate?: { new_due_date: string; date_reason: string };
    }) => apiClient.tasks.reviewAction(taskId, action, comment, attachments, endDate),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['tasks', taskId] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'reviews'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'comments'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'activity'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'time-logs'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success(vars.action === 'approve' ? 'Task approved' : 'Changes requested — employee notified');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Fetches formal review records (feedback and reference attachments) for a task. */
export function useTaskReviews(taskId: string | undefined) {
  return useQuery({
    queryKey: ['tasks', taskId, 'reviews'],
    queryFn: () => apiClient.tasks.getReviews(taskId!),
    enabled: !!taskId,
  });
}

/** Allows employee to resubmit their task for review once changes are completed. */
export function useResubmitReview(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (note?: string) => apiClient.tasks.resubmitReview(taskId, note),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', taskId] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'reviews'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'activity'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success('Task resubmitted for manager review');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Employee clock-out — banks active session time and pauses the timer while keeping the task In Progress. */
export function useClockOut(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.tasks.clockOut(taskId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', taskId] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'activity'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'time-logs'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success('Clocked out — session time banked');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Employee clock-in — starts or resumes the live session timer on an In Progress task. */
export function useClockIn(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.tasks.clockIn(taskId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', taskId] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'activity'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId, 'time-logs'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success('Clocked in — timer running');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Archive a task (soft delete via deletedAt) — manager/head/admin only. */
export function useArchiveTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (arg: string | { taskId: string; keepMarks?: boolean }) => (typeof arg === 'string' ? apiClient.tasks.archive(arg) : apiClient.tasks.archive(arg.taskId, arg.keepMarks)),
    onSuccess: (_res, taskId) => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId] });
      qc.invalidateQueries({ queryKey: ['tasks', 'archived'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success('Task archived');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Unarchive a task (restores deletedAt to null). */
export function useUnarchiveTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) => apiClient.tasks.unarchive(taskId),
    onSuccess: (_res, taskId) => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId] });
      qc.invalidateQueries({ queryKey: ['tasks', 'archived'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      toast.success('Task unarchived and restored');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Permanently delete a task from the database — permanent & irreversible. */
export function usePermanentDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (arg: string | { taskId: string; keepMarks?: boolean }) => (typeof arg === 'string' ? apiClient.tasks.permanentDelete(arg) : apiClient.tasks.permanentDelete(arg.taskId, arg.keepMarks)),
    onSuccess: (res, arg) => {
      const taskId = typeof arg === 'string' ? arg : arg.taskId;
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['tasks', taskId] });
      qc.invalidateQueries({ queryKey: ['tasks', 'archived'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      qc.invalidateQueries({ queryKey: ['scorecards'] });
      toast.success(res?.message ?? 'Task deleted');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Query archived tasks (for Settings). */
export function useArchivedTasks(departmentId?: string, query?: string) {
  return useQuery({
    queryKey: ['tasks', 'archived', { departmentId, query }],
    queryFn: () => apiClient.tasks.listArchived({ department_id: departmentId, q: query }),
  });
}

/** Submit an archive or delete request — used by employees. */
export function useCreateTaskActionRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, actionType, reason, keepMarks, finishedOn }: { taskId: string; actionType: 'archive' | 'delete' | 'convert_to_call' | 'finish_date'; reason?: string; keepMarks?: boolean; finishedOn?: string }) =>
      apiClient.tasks.requestAction(taskId, actionType, reason, keepMarks, finishedOn),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['tasks', vars.taskId] });
      qc.invalidateQueries({ queryKey: ['tasks', vars.taskId, 'action-request'] });
      qc.invalidateQueries({ queryKey: ['task-action-requests'] });
      toast.success(vars.actionType === 'convert_to_call' ? 'Request to convert this task to a call sent for approval' : vars.actionType === 'finish_date' ? 'Sent to your manager' : `Request to ${vars.actionType} task submitted to manager`);
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Get current pending action request on a specific task. */
export function useTaskActionRequest(taskId: string | undefined) {
  return useQuery({
    queryKey: ['tasks', taskId, 'action-request'],
    queryFn: () => apiClient.tasks.getActionRequest(taskId!),
    enabled: !!taskId,
  });
}

/** List all pending action requests for manager review. */
export function usePendingActionRequests() {
  return useQuery({
    queryKey: ['task-action-requests', 'pending'],
    queryFn: () => apiClient.tasks.listPendingActionRequests(),
  });
}

/** Approve or reject an action request. */
export function useDecideTaskActionRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ requestId, decision, reviewerNote, actionType, asked }: { requestId: string; decision: 'approved' | 'rejected'; reviewerNote?: string; actionType?: string; asked?: boolean }) => {
      // approving a request to archive: the person who decides chooses whether the marks for the work already done stay
      let keepMarks: boolean | undefined;
      if (decision === 'approved' && (actionType === 'archive' || actionType === 'delete')) {
        const choice = await askRemoveTask({ title: actionType === 'delete' ? 'Approve deleting this task?' : 'Approve archiving this task?', message: `The task is removed as asked. ${asked === undefined ? '' : asked ? 'The person asked to keep their marks.' : 'The person did not ask to keep the marks.'}`, deleting: actionType === 'delete' });
        if (!choice) throw new ApiError(0, 'CANCELLED', 'Cancelled');
        keepMarks = choice === 'keep';
      }
      return apiClient.tasks.decideActionRequest(requestId, decision, reviewerNote, keepMarks);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['tasks', 'archived'] });
      qc.invalidateQueries({ queryKey: ['task-action-requests'] });
      toast.success('Request answered');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Submit a bug report — any authenticated user can file one. Stored in DB, not shown in UI. */
export function useSubmitBugReport() {
  return useMutation({
    mutationFn: ({ description, pageUrl, screenshotBase64 }: { description: string; pageUrl?: string; screenshotBase64?: string }) =>
      apiClient.bugReports.submit(description, pageUrl, screenshotBase64),
    onSuccess: () => {
      toast.success('Bug report submitted. Thank you!');
    },
    onError: (err: Error) => toast.error(err.message),
  });
}


