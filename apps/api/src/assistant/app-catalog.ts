/**
 * Everything in Pulse the assistant can read, in plain words. The assistant calls these through the app's own API with the signed-in person's
 * own login, so what comes back (or is refused) is exactly what that person could open in the app: the catalog widens what the assistant can
 * reach, never what a person is allowed to see. Only reads (GET) are listed. Add a line here when a new page or list is added to the app.
 */
export interface CatalogEntry {
  /** The API path, with :name for a value taken from an earlier answer (an id). */
  path: string;
  /** The part of the app it belongs to, as people say it. */
  area: string;
  /** What it returns, in plain words (this is what the assistant searches). */
  what: string;
  /** The filters it accepts, name and meaning. */
  params?: string;
  /** Extra words people use for it. */
  also?: string;
}

export const APP_CATALOG: CatalogEntry[] = [
  // ---- people and access
  { path: '/users', area: 'People', what: 'Every person with their department, status, manager and roles.', params: 'department_id, is_active (true or false)', also: 'employees staff team members headcount directory who works here' },
  { path: '/users/:id', area: 'People', what: 'One person in full: department, manager, roles, status, work location, last sign-in.', also: 'profile details of a person' },
  { path: '/users/:id/access', area: 'People', what: 'What one person may do: the roles they hold in each department, extra permissions given or taken away, grants, and whether they are suspended.', also: 'permissions roles access rights suspension' },
  { path: '/roles', area: 'Roles', what: 'All roles (Employee, Manager, Head, Management, Admin and any others) with how many people hold each.', also: 'role list permissions groups' },
  { path: '/roles/:id', area: 'Roles', what: 'One role with the permissions it gives.', also: 'what can a role do' },
  { path: '/permissions', area: 'Roles', what: 'Every permission that exists and what it means.', also: 'permission keys' },
  { path: '/departments', area: 'Departments', what: 'All departments with their heads, number of people and settings.', also: 'teams org structure who leads' },
  { path: '/access-log', area: 'Access', what: 'The history of changes to roles and access: who gave or removed what and when.', params: 'page, limit', also: 'who changed roles recently role changes access history permission changes who gave admin' },
  { path: '/audit/activity', area: 'Access', what: 'Every page opened, change made and sign-in, with date, time and person.', params: 'user_id, kind, from, to (YYYY-MM-DD), q (text), path, errors_only (true), page, limit', also: 'audit trail who did what when logins sign ins activity history errors failed requests' },
  { path: '/audit/people', area: 'Access', what: 'People who appear in the activity history, for choosing whose to look at.', also: 'audit people' },

  // ---- how Pulse is set up
  { path: '/workflows', area: 'Setup', what: 'The workflows (sets of task statuses) and which departments use them.', also: 'statuses process stages' },
  { path: '/workflows/:id/statuses', area: 'Setup', what: 'The statuses of one workflow in order, and which count as in progress, review, hold or done.', also: 'task statuses stages' },
  { path: '/workflows/:id/transitions', area: 'Setup', what: 'Which status can move to which in one workflow, and which moves need approval.', also: 'allowed moves approval gates' },
  { path: '/priorities', area: 'Setup', what: 'The priority levels and their colours.', also: 'urgent high medium low' },
  { path: '/custom-fields', area: 'Setup', what: 'The extra fields added to tasks.', also: 'custom fields extra fields' },
  { path: '/sla-policies', area: 'Setup', what: 'Response and resolution time targets by priority.', params: 'department_id, include_inactive (true)', also: 'sla policy targets service levels' },
  { path: '/sla-policies/summary', area: 'Setup', what: 'How tasks are doing against their time targets: on track, at risk, breached.', also: 'sla breaches at risk' },
  { path: '/on-hold-reasons', area: 'Setup', what: 'The reasons a task may be put on hold.', also: 'hold reasons' },
  { path: '/holiday-calendars', area: 'Setup', what: 'The holiday calendars, one per work location.', also: 'holidays calendars locations' },
  { path: '/holiday-calendars/org', area: 'Setup', what: 'The company holidays that apply to the whole organisation, with dates.', also: 'public holidays days off' },
  { path: '/organization-settings', area: 'Setup', what: 'Organisation profile, time zone, working hours and other company settings.', also: 'company settings timezone working hours' },
  { path: '/scorecards/config', area: 'Scoring', what: 'The live scoring rules: marks per task, the share earned day by day, bonuses, late credit, penalties, group and subtask rules, and how each department is scored.', also: 'scoring rules weights how marks work settings' },
  { path: '/scorecards/gaps', area: 'Scoring', what: 'Work whose result cannot be scored properly and why (the owner asks for the correction on the task).', also: 'scoring problems data quality' },

  // ---- scores and timesheets
  { path: '/scorecards/me', area: 'Scoring', what: 'The signed-in person\'s own scorecard for a period.', params: 'start, end (full date and time, for example 2026-11-01T00:00:00.000Z) both required', also: 'my score marks' },
  { path: '/scorecards/users/:userId', area: 'Scoring', what: 'One person\'s scorecard for a period.', params: 'start, end (full date and time, for example 2026-11-01T00:00:00.000Z) both required', also: 'score of a person' },
  { path: '/scorecards/leaderboard', area: 'Scoring', what: 'The ranking of a department for a period.', params: 'department_id required, start, end (full date and time, for example 2026-11-01T00:00:00.000Z) both required', also: 'ranking top performers' },
  { path: '/scorecards/leadership', area: 'Scoring', what: 'How managers and heads are scored.', params: 'start, end (full date and time, for example 2026-11-01T00:00:00.000Z) both required', also: 'manager scorecard head score' },
  { path: '/timesheet/users/:userId', area: 'Timesheet', what: 'One person\'s hours day by day with tasks and calls for a period.', params: 'from, to (YYYY-MM-DD) both required', also: 'hours worked timesheet' },
  { path: '/tasks/timesheet', area: 'Timesheet', what: 'The team timesheet: hours per person for a period.', params: 'from, to (YYYY-MM-DD), department_id, user_id', also: 'team hours employee timesheet' },
  { path: '/tasks/timesheet/employee/:userId', area: 'Timesheet', what: 'One employee\'s timesheet detail for a period.', params: 'from, to', also: 'employee hours' },
  { path: '/recognition/:userId', area: 'Scoring', what: 'Badges, on-time streak and thanks received by one person.', also: 'kudos badges streak appreciation' },
  { path: '/dashboards/personal', area: 'Home', what: 'The Home page numbers of the signed-in person: tasks, progress, week plan.', also: 'home dashboard my overview' },
  { path: '/dashboards/department', area: 'Home', what: 'A department dashboard: task counts and progress.', params: 'department_id', also: 'department overview' },
  { path: '/dashboards/team', area: 'Home', what: 'A team dashboard for managers: who has what.', also: 'team overview dashboard' },
  { path: '/dashboards/review-queue', area: 'Home', what: 'Work waiting for the signed-in person to review.', also: 'review queue waiting for review approvals' },

  // ---- tasks
  { path: '/tasks', area: 'Tasks', what: 'A list of tasks with owner, status, priority, dates and department.', params: 'stage (todo, in_progress, in_review, blocked, on_hold, done, cancelled), assignee_id, department_id, priority_id, overdue (true), due_this_week (true), q (text), include_subtasks (true), date_field (due, start, created, completed) with date_from and date_to, sort, limit, cursor', also: 'all tasks search find task' },
  { path: '/tasks/stage-counts', area: 'Tasks', what: 'How many tasks are in each stage (To do, In Progress, In Review, Blocked, On Hold, Completed, Cancelled, Overdue).', params: 'same filters as the task list', also: 'task counts by status' },
  { path: '/tasks/archived', area: 'Tasks', what: 'Archived tasks that can be restored.', also: 'archived deleted tasks restore' },
  { path: '/tasks/:id', area: 'Tasks', what: 'One task in full: description, dates, owner, status, estimate, subtasks, custom fields.', also: 'task details' },
  { path: '/tasks/:id/activity', area: 'Tasks', what: 'Everything that happened on one task, in order.', also: 'task history log changes' },
  { path: '/tasks/:id/comments', area: 'Tasks', what: 'The comments and work notes on one task.', also: 'notes discussion' },
  { path: '/tasks/:id/time-logs', area: 'Tasks', what: 'Every time entry on one task: who, when, how long.', also: 'hours logged on a task' },
  { path: '/tasks/:id/collaborators', area: 'Tasks', what: 'Who a task is shared with.', also: 'shared with people on a task' },
  { path: '/tasks/:id/attachments', area: 'Tasks', what: 'The files attached to a task (names and sizes).', also: 'files documents uploads' },
  { path: '/tasks/:id/reviews', area: 'Tasks', what: 'Review rounds of a task: who reviewed, the decision and the message.', also: 'review history approved sent back' },
  { path: '/tasks/:id/approval-steps', area: 'Tasks', what: 'The approval steps a task must pass.', also: 'approvals needed' },
  { path: '/tasks/:id/marks-tracker', area: 'Tasks', what: 'What a task is worth and what has been earned on it so far, per person.', also: 'marks earned on a task' },
  { path: '/tasks/:id/overtime', area: 'Tasks', what: 'Overtime requested on one task and how each request ended.', also: 'extra hours' },
  { path: '/tasks/:id/time-requests', area: 'Tasks', what: 'Requests for more time on one task and their answers.', also: 'extension requests' },
  { path: '/tasks/:id/action-request', area: 'Tasks', what: 'A pending request to archive or delete one task.', also: 'delete request archive request' },
  { path: '/tasks/collaborator-invites', area: 'Tasks', what: 'Invitations to work on someone else\'s task that are waiting for an answer.', also: 'collaboration invites' },
  { path: '/tasks/change-requests/pending', area: 'Requests', what: 'Requests to change a task\'s dates or owner that are waiting for a decision.', also: 'date change requests owner change' },
  { path: '/tasks/marks-approvals/pending', area: 'Requests', what: 'Marks waiting for a manager\'s decision.', also: 'marks approval pending' },
  { path: '/tasks/time-requests/pending', area: 'Requests', what: 'Requests for more time waiting for a decision.', also: 'extension requests pending' },
  { path: '/tasks/action-requests/pending', area: 'Requests', what: 'Requests to archive or delete tasks waiting for a decision.', also: 'delete requests pending' },
  { path: '/tasks/overtime/pending', area: 'Requests', what: 'Overtime requests on tasks waiting for a decision.', also: 'overtime approvals' },
  { path: '/request-reminders/mine', area: 'Requests', what: 'Everything the signed-in person sent that is still waiting, with how long it has waited.', also: 'my pending requests' },
  { path: '/declined-requests', area: 'Requests', what: 'Requests that were declined, with the reason.', also: 'rejected requests history' },

  // ---- customer calls
  { path: '/calls', area: 'Calls', what: 'The customer calls logged: customer, date, minutes, who made it, what happened.', params: 'owner_id, department_id, from, to (YYYY-MM-DD), pending_details (true), q', also: 'customer calls list' },
  { path: '/calls/summary', area: 'Calls', what: 'Call totals and who made how many.', params: 'owner_id, department_id, from, to', also: 'calls made totals' },
  { path: '/calls/:id', area: 'Calls', what: 'One call in full.', also: 'call details' },
  { path: '/calls/change-requests/pending', area: 'Calls', what: 'Requests to change a logged call that are waiting.', also: 'call change requests' },
  { path: '/calls/overtime/pending', area: 'Calls', what: 'Overtime requests on calls waiting for a decision.', also: 'call overtime' },
  { path: '/calls/:id/overtime', area: 'Calls', what: 'Overtime requested on one call.', also: 'call overtime history' },

  // ---- leave, notices, reports
  { path: '/leave/mine', area: 'Leave', what: 'The signed-in person\'s leave: upcoming and past.', also: 'my leave days off holiday taken' },
  { path: '/notifications', area: 'Notifications', what: 'The signed-in person\'s notifications.', params: 'unread (true)', also: 'bell alerts messages' },
  { path: '/me/notification-preferences', area: 'Notifications', what: 'Which notifications and emails the signed-in person has switched on or off.', also: 'notification settings email preferences' },
  { path: '/whats-new', area: 'Pulse', what: 'The features guide: everything Pulse can do.', also: 'all features release notes' },
  { path: '/reports', area: 'Reports', what: 'The saved reports the person may open.', also: 'report list saved reports' },
  { path: '/reports/:id', area: 'Reports', what: 'One saved report\'s definition: what it measures and how it is grouped.', also: 'report definition' },
  { path: '/reports/:id/run', area: 'Reports', what: 'Runs a saved report and returns its numbers.', also: 'report results data numbers' },
  { path: '/report-metrics', area: 'Reports', what: 'Every measure a report can use.', also: 'report builder metrics fields' },
  { path: '/reports/:reportId/schedules', area: 'Reports', what: 'When a saved report is emailed and to whom.', also: 'scheduled reports emails' },
  { path: '/bug-reports', area: 'Admin', what: 'Bug reports people sent, with who and when (screenshots are left out).', also: 'reported bugs problems' },
  { path: '/system-health/overview', area: 'System health', what: 'How the system itself is doing: open problems, self-checks, speed.', also: 'errors monitoring status' },
  { path: '/system-health/issues', area: 'System health', what: 'Problems found by the monitoring, grouped, with how serious and how many people.', params: 'status (open, fixed, ignored, all), severity, source, q, days, page', also: 'errors bugs issues' },
  { path: '/system-health/checks', area: 'System health', what: 'The self-checks and their history.', also: 'health checks' },
  { path: '/system-health/performance', area: 'System health', what: 'How fast and reliable the server is, by page.', params: 'hours', also: 'slow pages speed' },
  { path: '/system-health/assistant/log', area: 'System health', what: 'Every question put to the assistant, how it went and why a no was given.', params: 'outcome, flagged (true), q, page', also: 'assistant conversations declined answers' },
];

/** The path as a pattern: /tasks/:id becomes /tasks/<anything without a slash>. */
function toPattern(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+')}$`);
}
const PATTERNS = APP_CATALOG.map((e) => ({ entry: e, re: toPattern(e.path) }));

/** The catalog line a concrete path belongs to, or null when it is not a listed read. */
export function entryFor(path: string): CatalogEntry | null {
  // fixed paths win over :id ones (/tasks/stage-counts is not task "stage-counts")
  const hits = PATTERNS.filter((p) => p.re.test(path));
  if (!hits.length) return null;
  return hits.sort((a, b) => (a.entry.path.match(/:/g)?.length ?? 0) - (b.entry.path.match(/:/g)?.length ?? 0))[0].entry;
}

/** Paths that must never be reached through the assistant, however they are asked for. */
const FORBIDDEN = /(\.\.|\/\/|%2e|%2f|\\|\?|#|\s|\/export|\/download|\/file|\/serve|\/integration|\/internal|\/mail-actions|\/web-push|\/push|\/auth\/(?!notification-preferences$)|\/token|\/secret)/i;

export interface PathCheck {
  ok: boolean;
  error?: string;
  entry?: CatalogEntry;
}

/** Is this a read the assistant may make? Only a path listed in the catalog, and nothing that could escape it. */
export function checkPath(path: unknown): PathCheck {
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 200) return { ok: false, error: 'Give a path that starts with / (for example /departments).' };
  const clean = path.replace(/^\/api\/v1/, '').replace(/\/+$/, '') || '/';
  if (FORBIDDEN.test(clean)) return { ok: false, error: 'That path is not one the assistant may read.' };
  const entry = entryFor(clean);
  if (!entry) return { ok: false, error: 'That is not a known page of data. Search for the right one with the app data finder.' };
  return { ok: true, entry };
}

/** The words of a question matched against the catalog, best first (every word that appears anywhere counts). */
export function searchCatalog(text: string, limit = 8): CatalogEntry[] {
  const words = (text ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter((w) => w.length > 2 && !STOP.has(w));
  if (!words.length) return APP_CATALOG.slice(0, limit);
  const scored = APP_CATALOG.map((e) => {
    const hay = `${e.area} ${e.what} ${e.also ?? ''} ${e.path}`.toLowerCase();
    let score = 0;
    for (const w of words) {
      const stem = w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w;
      if (hay.includes(w)) score += 2;
      else if (stem.length > 3 && hay.includes(stem)) score += 1;
    }
    return { e, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.e);
}
const STOP = new Set(['the', 'and', 'for', 'what', 'who', 'how', 'many', 'much', 'show', 'give', 'tell', 'about', 'with', 'from', 'that', 'this', 'are', 'there', 'any', 'all', 'list', 'get', 'see', 'can', 'does', 'have', 'has', 'was', 'were', 'last', 'this', 'when', 'where']);

/** Removes anything that must never reach the model or an answer, and keeps the size sensible. */
const SECRET_KEY = /(password|passwd|secret|token|api[_-]?key|authorization|encrypted|screenshot|base64|push[_-]?token|refresh)/i;
export function redact(value: unknown, depth = 0, budget = { left: 14_000, cut: false }): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string') {
      if (value.startsWith('data:')) return '[file omitted]';
      const out = value.length > 400 ? `${value.slice(0, 397)}...` : value;
      budget.left -= out.length;
      return out;
    }
    budget.left -= 8;
    return value;
  }
  if (depth > 5) return '[too deep]';
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value.slice(0, 60)) {
      if (budget.left <= 0) { budget.cut = true; break; }
      out.push(redact(item, depth + 1, budget));
    }
    if (value.length > out.length) { budget.cut = true; out.push(`[${value.length - out.length} more not shown]`); }
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(k)) continue;
    if (/^(avatar_url|avatarUrl)$/.test(k)) continue;
    if (budget.left <= 0) { budget.cut = true; break; }
    out[k] = redact(v, depth + 1, budget);
    budget.left -= k.length;
  }
  return out;
}
