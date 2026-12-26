import { EffortUnit } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
  ArrayMaxSize,
} from 'class-validator';

export class PastHoursDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsNumber()
  hours!: number;
}

export class CreateTaskDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @IsUUID()
  department_id!: string;

  @IsOptional()
  @IsUUID()
  workflow_id?: string;

  @IsOptional()
  @IsUUID()
  priority_id?: string;

  @IsOptional()
  @IsUUID()
  assignee_id?: string | null;

  /** Anyone: invite people to share this task and take turns on it. They join once they accept. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  collaborator_ids?: string[];

  /** Working days of each invited person's own part (by user id). Missing: as many as the task itself. */
  @IsOptional()
  @IsObject()
  part_days?: Record<string, number>;

  /** What the task's owner will do (their own part), when collaborators are invited at creation. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  my_part?: string;

  /** Two or more people: a group project (one task they all work on together). There is no practical limit. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  assignee_ids?: string[];

  @IsOptional()
  @IsUUID()
  parent_task_id?: string | null;

  /** Both dates are already over and the work is done: save it as Completed straight away. */
  @IsOptional()
  @IsBoolean()
  already_completed?: boolean;

  /** An hours-a-day task that starts on a past day: the hours worked on each past working day, so those days count at once. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(31)
  @ValidateNested({ each: true })
  @Type(() => PastHoursDto)
  past_hours?: PastHoursDto[];

  @IsOptional()
  @IsDateString()
  due_date?: string | null;

  @IsOptional()
  @IsDateString()
  start_date?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0.25)
  estimate_value?: number | null;

  @IsOptional()
  @IsIn(['hours', 'days'])
  estimate_unit?: EffortUnit | null;

  /** Half a day of work on a single day (days-based, worth half a day). 'morning' or 'afternoon' says which half; 'half' leaves it open. */
  @IsOptional()
  @IsIn(['half', 'morning', 'afternoon'])
  day_portion?: 'half' | 'morning' | 'afternoon' | null;

  @IsOptional()
  @IsObject()
  custom_field_values?: Record<string, unknown>;





  @IsOptional()
  @IsUUID()
  sla_policy_id?: string | null;
}

export class UpdateTaskDto {
  /** Why the end date changed (shown in the task's end-date note). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  date_reason?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @IsOptional()
  @IsUUID()
  priority_id?: string;

  @IsOptional()
  @IsUUID()
  assignee_id?: string | null;

  @IsOptional()
  @IsDateString()
  due_date?: string | null;

  @IsOptional()
  @IsDateString()
  start_date?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0.25)
  estimate_value?: number | null;

  @IsOptional()
  @IsIn(['hours', 'days'])
  estimate_unit?: EffortUnit | null;

  @IsOptional()
  @IsObject()
  custom_field_values?: Record<string, unknown>;

  @IsOptional()
  @IsUUID()
  sla_policy_id?: string | null;

  /** Admin only: put this task inside another task as a subtask, or null to take it out again. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  parent_task_id?: string | null;




}

export class AssignTaskDto {
  @IsOptional()
  @IsUUID()
  assignee_id!: string | null;

  /** Needed when the task is already past its end date: the new owner gets new dates, so they are never marked late for time before they had it. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'new_due_date must be YYYY-MM-DD' })
  new_due_date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  date_reason?: string;
}

export class TransitionTaskDto {
  @IsUUID()
  to_status_id!: string;

  /** Reopening a finished task, or sending an overdue task back to To Do, needs a new end date and the reason. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'new_due_date must be YYYY-MM-DD' })
  new_due_date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  date_reason?: string;

  /** When a finished task is reopened because the work was not right (the owner's marks are then reduced for rework). */
  @IsOptional()
  @IsBoolean()
  is_rework?: boolean;

  // Required only when the target WorkflowStatus has requires_hold_reason=true
  // — validated in the service, not here, since that's
  // conditional on the target status rather than a fixed rule.
  @IsOptional()
  @IsUUID()
  on_hold_reason_id?: string;

  /** Who or what the task is waiting on (shown on the task and in reminders). */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  on_hold_note?: string;

  /** Completing a task late: the day the work was really finished (YYYY-MM-DD). Reviewers are told. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'finished_on must be YYYY-MM-DD' })
  finished_on?: string;

  /** With finished_on: the time it was finished, HH:MM (24 hour, the organization's time). */
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'finished_time must be HH:MM' })
  finished_time?: string;

  /** Completed outside working hours: the person says it was finished just now. */
  @IsOptional()
  @IsBoolean()
  finished_now?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  finish_note?: string;
}

export class SubmitEstimateDto {
  @IsNumber()
  @Min(0.01)
  value!: number;

  @IsIn(['hours', 'days'])
  unit!: 'hours' | 'days';
}

export class UpdateTimeLogDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  minutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsOptional()
  @IsDateString()
  logged_at?: string;
}

export class CreateCommentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  body!: string;
}

export class TaskListQueryDto {
  /** Every task that was live in this month (planned, worked, finished or still open then), all in one answer. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/, { message: 'month must be YYYY-MM' })
  month?: string;

  @IsOptional()
  @IsUUID()
  department_id?: string;

  // One stage or several (a comma-separated list): the list filter lets people pick more than one.
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsUUID('all', { each: true })
  status_id?: string[];

  // A single UUID (the common case) or a comma-separated list — the latter powers the "whole
  // team" drill-down links (an earlier owner decision: a manager's aggregate Overdue/Over
  // budget count links to every direct report at once, not one person). Always normalized to
  // an array so TasksService only has one shape to handle.
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsUUID('all', { each: true })
  assignee_id?: string[];

  // One priority or several (a comma-separated list).
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsUUID('all', { each: true })
  priority_id?: string[];

  @IsOptional()
  @IsUUID()
  parent_task_id?: string;

  @IsOptional()
  @IsString()
  q?: string;

  /** One stage of the workflow: todo, in_progress, in_review, blocked, on_hold, done or cancelled. Filtered by the server, over every task, not only the ones already loaded. */
  @IsOptional()
  @IsIn(['todo', 'in_progress', 'in_review', 'blocked', 'on_hold', 'done', 'cancelled'])
  stage?: 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'on_hold' | 'done' | 'cancelled';

  // Drill-down filters — same business-day-overdue / logged-vs-
  // estimated-budget definitions the team dashboard's stat counts already use, so clicking a
  // dashboard's "Overdue: N" number and landing here shows exactly N tasks, not an
  // approximation. Both computed in-memory (not a DB predicate — the accessor's holiday
  // calendar is per-assignee), so combining either with cursor pagination is out of scope for
  // now; see TasksService.list().
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  overdue?: boolean;

  /** With a search: also list matching subtasks (each is marked with the main task it belongs to). */
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  include_subtasks?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  over_budget?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  due_this_week?: boolean;

  // Date filter: keep tasks whose chosen date falls on or between two calendar days (YYYY-MM-DD, inclusive;
  // either end may be left out for "since" / "until").
  @IsOptional()
  @IsIn(['due', 'start', 'created', 'completed'])
  date_field?: 'due' | 'start' | 'created' | 'completed';

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date_from must be YYYY-MM-DD' })
  date_from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date_to must be YYYY-MM-DD' })
  date_to?: string;

  @IsOptional()
  @IsString()
  sort?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;

  @IsOptional()
  @IsString()
  cursor?: string;
}

export class CreateTimeLogDto {
  @IsInt()
  @Min(1)
  minutes!: number;

  /** Whose time it is: the owner or a collaborator of the task. Left out, it is the owner's (or your own when you work on the task). */
  @IsOptional()
  @IsUUID()
  user_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsDateString()
  logged_at?: string;
}

export class BulkTaskActionDto {
  @IsUUID('all', { each: true })
  ids!: string[];

  @IsIn(['reassign', 'transition', 'archive', 'delete'])
  action!: 'reassign' | 'transition' | 'archive' | 'delete';

  /** Required when action === 'reassign' — the assignee UUID to set (or null to unassign). */
  @IsOptional()
  @IsUUID()
  assignee_id?: string | null;

  /** Required when action === 'transition' — the target WorkflowStatus UUID. */
  @IsOptional()
  @IsUUID()
  status_id?: string;

  /** Outside working hours, marking several tasks Completed asks when they were finished (see TransitionTaskDto). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'finished_on must be YYYY-MM-DD' })
  finished_on?: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'finished_time must be HH:MM' })
  finished_time?: string;

  @IsOptional()
  @IsBoolean()
  finished_now?: boolean;
}

export class ReviewAttachmentItemDto {
  @IsString()
  @MaxLength(255)
  file_name!: string;

  @IsString()
  mime_type!: string;

  @IsInt()
  @Min(1)
  size_bytes!: number;

  @IsString()
  content_base64!: string;
}

/**
 * Manager review action — approve moves the task to done, request_changes moves it back
 * to the first todo-category status. A comment is mandatory for request_changes so the
 * employee understands what to fix; optional (but encouraged) for approve.
 * Can attach reference files (mockups, screenshots, PDFs).
 */
export class ReviewActionDto {
  @IsIn(['approve', 'request_changes'])
  action!: 'approve' | 'request_changes';

  /** Sending an overdue task back needs new dates: the person is not to blame that the review took long. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'new_due_date must be YYYY-MM-DD' })
  new_due_date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  date_reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  comment?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReviewAttachmentItemDto)
  attachments?: ReviewAttachmentItemDto[];
}

export class ResubmitReviewDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class CreateTaskActionRequestDto {
  @IsIn(['archive', 'delete', 'convert_to_call', 'finish_date'])
  action_type!: 'archive' | 'delete' | 'convert_to_call' | 'finish_date';

  /** Finish date: the day the work was really finished (YYYY-MM-DD). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'finished_on must be YYYY-MM-DD' })
  finished_on?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;

  /** Archive or delete: the person asking says whether the marks for the work already done should stay. */
  @IsOptional()
  keep_marks?: boolean;
}

export class DecideTaskActionRequestDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reviewer_note?: string;

  /** Approving an archive request: keep the marks for the work already done. */
  @IsOptional()
  keep_marks?: boolean;
}


export class CreateTimeRequestDto {
  @IsInt()
  @Min(1)
  minutes!: number;

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note!: string;

  @IsOptional()
  @IsDateString()
  logged_at?: string;
}

export class CreateOvertimeRequestDto {
  /** The day the work was done, YYYY-MM-DD. */
  @IsString()
  @MaxLength(10)
  day!: string;

  /** Hours worked, in minutes. Left out for a day-based task claimed only for weekend or holiday days: each such day counts as a whole day. */
  @IsOptional()
  @IsInt()
  @Min(1)
  minutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  end_day?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  proof?: string;
}

export class DecideOvertimeDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reviewer_note?: string;
}

export class DecideTimeRequestDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reviewer_note?: string;
}

/** A manager's decision on the marks of a task that was finished without work or entered for past dates. */
export class DecideMarksDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/** Admin correction of a task's outcome: when it really finished, and how much time it really took. */
export class AdjustTaskOutcomeDto {
  /** YYYY-MM-DD the work really finished (the "days used" follow it). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'completed_on must be YYYY-MM-DD' })
  completed_on?: string;

  /** Group project: whose total time is being corrected. */
  @IsOptional()
  @IsUUID()
  user_id?: string;

  /** The real total time spent, in minutes. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60 * 24 * 90)
  total_minutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class AddMembersDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  user_ids!: string[];
}

export class AddCollaboratorsDto {
  /** Working days of each invited person's own part (by user id). */
  @IsOptional()
  @IsObject()
  part_days?: Record<string, number>;

  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  user_ids!: string[];

  /** The owner's own part, set at the same time (optional). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  my_part?: string;

  /** A note for the invited people about the part you would like them to do (applied to everyone in this call). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  part_note?: string;
}

export class RespondCollaboratorDto {
  @IsBoolean()
  accept!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  part_description?: string;
}

export class UpdateCollaboratorPartDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  part_description?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'planned_start must be YYYY-MM-DD' })
  planned_start?: string | null;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'planned_end must be YYYY-MM-DD' })
  planned_end?: string | null;
}

export class FinishPartDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  part_description?: string;

  /** Outside working hours the last part asks when the task was finished (see TransitionTaskDto). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'finished_on must be YYYY-MM-DD' })
  finished_on?: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'finished_time must be HH:MM' })
  finished_time?: string;

  @IsOptional()
  @IsBoolean()
  finished_now?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  finish_note?: string;
}
