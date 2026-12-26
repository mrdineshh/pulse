import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { TasksService } from './tasks.service';
import { CollaboratorsService } from './collaborators.service';
import { ScorecardsService } from '../scorecards/scorecards.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import {
  AssignTaskDto,
  BulkTaskActionDto,
  CreateCommentDto,
  CreateTaskDto,
  CreateTimeLogDto,
  CreateTimeRequestDto,
  CreateOvertimeRequestDto,
  DecideOvertimeDto,
  DecideTimeRequestDto,
  DecideMarksDto,
  ReviewActionDto,
  SubmitEstimateDto,
  TaskListQueryDto,
  TransitionTaskDto,
  FinishPartDto,
  UpdateTaskDto,
  UpdateTimeLogDto,
  CreateTaskActionRequestDto,
  DecideTaskActionRequestDto,
  ResubmitReviewDto,
  AdjustTaskOutcomeDto,
  AddCollaboratorsDto,
  AddMembersDto,
  RespondCollaboratorDto,
  UpdateCollaboratorPartDto,
} from './dto/task.dto';

@ApiTags('tasks')
@Controller('tasks')
export class TasksController {
  constructor(
    private readonly tasks: TasksService,
    private readonly collaborators: CollaboratorsService,
    private readonly scorecards: ScorecardsService,
  ) {}

  @Get()
  @RequirePermission('task.view')
  list(@CurrentUser() user: AccessTokenPayload, @Query() query: TaskListQueryDto) {
    return this.tasks.list(user, query);
  }

  /** How many tasks are in each stage under the list's filters, over every task (not only the loaded page). */
  @Get('stage-counts')
  @RequirePermission('task.view')
  stageCounts(@CurrentUser() user: AccessTokenPayload, @Query() query: TaskListQueryDto) {
    return this.tasks.stageCounts(user, query);
  }

  /**
   * Timesheet — aggregated time-log summary per task. Employees see only their own tasks;
   * managers/admins see all tasks, optionally filtered by department, user, or date range.
   * Used by the Timeline page Timesheet tab.
   */
  @Get('timesheet')
  @RequirePermission('task.view')
  timesheet(
    @CurrentUser() user: AccessTokenPayload,
    @Query('department_id') departmentId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('user_id') userId?: string,
    @Query('team') team?: string,
  ) {
    return this.tasks.listAllTimeLogs(user, { department_id: departmentId, from, to, user_id: userId, team: team === '1' });
  }

  /**
   * Per-employee timesheet detail — all tasks + expanded time-log entries for a single user.
   * Employees can only access their own ID; managers/admins can access any user.
   * Route must be declared before /:id so NestJS doesn't confuse the prefix.
   */
  @Get('timesheet/employee/:userId')
  @RequirePermission('task.view')
  employeeTimesheetDetail(
    @CurrentUser() user: AccessTokenPayload,
    @Param('userId') targetUserId: string,
    @Query('department_id') departmentId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.tasks.employeeTimesheetDetail(user, targetUserId, { department_id: departmentId, from, to });
  }

  @Post()
  @RequirePermission('task.create')
  async create(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateTaskDto) {
    const task = await this.tasks.create(user, dto);
    // People invited while creating the task: the owner's part is set and the invitations go out.
    if (dto.collaborator_ids?.length && task?.id) {
      await this.collaborators.add(user, task.id, dto.collaborator_ids, dto.my_part, undefined, dto.part_days);
      return this.tasks.get(user, task.id);
    }
    return task;
  }

  // ── collaborators (people sharing one task, in turns) ───────────────────────

  /** Invitations waiting for the signed-in person to accept. */
  @Get('collaborator-invites')
  @RequirePermission('task.view')
  myInvites(@CurrentUser() user: AccessTokenPayload) {
    return this.collaborators.myInvites(user);
  }

  @Get(':id/collaborators')
  @RequirePermission('task.view')
  listCollaborators(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.collaborators.list(user, id);
  }

  @Post(':id/collaborators')
  @RequirePermission('task.view')
  addCollaborators(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: AddCollaboratorsDto) {
    const partFor = dto.part_note ? Object.fromEntries(dto.user_ids.map((u) => [u, dto.part_note!])) : undefined;
    return this.collaborators.add(user, id, dto.user_ids, dto.my_part, partFor, dto.part_days);
  }

  /** Puts people on a group project (or makes the task one). Added directly, with no invitation. */
  @Post(':id/members')
  @RequirePermission('task.view')
  addMembers(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: AddMembersDto) {
    return this.collaborators.addMembers(user, id, dto.user_ids);
  }

  @Post(':id/collaborators/respond')
  @RequirePermission('task.view')
  respondToInvite(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: RespondCollaboratorDto) {
    return this.collaborators.respond(user, id, dto.accept, dto.part_description);
  }

  @Post(':id/collaborators/finish-part')
  @RequirePermission('task.view')
  finishPart(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body?: FinishPartDto) {
    return this.collaborators.finishPart(user, id, body ?? {});
  }

  @Patch(':id/collaborators/:userId')
  @RequirePermission('task.view')
  updatePart(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Param('userId') userId: string, @Body() dto: UpdateCollaboratorPartDto) {
    return this.collaborators.updatePart(user, id, userId, dto);
  }

  @Post(':id/collaborators/:userId/nudge')
  @RequirePermission('task.view')
  nudgeCollaborator(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Param('userId') userId: string) {
    return this.collaborators.nudge(user, id, userId);
  }

  @Delete(':id/collaborators/:userId')
  @RequirePermission('task.view')
  removeCollaborator(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Param('userId') userId: string) {
    return this.collaborators.remove(user, id, userId);
  }

  /** Admin only: correct when a task really finished and how much time it really took (fixes the days / hours used). */
  @Patch(':id/outcome')
  adjustOutcome(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: AdjustTaskOutcomeDto) {
    return this.tasks.adjustOutcome(user, id, dto);
  }

  /**
   * Bulk action (plan §1.3) — processes reassign/transition/archive on multiple task IDs.
   * Each task is individually checked for RBAC + department scope inside the service, so
   * partial-success responses are possible. Route order matters: NestJS matches `/bulk`
   * before `/:id` since this route is declared first.
   */
  @Post('bulk')
  @RequirePermission('task.edit')
  bulk(@CurrentUser() user: AccessTokenPayload, @Body() dto: BulkTaskActionDto) {
    return this.tasks.bulkAction(user, dto.ids, dto.action, {
      assignee_id: dto.assignee_id,
      status_id: dto.status_id,
      finished_on: dto.finished_on,
      finished_time: dto.finished_time,
      finished_now: dto.finished_now,
    });
  }

  @Get('archived')
  @RequirePermission('task.view')
  listArchived(
    @CurrentUser() user: AccessTokenPayload,
    @Query('department_id') departmentId?: string,
    @Query('q') query?: string,
  ) {
    return this.tasks.listArchived(user, departmentId, query);
  }

  @Get('change-requests/pending')
  @RequirePermission('task.view')
  listChangeRequests(@CurrentUser() user: AccessTokenPayload) {
    return this.tasks.listChangeRequests(user);
  }

  @Post('change-requests/:requestId/decide')
  @RequirePermission('task.view')
  decideChangeRequest(@CurrentUser() user: AccessTokenPayload, @Param('requestId') requestId: string, @Body() body: { decision: 'approved' | 'rejected'; note?: string; extra_marks?: boolean }) {
    if (body?.decision !== 'approved' && body?.decision !== 'rejected') throw new BadRequestException('decision must be "approved" or "rejected".');
    return this.tasks.decideChangeRequest(user, requestId, body.decision, body.note, body.extra_marks);
  }

  /** What a task would be worth, for the create form: "worth up to X marks" (nothing is saved). */
  @Get('marks-worth')
  @RequirePermission('task.view')
  async marksWorth(
    @CurrentUser() user: AccessTokenPayload,
    @Query('department_id') departmentId: string,
    @Query('unit') unit?: string,
    @Query('value') value?: string,
    @Query('start') start?: string,
    @Query('due') due?: string,
    @Query('priority_id') priorityId?: string,
    @Query('assignee_id') assigneeId?: string,
    @Query('group') group?: string,
  ) {
    if (!departmentId || !/^[0-9a-f-]{36}$/i.test(departmentId)) throw new BadRequestException('department_id is required');
    if (priorityId && !/^[0-9a-f-]{36}$/i.test(priorityId)) throw new BadRequestException('priority_id is not valid');
    const priority = priorityId ? await this.tasks.priorityKeyLabel(priorityId) : null;
    return this.scorecards.taskWorth({
      departmentId,
      estimateUnit: unit === 'hours' || unit === 'days' ? unit : null,
      estimateValue: value ? Number(value) : null,
      startDate: start ? new Date(`${start.slice(0, 10)}T00:00:00Z`) : null,
      dueDate: due ? new Date(`${due.slice(0, 10)}T00:00:00Z`) : null,
      priority,
      // a manager (or higher) giving it to somebody else: that is what makes the priority count
      assignedByHigher: !!assigneeId && assigneeId !== user.sub && this.tasks.canGiveWork(user, departmentId),
      group: group === 'true',
    });
  }

  @Get(':id/marks-tracker')
  @RequirePermission('task.view')
  async marksTracker(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    const task = await this.tasks.get(user, id); // same access as opening the task
    const row = await this.tasks.trackerRow(id);
    if (!row || !task) return null;
    // marks are personal: only the people on the task, and managers and above, see what it is worth and has earned
    const onTask = row.assigneeId === user.sub || row.createdById === user.sub || row.collaborators.some((c) => c.userId === user.sub);
    if (!onTask && !this.tasks.canGiveWork(user, row.departmentId)) return null;
    return this.scorecards.taskTracker(row as never);
  }

  @Get('marks-approvals/pending')
  @RequirePermission('task.view')
  listPendingMarks(@CurrentUser() user: AccessTokenPayload) {
    return this.tasks.listPendingMarks(user);
  }

  @Post(':id/marks-decision')
  @RequirePermission('task.edit')
  decideMarks(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: DecideMarksDto) {
    return this.tasks.decideMarks(user, id, dto);
  }

  @Get('time-requests/pending')
  @RequirePermission('task.view')
  listPendingTimeRequests(@CurrentUser() user: AccessTokenPayload) {
    return this.tasks.listPendingTimeRequests(user);
  }

  @Post('time-requests/:id/decide')
  @RequirePermission('task.edit')
  decideTimeRequest(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: DecideTimeRequestDto) {
    return this.tasks.decideTimeRequest(user, id, dto.decision, dto.reviewer_note);
  }

  @Get('action-requests/pending')
  @RequirePermission('task.view')
  listPendingActionRequests(@CurrentUser() user: AccessTokenPayload) {
    return this.tasks.listPendingActionRequests(user);
  }

  @Post('action-requests/:id/decide')
  @RequirePermission('task.delete')
  decideActionRequest(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: DecideTaskActionRequestDto,
  ) {
    return this.tasks.decideActionRequest(user, id, dto.decision, dto.reviewer_note, typeof dto.keep_marks === 'boolean' ? dto.keep_marks : undefined);
  }

  @Get(':id')
  @RequirePermission('task.view')
  get(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Query('parent') parent?: string) {
    return this.tasks.get(user, id, parent);
  }

  @Patch(':id')
  @RequirePermission('task.edit')
  update(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: UpdateTaskDto) {
    return this.tasks.update(user, id, dto);
  }

  @Delete(':id')
  @RequirePermission('task.delete')
  remove(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.remove(user, id);
  }

  @Post(':id/archive')
  @RequirePermission('task.edit')
  archive(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body?: { keep_marks?: boolean }) {
    return this.tasks.archive(user, id, { keepMarks: body?.keep_marks === true });
  }

  @Post(':id/unarchive')
  @RequirePermission('task.edit')
  unarchive(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.unarchive(user, id);
  }

  @Delete(':id/permanent')
  @RequirePermission('task.delete')
  permanentDelete(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Query('keep_marks') keepMarks?: string) {
    return this.tasks.permanentDelete(user, id, keepMarks === 'true');
  }

  @Post(':id/action-requests')
  @RequirePermission('task.edit')
  requestAction(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: CreateTaskActionRequestDto,
  ) {
    return this.tasks.requestAction(user, id, dto.action_type, dto.reason, dto.keep_marks === true, dto.finished_on);
  }

  @Get(':id/action-request')
  @RequirePermission('task.view')
  getActionRequest(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.getActionRequestForTask(user, id);
  }

  @Post(':id/assign')
  @RequirePermission('task.assign')
  assign(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: AssignTaskDto) {
    return this.tasks.assign(user, id, dto.assignee_id ?? null, { new_due_date: dto.new_due_date, date_reason: dto.date_reason });
  }

  @Post(':id/transition')
  @RequirePermission('task.edit')
  transition(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: TransitionTaskDto) {
    // Permission is per-transition (WorkflowTransition.required_permission), checked in the service —
    // no single @RequirePermission fits here, per 03-RBAC-AUTH.md §2.3.
    return this.tasks.transition(user, id, dto.to_status_id, dto.on_hold_reason_id, dto.on_hold_note, { finishedOn: dto.finished_on, finishedTime: dto.finished_time, finishedNow: dto.finished_now, finishNote: dto.finish_note, ask: true }, { new_due_date: dto.new_due_date, date_reason: dto.date_reason, is_rework: dto.is_rework });
  }

  /** Effort estimation — self-service by the assignee, own
   * permission gate lives inside the service (assignee-only, or task.override_locked_edits). */
  @Post(':id/estimate')
  @RequirePermission('task.edit')
  submitEstimate(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: SubmitEstimateDto) {
    return this.tasks.submitEstimate(user, id, dto.value, dto.unit);
  }

  /** Reminds whoever has to answer (review, approval, or a request) that something is waiting. In-app and desktop only, never email. */
  /** A manager marks a past entry (work recorded for dates that were already over) overdue, because the entry is not valid. */
  @Post(':id/mark-overdue')
  @RequirePermission('task.edit')
  markOverdue(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body: { note?: string }) {
    return this.tasks.markOverdue(user, id, body?.note);
  }

  @Post(':id/nudge')
  @RequirePermission('task.view')
  nudge(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body: { note?: string }) {
    return this.tasks.nudgeReviewers(user, id, body?.note);
  }

  /** Asks a manager or Admin to change a subtask's owner or dates. In-app and desktop only. */
  @Post(':id/change-request')
  @RequirePermission('task.view')
  changeRequest(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body: { note?: string; start_date?: string; due_date?: string; assignee_id?: string; proposed_unit?: 'days' | 'hours'; proposed_hours?: number }) {
    return this.tasks.requestSubtaskChange(user, id, body ?? {});
  }

  /** A manager or Admin measures a task (usually a subtask) in days or in hours a day straight away. */
  @Post(':id/change-type')
  @RequirePermission('task.view')
  changeType(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body: { unit?: 'days' | 'hours'; hours_per_day?: number }) {
    return this.tasks.changeTypeDirect(user, id, body?.unit, body?.hours_per_day);
  }

  @Get(':id/activity')
  @RequirePermission('task.view')
  activity(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.activity(user, id);
  }

  @Get(':id/comments')
  @RequirePermission('task.view')
  listComments(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.listComments(user, id);
  }

  @Post(':id/comments')
  @RequirePermission('task.comment')
  addComment(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: CreateCommentDto) {
    return this.tasks.addComment(user, id, dto.body);
  }

  // --- v1.1: Time tracking (docs/04-API-SPEC.md §5 v1.1 additions) ---

  @Get(':id/time-logs')
  @RequirePermission('task.view')
  listTimeLogs(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.listTimeLogs(user, id);
  }

  @Post(':id/time-logs')
  @RequirePermission('task.edit')
  addTimeLog(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: CreateTimeLogDto) {
    return this.tasks.addTimeLog(user, id, dto.minutes, dto.note, dto.logged_at, dto.user_id);
  }

  // Declared before ':id' routes so "overtime" is not read as an id.
  @Get('overtime/pending')
  @RequirePermission('task.view')
  pendingOvertime(@CurrentUser() user: AccessTokenPayload) {
    return this.tasks.pendingOvertime(user);
  }

  @Get(':id/overtime')
  @RequirePermission('task.view')
  listOvertime(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.listOvertime(user, id);
  }

  @Post(':id/overtime')
  @RequirePermission('task.edit')
  requestOvertime(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: CreateOvertimeRequestDto) {
    return this.tasks.requestOvertime(user, id, dto);
  }

  @Post('overtime/:id/decide')
  @RequirePermission('task.edit')
  decideOvertime(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: DecideOvertimeDto) {
    return this.tasks.decideOvertime(user, id, dto.decision, dto.reviewer_note);
  }

  @Get(':id/time-requests')
  @RequirePermission('task.view')
  listTimeRequests(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.listTimeRequests(user, id);
  }

  @Post(':id/time-requests')
  @RequirePermission('task.edit')
  requestTimeLog(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: CreateTimeRequestDto) {
    return this.tasks.requestTimeLog(user, id, dto.minutes, dto.note, dto.logged_at);
  }

  /** 30-minute self-edit window + Admin override — enforced in the service. */
  @Patch(':id/time-logs/:logId')
  @RequirePermission('task.edit')
  updateTimeLog(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Param('logId') logId: string,
    @Body() dto: UpdateTimeLogDto,
  ) {
    return this.tasks.updateTimeLog(user, id, logId, { minutes: dto.minutes, note: dto.note, loggedAt: dto.logged_at });
  }

  /** Admin only: remove a wrong time entry. */
  @Delete(':id/time-logs/:logId')
  @RequirePermission('task.edit')
  deleteTimeLog(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Param('logId') logId: string) {
    return this.tasks.deleteTimeLog(user, id, logId);
  }

  // --- v1.1: Approval workflows ---

  @Get(':id/approval-steps')
  @RequirePermission('task.view')
  listApprovalSteps(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.listApprovalSteps(user, id);
  }

  @Post(':id/approval-steps')
  @RequirePermission('task.edit')
  submitForApproval(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: TransitionTaskDto) {
    // Equivalent to attempting the guarded transition directly — transition() already creates
    // the ApprovalStep when the target WorkflowTransition has requires_approval set.
    return this.tasks.transition(user, id, dto.to_status_id);
  }

  /**
   * Manager review decision — approve (→ done) or request_changes (→ to-do), with optional reference attachments.
   * Gate is enforced in TasksService.reviewAction() (manager-or-above check).
   */
  @Post(':id/review-action')
  @RequirePermission('task.edit')
  reviewAction(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: ReviewActionDto,
  ) {
    return this.tasks.reviewAction(user, id, dto.action, dto.comment, dto.attachments, { new_due_date: dto.new_due_date, date_reason: dto.date_reason });
  }

  @Get(':id/reviews')
  @RequirePermission('task.view')
  getReviews(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.getReviews(user, id);
  }

  @Post(':id/reviews/resubmit')
  @RequirePermission('task.edit')
  resubmitReview(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: ResubmitReviewDto,
  ) {
    return this.tasks.resubmitReview(user, id, dto.note);
  }

  /**
   * Employee clock-out — banks the active session time and stops the timer without
   * changing status (task stays In Progress). Idempotent when timer is already stopped.
   * The timer auto-restarts when the employee moves the task back into In Progress.
   */
  @Post(':id/clock-out')
  @RequirePermission('task.edit')
  clockOut(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.clockOut(user, id);
  }

  /**
   * Employee clock-in — starts or resumes the live session timer on an In Progress task.
   * Idempotent when the timer is already running.
   */
  @Post(':id/clock-in')
  @RequirePermission('task.edit')
  clockIn(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tasks.clockIn(user, id);
  }

}
