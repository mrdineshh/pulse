/**
 * Plain-words text for the Access History. The log stores short technical lines ("POST /tasks/:id/transition", "Opened /",
 * "login", status 201); this turns each one into a sentence an admin can read without knowing the app's insides.
 */

const PAGES: [RegExp, string][] = [
  [/^\/$/, 'Home'],
  [/^\/tasks$/, 'All Tasks'],
  [/^\/tasks\/board$/, 'Board'],
  [/^\/tasks\/timeline$/, 'Timeline'],
  [/^\/tasks\/timesheet\/employees$/, 'Employee Timesheet'],
  [/^\/tasks\/timesheet\/employees\/[^/]+$/, "a person's timesheet"],
  [/^\/tasks\/[^/]+\/subtasks$/, "a task's subtasks"],
  [/^\/tasks\/[^/]+(\/[^/]+)?$/, 'a task'],
  [/^\/calls$/, 'Calls'],
  [/^\/notifications$/, 'Notifications'],
  [/^\/monitoring$/, 'Monitoring'],
  [/^\/scorecard$/, 'Scorecard'],
  [/^\/scorecard\/[^/]+$/, "a person's scorecard"],
  [/^\/reports$/, 'Reports'],
  [/^\/reports\/builder$/, 'Report builder'],
  [/^\/reports\/[^/]+(\/edit)?$/, 'a report'],
  [/^\/settings$/, 'Settings'],
  [/^\/admin$/, 'Admin console'],
  [/^\/admin\/departments$/, 'Departments'],
  [/^\/admin\/roles$/, 'Roles and permissions'],
  [/^\/admin\/users$/, 'Users'],
  [/^\/admin\/org-tree$/, 'Org tree'],
  [/^\/admin\/custom-fields$/, 'Custom fields'],
  [/^\/admin\/workflows$/, 'Workflows'],
  [/^\/admin\/priorities$/, 'Priorities and fields'],
  [/^\/admin\/archived-tasks$/, 'Archived tasks'],
  [/^\/admin\/integrations$/, 'Integrations'],
  [/^\/admin\/sla$/, 'SLA policies'],
  [/^\/admin\/holidays$/, 'Holidays'],
  [/^\/admin\/on-hold-reasons$/, 'On-hold reasons'],
  [/^\/admin\/organization(\/.*)?$/, 'Organisation settings'],
  [/^\/admin\/scorecard-weights$/, 'Scorecard rules'],
  [/^\/admin\/notify$/, 'Notify'],
  [/^\/admin\/access-log$/, 'Access History'],
  [/^\/admin\/bug-reports$/, 'Bug reports'],
  [/^\/admin\/system-health(\/.*)?$/, 'System Health'],
  [/^\/login$/, 'the sign-in page'],
];

/** The name of the page behind an address (without the part after "?"), for example "/admin/roles" is "Roles and permissions". */
export function pageName(address: string | null | undefined): string {
  if (!address) return '';
  const [path, query] = address.split('?');
  const clean = path.length > 1 ? path.replace(/\/$/, '') : path;
  for (const [re, name] of PAGES) {
    if (re.test(clean)) {
      if (clean === '/tasks' && query) {
        if (/view=board/.test(query)) return 'All Tasks (board)';
        if (/view=calls/.test(query)) return 'Calls';
      }
      return name;
    }
  }
  return clean;
}

/** What a button or link is, in words. */
const ELEMENT: Record<string, string> = {
  button: 'button', link: 'link', a: 'link', tab: 'tab', menuitem: 'menu item', option: 'choice', switch: 'switch', summary: 'section', checkbox: 'tick box', radio: 'choice', label: 'label',
};

function clickText(action: string, target: string | null, detail: Record<string, unknown> | null): string {
  const raw = (target ?? action.replace(/^Clicked "?/, '').replace(/"$/, '')).trim();
  const element = ELEMENT[String(detail?.element ?? '')] ?? 'button';
  const icon = raw.match(/^([a-z0-9-]+) icon$/i);
  const name = icon ? `${icon[1].replace(/-/g, ' ')} icon` : `"${raw}"`;
  if (detail?.element === 'checkbox' || detail?.element === 'radio') return `${detail.checked ? 'Ticked' : 'Unticked'} ${name}`;
  if (detail?.element === 'switch') return `Switched ${name}${detail.pressed === 'true' ? ' on' : detail.pressed === 'false' ? ' off' : ''}`;
  const to = typeof detail?.to === 'string' ? pageName(detail.to) : '';
  if (to && (detail?.element === 'link' || detail?.element === 'a')) return `Clicked the ${name} link (goes to ${to})`;
  return `Clicked the ${name} ${element}`;
}

/** Known changes sent to the server: [method, route pattern, sentence]. The first match wins. */
const CHANGES: [string, RegExp, string][] = [
  ['POST', /^\/tasks$/, 'Created a task'],
  ['POST', /^\/tasks\/bulk$/, 'Changed several tasks at once'],
  ['PATCH', /^\/tasks\/:id$/, 'Edited a task'],
  ['DELETE', /^\/tasks\/:id$/, 'Deleted a task'],
  ['DELETE', /^\/tasks\/:id\/permanent$/, 'Deleted a task for good'],
  ['POST', /^\/tasks\/:id\/transition$/, 'Moved a task to another status'],
  ['POST', /^\/tasks\/:id\/estimate$/, 'Set or changed the estimate of a task'],
  ['POST', /^\/tasks\/:id\/assign$/, 'Gave a task to someone'],
  ['POST', /^\/tasks\/:id\/comments$/, 'Wrote a work note on a task'],
  ['POST', /^\/tasks\/:id\/time-logs$/, 'Logged time on a task'],
  ['PATCH', /^\/tasks\/:id\/time-logs\/:logId$/, 'Changed a time entry'],
  ['DELETE', /^\/tasks\/:id\/time-logs\/:logId$/, 'Deleted a time entry'],
  ['POST', /^\/tasks\/:id\/clock-in$/, 'Clocked in on a task'],
  ['POST', /^\/tasks\/:id\/clock-out$/, 'Clocked out of a task'],
  ['POST', /^\/tasks\/:id\/archive$/, 'Archived a task'],
  ['POST', /^\/tasks\/:id\/unarchive$/, 'Brought an archived task back'],
  ['POST', /^\/tasks\/:id\/nudge$/, 'Sent a reminder about a task'],
  ['POST', /^\/tasks\/:id\/overtime$/, 'Asked for overtime on a task'],
  ['POST', /^\/tasks\/overtime\/:id\/decide$/, 'Decided an overtime request'],
  ['POST', /^\/tasks\/:id\/marks-decision$/, 'Decided the marks of a task'],
  ['POST', /^\/tasks\/:id\/mark-overdue$/, 'Marked a task overdue'],
  ['PATCH', /^\/tasks\/:id\/outcome$/, 'Corrected how a task finished'],
  ['POST', /^\/tasks\/:id\/review-action$/, 'Answered work sent for review'],
  ['POST', /^\/tasks\/:id\/reviews\/resubmit$/, 'Sent work for review again'],
  ['POST', /^\/tasks\/:id\/time-requests$/, 'Asked for time to be added to a task'],
  ['POST', /^\/tasks\/time-requests\/:id\/decide$/, 'Decided a request for time'],
  ['POST', /^\/tasks\/:id\/action-requests$/, 'Sent a request about a task (archive, delete, back-date or similar)'],
  ['POST', /^\/tasks\/action-requests\/:id\/decide$/, 'Decided a request about a task'],
  ['POST', /^\/tasks\/:id\/change-request$/, 'Asked for a change to a subtask'],
  ['POST', /^\/tasks\/change-requests\/:requestId\/decide$/, 'Decided a change to a subtask'],
  ['POST', /^\/tasks\/:id\/change-type$/, 'Changed what kind of task it is'],
  ['POST', /^\/tasks\/:id\/collaborators$/, 'Invited people to share a task'],
  ['PATCH', /^\/tasks\/:id\/collaborators\/:userId$/, 'Changed what someone does on a shared task'],
  ['DELETE', /^\/tasks\/:id\/collaborators\/:userId$/, 'Removed someone from a shared task'],
  ['POST', /^\/tasks\/:id\/collaborators\/:userId\/nudge$/, 'Reminded a collaborator'],
  ['POST', /^\/tasks\/:id\/collaborators\/respond$/, 'Answered an invitation to share a task'],
  ['POST', /^\/tasks\/:id\/collaborators\/finish-part$/, 'Finished their part of a shared task'],
  ['POST', /^\/tasks\/:id\/approval-steps$/, 'Added an approval step to a task'],
  ['POST', /^\/approval-steps\/:id\/decide$/, 'Decided an approval step'],
  ['PATCH', /^\/comments\/:id$/, 'Edited a work note'],
  ['DELETE', /^\/comments\/:id$/, 'Deleted a work note'],
  ['POST', /^\/calls$/, 'Logged a customer call'],
  ['PATCH', /^\/calls\/:id$/, 'Edited a customer call'],
  ['DELETE', /^\/calls\/:id$/, 'Deleted a customer call'],
  ['POST', /^\/calls\/convert$/, 'Turned a task into a call'],
  ['POST', /^\/calls\/:id\/change-requests$/, 'Asked to change a call'],
  ['POST', /^\/calls\/change-requests\/:requestId\/decide$/, 'Decided a change to a call'],
  ['POST', /^\/calls\/:id\/overtime$/, 'Asked for a call outside working hours to be counted'],
  ['POST', /^\/calls\/overtime\/:requestId\/decide$/, 'Decided an outside-hours call request'],
  ['POST', /^\/leave$/, 'Added leave'],
  ['DELETE', /^\/leave\/:id$/, 'Removed leave'],
  ['POST', /^\/declined-requests\/:kind\/:id\/approve$/, 'Approved a request that had been declined'],
  ['POST', /^\/request-reminders$/, 'Reminded a manager about a waiting request'],
  ['POST', /^\/recognition\/kudos$/, 'Thanked someone'],
  ['POST', /^\/bug-reports$/, 'Reported a bug'],
  ['PATCH', /^\/bug-reports\/:id\/resolve$/, 'Marked a bug report as resolved'],
  ['PATCH', /^\/notifications\/:id\/read$/, 'Marked a notification as read'],
  ['PATCH', /^\/notifications\/:id\/clear$/, 'Cleared a notification'],
  ['PATCH', /^\/notifications\/read-all$/, 'Marked every notification as read'],
  ['PATCH', /^\/notifications\/clear-all$/, 'Cleared every notification'],
  ['POST', /^\/notifications\/broadcast$/, 'Sent a notice to people'],
  ['POST', /^\/notifications\/web-push\/(subscribe|unsubscribe|test)$/, 'Changed desktop alerts on this computer'],
  ['PUT', /^\/(auth|me)\/notification-preferences$/, 'Changed notification settings'],
  ['PATCH', /^\/(auth|me)$/, 'Changed their own profile'],
  ['PATCH', /^\/(auth|me)\/active-role$/, 'Switched the role they are viewing as'],
  ['PATCH', /^\/(auth|me)\/department$/, 'Switched department'],
  ['POST', /^\/(auth|me)\/onboarded$/, 'Finished the first-time welcome'],
  ['POST', /^\/(auth|me)\/(push-token|notification-preferences\/push-token)$/, 'Registered this device for alerts'],
  ['POST', /^\/(auth|me)\/avatar$/, 'Changed their profile picture'],
  ['DELETE', /^\/(auth|me)\/avatar$/, 'Removed their profile picture'],
  ['POST', /^\/whats-new\/seen$/, 'Closed the What is new notice'],
  ['POST', /^\/assistant\/chat$/, 'Asked the assistant a question'],
  ['POST', /^\/users$/, 'Invited a new user'],
  ['PATCH', /^\/users\/:id$/, 'Changed a user'],
  ['DELETE', /^\/users\/:id$/, 'Deactivated a user'],
  ['DELETE', /^\/users\/:id\/permanent$/, 'Deleted a user for good'],
  ['POST', /^\/users\/:id\/roles$/, 'Gave a user a role'],
  ['DELETE', /^\/users\/:id\/roles\/:roleId$/, 'Took a role away from a user'],
  ['POST', /^\/roles$/, 'Created a role'],
  ['PATCH', /^\/roles\/:id$/, 'Changed a role'],
  ['DELETE', /^\/roles\/:id$/, 'Deleted a role'],
  ['POST', /^\/departments$/, 'Created a department'],
  ['PATCH', /^\/departments\/:id$/, 'Changed a department'],
  ['DELETE', /^\/departments\/:id$/, 'Deleted a department'],
  ['POST', /^\/workflows$/, 'Created a workflow'],
  ['PATCH', /^\/workflows\/:id$/, 'Changed a workflow'],
  ['POST', /^\/workflows\/:id\/statuses$/, 'Added a status to a workflow'],
  ['PATCH', /^\/statuses\/:id$/, 'Changed a status'],
  ['DELETE', /^\/statuses\/:id$/, 'Deleted a status'],
  ['POST', /^\/workflows\/:id\/transitions$/, 'Added a move between statuses'],
  ['PATCH', /^\/transitions\/:id$/, 'Changed a move between statuses'],
  ['DELETE', /^\/transitions\/:id$/, 'Deleted a move between statuses'],
  ['POST', /^\/priorities$/, 'Created a priority'],
  ['PATCH', /^\/priorities\/:id$/, 'Changed a priority'],
  ['DELETE', /^\/priorities\/:id$/, 'Deleted a priority'],
  ['POST', /^\/custom-fields$/, 'Created a custom field'],
  ['PATCH', /^\/custom-fields\/:id$/, 'Changed a custom field'],
  ['DELETE', /^\/custom-fields\/:id$/, 'Deleted a custom field'],
  ['POST', /^\/on-hold-reasons$/, 'Added an on-hold reason'],
  ['PATCH', /^\/on-hold-reasons\/:id$/, 'Changed an on-hold reason'],
  ['DELETE', /^\/on-hold-reasons\/:id$/, 'Deleted an on-hold reason'],
  ['POST', /^\/sla-policies$/, 'Created an SLA policy'],
  ['PATCH', /^\/sla-policies\/:id$/, 'Changed an SLA policy'],
  ['DELETE', /^\/sla-policies\/:id$/, 'Deleted an SLA policy'],
  ['POST', /^\/holiday-calendars(\/sync)?$/, 'Added or refreshed a holiday calendar'],
  ['DELETE', /^\/holiday-calendars\/:id$/, 'Deleted a holiday calendar'],
  ['POST', /^\/holiday-calendars\/:id\/holidays(\/bulk)?$/, 'Added holidays'],
  ['DELETE', /^\/holiday-calendars\/:id\/holidays\/:holidayId$/, 'Deleted a holiday'],
  ['PATCH', /^\/organization-settings$/, 'Changed the organisation settings'],
  ['PATCH', /^\/scorecards\/config$/, 'Changed the scorecard rules'],
  ['PUT', /^\/integration-settings\/:key$/, 'Changed an integration setting'],
  ['POST', /^\/integration-settings\/:key\/test$/, 'Tested an integration'],
  ['POST', /^\/reports$/, 'Saved a report'],
  ['PATCH', /^\/reports\/:id$/, 'Changed a report'],
  ['DELETE', /^\/reports\/:id$/, 'Deleted a report'],
  ['POST', /^\/reports\/preview(\/export)?$/, 'Previewed or downloaded a report'],
  ['POST', /^\/system-health\/checks\/run$/, 'Ran the system checks'],
  ['POST', /^\/system-health\/digest\/send$/, 'Sent the system health summary'],
  ['PATCH', /^\/system-health\/issues\/:id\/status$/, 'Changed the status of a system problem'],
  ['POST', /^\/system-health\/issues\/:id\/analyze$/, 'Asked the assistant to explain a system problem'],
  ['POST', /^\/system-health\/aliases$/, 'Taught the assistant a name'],
  ['DELETE', /^\/system-health\/aliases\/:id$/, 'Removed a name the assistant had learned'],
  ['POST', /^\/system-health\/assistant\/log\/:id\/(review|teach)$/, 'Reviewed an assistant answer'],
  ['POST', /^\/system-health\/client-errors$/, 'A screen error was recorded automatically'],
  ['POST', /^\/mail-actions\/(complete|extend)$/, 'Used a button in an email'],
];

const VERB: Record<string, string> = { POST: 'Added or sent', PUT: 'Changed', PATCH: 'Changed', DELETE: 'Deleted' };

/** A change sent to the server, in words. Stored as "POST /tasks/:id/transition". */
export function changeText(action: string, method?: string | null): string {
  const m = action.match(/^(POST|PUT|PATCH|DELETE)\s+(\S+)/);
  const verb = (m?.[1] ?? method ?? '').toUpperCase();
  const route = (m?.[2] ?? action).split('?')[0];
  for (const [v, re, text] of CHANGES) if (v === verb && re.test(route)) return text;
  const thing = route.split('/').filter((p) => p && !p.startsWith(':'))[0]?.replace(/-/g, ' ') ?? 'something';
  return `${VERB[verb] ?? 'Changed'}: ${thing}`;
}

/** What the server answered, in words. */
export function resultText(status: number | null | undefined): { text: string; ok: boolean } | null {
  if (!status) return null;
  if (status < 400) return { text: 'Done', ok: true };
  const why: Record<number, string> = { 400: 'Not accepted (something was missing or wrong)', 401: 'Not signed in', 403: 'Not allowed for this person', 404: 'Not found', 409: 'Clashed with another change', 413: 'Too large', 422: 'Not accepted (something was missing or wrong)', 429: 'Too many tries' };
  return { text: status >= 500 ? 'Failed: a problem on the server' : `Failed: ${why[status] ?? 'refused'}`, ok: false };
}

export interface ActivityRow {
  kind: string;
  action: string;
  path: string | null;
  target: string | null;
  method: string | null;
  status: number | null;
  detail: Record<string, unknown> | null;
}

/** The sentence for one row of the log. */
export function whatHappened(r: ActivityRow): string {
  switch (r.kind) {
    case 'page': {
      const name = pageName(r.path ?? r.action.replace(/^Opened /, ''));
      const filters = r.path?.includes('?') && !/^a /.test(name) ? ' (with filters or a chosen view)' : '';
      return `Opened ${/^(a |the )/.test(name) ? name : `the ${name} page`}${filters}`;
    }
    case 'click':
      return clickText(r.action, r.target, r.detail);
    case 'api':
      return changeText(r.action, r.method);
    case 'auth': {
      if (r.action === 'login') return 'Signed in';
      if (r.action === 'logout') return 'Signed out';
      return r.action.replace(/^./, (c) => c.toUpperCase());
    }
    default:
      return r.action;
  }
}

/** How a person signed in, when the log knows ("with Google", "with the test sign-in"). */
export function signInHow(detail: Record<string, unknown> | null): string {
  const p = String(detail?.provider ?? '');
  return p === 'google' ? 'with Google' : p === 'dev' ? 'with the test sign-in' : p ? `with ${p}` : '';
}
