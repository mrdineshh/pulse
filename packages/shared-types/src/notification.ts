import type { ISODateString } from './common';

export const notificationTypes = [
  'task_assigned',
  'task_reassigned',
  'due_soon',
  'task_overdue',
  'comment_mention',
  'status_changed',
  'sla_breach', // v1.1
  'approval_requested', // v1.1
  'task_on_hold', // Phase 2, docs/10-OPEN-DECISIONS.md §H1 — notifies the task creator
  'effort_budget_exceeded', // Phase 2, §H3 — notifies the assignee when logged hours pass the estimate
  'task_submitted_for_review',
  'review_changes_requested',
  'task_approved',
  'task_action_requested',
  'task_action_decided',
  'time_request', // employee asked a reviewer to add time
  'review_nudge', // employee reminds the reviewer that something is waiting for an answer
  'request_reminder', // "remind them" on any request that is waiting for a higher role
  'task_marks_requested', // marks wait for a manager's decision
  'marks_month_end',      // the month is ending (or has ended) and marks are still waiting for a decision: award them or say why not
  'task_marks_decided', // the manager decided the marks
  'kudos_received', // somebody thanked you
  'time_request_decided',
  'subtask_change_decided', // the manager answered a change request
  'subtask_change_request', // someone asks a manager to change a subtask's owner or dates
  // Phase 3 additions
  'timer_auto_stopped',  // Fired when a runaway session is auto-capped (B2 fix)
  'role_assigned',       // Fired when an admin assigns a new role (role reflection fix)
  'role_revoked',        // Fired when an admin removes a role (role reflection fix)
  'manager_assigned',    // Fired when User.managerId is updated
  'call_change_requested', // an employee asked to change a logged customer call
  'call_change_decided',   // that request was approved / rejected
  'call_details_requested', // a task was converted to a call and the owner should fill in the details
  'past_entry_created',     // a team member recorded a task / subtask / call for dates that have already passed
  'backdate_requested',     // someone asked to add a task / call dated more than two weeks back
  'backdate_decided',       // that request was approved / rejected
  'collab_invited',         // asked to share a task and take a part of it
  'collab_responded',       // an invited person accepted / declined
  'collab_turn',            // the previous collaborator finished: it is your turn
  'announcement',           // a message an admin sent to people
  'clock_in_reminder',      // hours-per-day task is in progress but the timer has not been started today
  'clock_out_reminder',     // the timer is still running in the evening
  'due_today',              // late on the due day: mark it complete, or update the date
  'overtime_requested',     // someone asks their manager to count work done outside working hours
  'overtime_decided',       // the manager approved or declined that request
  'start_task_reminder',    // a task or subtask was created: move it to In Progress on its start date (in the app only, no email)
  'bug_reported',           // a new bug report: admins are told at once, on any day, in the app, on the desktop and by email
  'system_issue',           // the system itself found a serious problem (or a fixed one came back): admins are told at once
  'system_digest',          // the daily summary of system health for admins
  'request_escalated',      // a request waited more than 2 days for the manager: the head is told
  'on_leave_hold',          // work was put on hold because the person is on leave
  'leave_ended',            // the leave is over: resume the held work
  'grace_day',              // the day after the end date: mark it complete today, or it becomes overdue
  'date_extended',          // the owner used their one self-service extension of the end date (told to higher roles, no mail)
  'task_needs_owner',       // a task was given to the team: someone has to take it
  'invite_unanswered',      // a collaboration invitation nobody answered (to the manager)
  'request_taken_over',     // a head decided a request that was waiting for the manager
  'leave_notice',           // somebody told their team they will be on leave
  'task_handover_needed',   // a deactivated person left open tasks: the manager has to hand them on
  'finish_date_claimed',    // someone completed a task late and said when it was really finished
  'team_task_assigned',     // someone on your team was given (or took) a task
  'low_activity_reminder',  // your score is very low: add your tasks and calls
  'missing_details_reminder', // items missing details that hold your score back
  'stale_todo_escalation',  // a task has sat in To Do too long (sent to its owner)
  'stale_review_escalation', // a task has waited for review too long (sent to the reviewer)
  'one_task_reminder',      // you have more than one task in progress: only one can run at a time, put the others on hold
  'day_end_paused',         // your work clock was paused at 6:30 PM: clock in again when the next working day starts
  'work_digest',            // your open work: finish what is running, resume what is on hold
  'review_digest',          // work waiting for your review or decision (managers and above)
  'weekly_summary',         // Friday evening: your own week as a chart, with ideas for next week
  'week_warmup',            // Monday morning: the week ahead
] as const;
export type NotificationType = (typeof notificationTypes)[number];

/**
 * Notifications are grouped so people can switch a whole kind on or off at once. In-app is always on for everyone;
 * "push" is shown to people as a desktop alert.
 */
/**
 * Reminders that exist to keep scores honest. They are always sent, by email and as a desktop alert, and cannot be
 * switched off in Settings.
 */
export const MANDATORY_ALERT_TYPES: NotificationType[] = ['low_activity_reminder', 'missing_details_reminder', 'stale_todo_escalation', 'stale_review_escalation', 'one_task_reminder', 'work_digest', 'review_digest', 'bug_reported', 'marks_month_end'];

export const NOTIFICATION_CATEGORIES: { key: string; label: string; hint: string; types: NotificationType[] }[] = [
  {
    key: 'tasks',
    label: 'Your tasks',
    hint: 'Assignments, due dates, comments, status changes and tasks you share with others',
    types: ['task_assigned', 'task_reassigned', 'due_soon', 'due_today', 'task_overdue', 'comment_mention', 'status_changed', 'task_on_hold', 'collab_invited', 'collab_responded', 'collab_turn', 'team_task_assigned', 'start_task_reminder', 'overtime_decided'],
  },
  {
    key: 'reviews',
    label: 'Reviews & approvals',
    hint: 'Work sent for review, changes asked for, approvals, delete or archive requests, and work left waiting too long on your team',
    types: ['task_submitted_for_review', 'past_entry_created', 'review_nudge', 'request_reminder', 'task_marks_requested', 'marks_month_end', 'task_marks_decided', 'subtask_change_request', 'subtask_change_decided', 'review_changes_requested', 'task_approved', 'approval_requested', 'task_action_requested', 'task_action_decided', 'finish_date_claimed', 'backdate_requested', 'backdate_decided', 'stale_todo_escalation', 'stale_review_escalation', 'review_digest'],
  },
  {
    key: 'time',
    label: 'Time, timers & reminders',
    hint: 'Clock in and out reminders, timers stopped automatically, going over the time estimate, SLA warnings, time requests, and reminders about a low score or missing details',
    types: ['clock_in_reminder', 'clock_out_reminder', 'timer_auto_stopped', 'effort_budget_exceeded', 'sla_breach', 'time_request', 'time_request_decided', 'low_activity_reminder', 'missing_details_reminder', 'one_task_reminder', 'day_end_paused', 'work_digest', 'weekly_summary', 'week_warmup'],
  },
  {
    key: 'calls',
    label: 'Customer calls',
    hint: 'Calls that need your details and change requests on logged calls',
    types: ['call_details_requested', 'call_change_requested', 'call_change_decided'],
  },
  {
    key: 'account',
    label: 'Admin messages & your account',
    hint: 'Messages from your admin, role changes and a new manager',
    types: ['announcement', 'kudos_received', 'role_assigned', 'role_revoked', 'manager_assigned', 'system_issue', 'system_digest'],
  },
];

export function notificationCategoryOf(type: string): string {
  return NOTIFICATION_CATEGORIES.find((c) => (c.types as string[]).includes(type))?.key ?? 'tasks';
}

export const notificationChannels = ['in_app', 'email', 'push', 'slack'] as const;
export type NotificationChannel = (typeof notificationChannels)[number];

export interface Notification {
  id: string;
  user_id: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  channel: NotificationChannel;
  is_read: boolean;
  sent_at: ISODateString | null;
  created_at: ISODateString;
  /** What it says in full, written by the server so every screen shows the same words. */
  title?: string;
  body?: string;
  /** Where it points, an in-app path, or null when there is nowhere to go. */
  link?: string | null;
  category?: string;
  facts?: { label: string; value: string }[];
}

/** Default: task due-soon notification fires this many hours before due_date (05-FEATURES.md §1.5). */
export const DEFAULT_DUE_SOON_HOURS = 24;

/** Per-event, per-channel opt-out (05-FEATURES.md §1.5). Absence of a stored override means enabled. */
export interface NotificationPreference {
  type: NotificationType;
  channel: NotificationChannel;
  enabled: boolean;
}
