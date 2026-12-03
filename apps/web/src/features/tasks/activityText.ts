import { requestReasonText } from './actionRequest';
import { getOrgHolidays, hoursText, momentLabel, workingMinutesBetween } from '@taskapp/shared-types';

/** Turns raw ActivityLogEntry rows into sentences a person can read in the task's audit trail. */

export interface ActivityEntry {
  id: string;
  action: string;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  actor?: { id: string; full_name: string } | null;
}

export interface ActivityLookups {
  statusLabel: (id: string | undefined) => string;
  userName: (id: string | null | undefined) => string;
}

const FIELD_LABELS: Record<string, string> = {
  title: 'title',
  description: 'description',
  priority_id: 'priority',
  due_date: 'due date',
  start_date: 'start date',
  sla_policy_id: 'SLA policy',
};

function fmtMinutes(minutes: number): string {
  if (!Number.isFinite(minutes)) return '';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

function dateOnly(value: unknown): string {
  if (typeof value !== 'string') return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function describeActivity(a: ActivityEntry, lookups: ActivityLookups): string {
  const m = (a.metadata ?? {}) as Record<string, any>;
  switch (a.action) {
    case 'created':
      return 'Created the task';
    case 'field_updated': {
      const parts: string[] = [];
      if (m.start_date) parts.push(`start date ${dateOnly(m.start_date.from)} → ${dateOnly(m.start_date.to)}`);
      if (m.due_date) parts.push(`due date ${dateOnly(m.due_date.from)} → ${dateOnly(m.due_date.to)}`);
      const others = (Array.isArray(m.fields) ? m.fields : [])
        .filter((f: string) => f !== 'start_date' && f !== 'due_date')
        .map((f: string) => FIELD_LABELS[f] ?? f.replace(/_/g, ' '));
      const uniqueOthers = [...new Set<string>(others)];
      if (uniqueOthers.length) parts.push(`updated ${uniqueOthers.join(', ')}`);
      return parts.length ? `Changed ${parts.join('; ')}` : 'Updated the task';
    }
    case 'status_changed': {
      if (m.on_hold) {
        // a pause is always recorded with its reason, and what it is waiting on
        const why = [m.on_hold_reason ? `Reason: ${m.on_hold_reason}` : null, m.on_hold_note ? `Waiting on: ${m.on_hold_note}` : null].filter(Boolean).join(' · ');
        return `Put the task on hold${why ? ` — ${why}` : ''}`;
      }
      if (m.resumed_from_hold) {
        const since = typeof m.held_since === 'string' ? new Date(m.held_since) : null;
        const valid = since && !Number.isNaN(since.getTime());
        // the working time on hold (weekends, holidays and lunch do not count), and the clock time it began
        const waited = valid ? workingMinutesBetween(since!, new Date(a.created_at), getOrgHolidays()) : 0;
        const sinceText = valid ? `on hold since ${momentLabel(since!)} on ${since!.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}${waited > 0 ? `, ${hoursText(waited)} of working time` : ''}` : '';
        return `Resumed from hold${valid ? ` (${sinceText})` : ''} — moved to ${lookups.statusLabel(m.to)}`;
      }
      return `Moved from ${lookups.statusLabel(m.from)} to ${lookups.statusLabel(m.to)}`;
    }
    case 'reassigned':
      return `Reassigned from ${m.from ? lookups.userName(m.from) : 'Unassigned'} to ${m.to ? lookups.userName(m.to) : 'Unassigned'}`;
    case 'time_logged':
      return `Logged ${fmtMinutes(Number(m.minutes))}${m.note ? ` — ${m.note}` : ''}`;
    case 'time_requested':
      return `Requested ${fmtMinutes(Number(m.minutes))} of additional time`;
    case 'time_request_decided':
      return `${m.decision === 'approved' ? 'Approved' : 'Declined'} a time request for ${fmtMinutes(Number(m.minutes))}`;
    case 'overtime_requested':
      return `Asked the manager to count ${fmtMinutes(Number(m.minutes))} of overtime on ${String(m.day ?? '')}`;
    case 'overtime_decided':
      return `${m.decision === 'approved' ? 'Approved' : 'Declined'} overtime for ${String(m.day ?? '')}${m.note ? `: ${String(m.note)}` : ''}`;
    case 'time_log_updated':
      return `Edited a time entry (${fmtMinutes(Number(m.previousMinutes))} → ${fmtMinutes(Number(m.minutes))})`;
    case 'estimate_submitted':
      return `Set effort estimate to ${m.unit === 'days' ? `${Number(m.value) * 8} hours` : `${m.value} hrs/day`}${m.previousValue != null ? ` (was ${m.previousValue})` : ''}`;
    case 'commented':
      return 'Added a comment';
    case 'clocked_in':
      return 'Clocked in';
    case 'clocked_out':
      return 'Clocked out';
    case 'auto_paused':
      return m.note ? String(m.note) : 'Timer auto-paused';
    case 'timer_auto_stopped':
      return 'Timer was stopped automatically (session limit)';
    case 'archived':
      return 'Archived the task';
    case 'unarchived':
      return 'Restored the task from the archive';
    case 'action_requested':
      return `Requested to ${m.actionType === 'convert_to_call' ? 'convert this task to a customer call' : m.actionType === 'finish_date' ? 'count this task as finished on an earlier date' : `${m.actionType} this task`}${m.reason ? ` — “${requestReasonText(String(m.reason))}”` : ''}`;
    case 'converted_to_call':
      return 'Converted this task to a customer call';
    case 'review_approved':
      return `Approved the work${m.comment ? ` — “${m.comment}”` : ''}`;
    case 'review_changes_requested':
      return `Requested changes — “${m.comment ?? ''}”`;
    case 'resubmitted_for_review':
      return 'Resubmitted for review';
    case 'approval_requested':
      return 'Requested approval for a status change';
    case 'approval_decided':
      return `Approval ${m.decision}`;
    case 'dependency_added':
      return 'Added a dependency';
    case 'dependency_removed':
      return 'Removed a dependency';
    case 'attachment_added':
      return `Attached “${m.fileName}”`;
    case 'attachment_removed':
      return `Removed attachment “${m.fileName}”`;
    case 'group_members_added':
      return `Added ${Array.isArray(m.names) && m.names.length ? m.names.join(', ') : 'people'} to the group project`;
    case 'group_member_removed':
      return `Took ${m.name ? String(m.name) : 'someone'} off the group project`;
    case 'collaborators_invited':
      return m.count === 1 ? 'Invited a collaborator' : `Invited ${Number(m.count)} collaborators`;
    case 'collaborator_accepted':
      return 'Accepted a part of the task';
    case 'collaborator_declined':
      return 'Declined a part of the task';
    case 'collaborator_handoff':
      return 'Finished their part and handed the task over';
    case 'collaborator_removed':
      return 'Removed a collaborator';
    case 'overdue_escalated':
      return 'Marked overdue — assignee and manager notified';
    case 'due_soon_notified':
      return 'Due-soon reminder sent';
    case 'sla_escalation':
      return `SLA escalation at ${m.percent_elapsed}% of resolution time`;
    default:
      return a.action.replace(/_/g, ' ');
  }
}
