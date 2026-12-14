import { appConfirm, recentlyConfirmed, takeYes, type ConfirmOptions } from '../components/ConfirmHost';

/**
 * Pulse asks before it does anything big: something that changes access, rules, settings or scores for other people, or that cannot be
 * undone, and before every delete. This is the one list of those actions. It sits in front of every change the app sends to the server, so a new button or page
 * is covered without anybody having to remember. A pop-up that a page already showed for the same click is not shown twice.
 */
type Body = Record<string, unknown> | undefined;
interface Rule {
  method: string | string[];
  path: RegExp;
  ask: (body: Body, path: string) => ConfirmOptions | null;
}

const n = (v: unknown) => (Array.isArray(v) ? v.length : 0);
const named = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? `“${v.trim()}”` : fallback);
const warn = (title: string, message: string, confirmLabel = 'Yes, continue'): ConfirmOptions => ({ title, message, confirmLabel, variant: 'warning' });
const danger = (title: string, message: string, confirmLabel = 'Yes, do it'): ConfirmOptions => ({ title, message, confirmLabel, variant: 'danger' });

const RULES: Rule[] = [
  // ── roles and access ──
  { method: 'PATCH', path: /^\/roles\/[^/]+$/, ask: (b) => warn('Change this role?', `This changes what everyone who holds the role may do, straight away${n(b?.permission_keys) ? ` (${n(b?.permission_keys)} permissions ticked)` : ''}.`, 'Save the role') },
  { method: 'DELETE', path: /^\/roles\/[^/]+$/, ask: () => danger('Delete this role?', 'People who hold it lose the access it gives. This cannot be undone.', 'Delete the role') },
  { method: 'POST', path: /^\/roles$/, ask: (b) => warn(`Create the role ${named(b?.name, '')}?`, 'It starts with no permissions. You choose what it may do next.', 'Create the role') },
  { method: 'POST', path: /^\/users\/[^/]+\/roles$/, ask: () => warn('Give this person the role?', 'They get its access straight away and are told by email.', 'Give the role') },
  { method: 'DELETE', path: /^\/users\/[^/]+\/roles\/[^/]+/, ask: () => danger('Remove this role from the person?', 'They lose what it allows straight away (for example approving work or seeing a team) and are told by email.', 'Remove the role') },
  { method: ['PUT', 'DELETE'], path: /^\/users\/[^/]+\/departments\//, ask: () => warn('Change this person\'s departments?', 'Which tasks, calls and scores they can see and appear in changes straight away.') },
  { method: 'PUT', path: /^\/users\/[^/]+\/primary-department$/, ask: () => warn('Change the main department?', 'Their scorecard, leaderboard and reminders move to the new department.') },
  { method: ['PUT', 'DELETE'], path: /^\/users\/[^/]+\/head\//, ask: () => warn('Change who heads the department?', 'The head approves work, receives reminders and sees the whole department. This changes for everyone in it.') },
  { method: ['PUT', 'DELETE'], path: /^\/users\/[^/]+\/permission-overrides/, ask: () => warn('Change this person\'s permissions?', 'It applies only to them and overrides what their roles give.') },
  { method: 'POST', path: /^\/users\/[^/]+\/restore-access$/, ask: () => warn('Restore this person\'s access?', 'They can sign in and use Pulse again straight away.', 'Restore access') },
  { method: 'PATCH', path: /^\/users\/[^/]+$/, ask: (b) => (b && ('manager_id' in b || 'primary_department_id' in b || 'is_active' in b || 'work_country' in b || 'work_state' in b || 'email' in b) ? warn('Save changes to this person?', 'Their manager, department, region or status changes for everyone who works with them, and it moves who approves their work and which holidays apply.') : null) },
  { method: 'POST', path: /^\/users$/, ask: () => warn('Add this person?', 'They can sign in with their work email as soon as they are added.', 'Add the person') },

  // ── the organisation and the rules the app runs on ──
  { method: 'POST', path: /^\/departments$/, ask: (b) => warn(`Create the department ${named(b?.name, '')}?`, 'It appears for everyone in lists and filters.', 'Create it') },
  { method: 'PATCH', path: /^\/departments\/[^/]+$/, ask: (b) => warn('Change this department?', b && 'is_active' in b ? 'Switching a department on or off changes who sees its tasks, calls and scores.' : 'Its name changes everywhere it is shown.') },
  { method: 'PATCH', path: /^\/organization-settings$/, ask: () => warn('Save the organisation settings?', 'The name and the time zone change for everyone. The time zone moves every due date, reminder and the hours emails are sent.', 'Save the settings') },
  { method: 'POST', path: /^\/holiday-calendars\/sync$/, ask: () => warn('Update the holidays from the live calendar?', 'Working days, due dates, overdue work and scores change for people in the regions that are updated.', 'Update holidays') },
  { method: 'DELETE', path: /^\/holiday-calendars\/[^/]+\/holidays\//, ask: () => danger('Remove this holiday?', 'Working days, due dates, overdue work and scores change for everyone in that region.', 'Remove it') },
  { method: 'DELETE', path: /^\/holiday-calendars\//, ask: () => danger('Delete this holiday calendar?', 'All its holidays go with it, and due dates and scores change for everyone in that region. This cannot be undone.', 'Delete it') },
  { method: 'DELETE', path: /^\/users\/[^/]+\/access-grants\//, ask: () => danger('Remove this extra access?', 'The person loses it straight away.', 'Remove it') },
  { method: 'DELETE', path: /^\/leave\//, ask: () => danger('Cancel this leave?', 'It is removed and your team no longer sees it.', 'Cancel the leave') },
  { method: 'POST', path: /^\/holiday-calendars/, ask: () => warn('Change the holiday calendar?', 'Working days, due dates, overdue work and scores change for everyone in that region.') },
  { method: ['POST', 'PATCH'], path: /^\/priorities/, ask: () => warn('Save this priority?', 'It changes for every task and everyone who picks priorities.') },
  { method: 'DELETE', path: /^\/priorities\//, ask: () => danger('Delete this priority?', 'Tasks that use it are moved to the default priority. This cannot be undone.', 'Delete it') },
  { method: ['POST', 'PATCH'], path: /^\/custom-fields/, ask: () => warn('Save this extra field?', 'It changes the task form for everyone.') },
  { method: 'DELETE', path: /^\/custom-fields\//, ask: () => danger('Delete this extra field?', 'The values people filled in for it are lost. This cannot be undone.', 'Delete it') },
  { method: ['POST', 'PATCH'], path: /^\/(workflows|statuses|transitions)/, ask: () => warn('Change the workflow?', 'The stages a task moves through, and the moves allowed, change for everyone straight away.') },
  { method: 'DELETE', path: /^\/(statuses|transitions)\//, ask: () => danger('Remove this stage or move?', 'Tasks and the way work moves change for everyone. This cannot be undone.', 'Remove it') },
  { method: ['POST', 'PATCH'], path: /^\/sla-policies/, ask: () => warn('Save this time-to-solve rule?', 'Reminders and warnings for the tasks it covers change for everyone.') },
  { method: ['POST', 'PATCH'], path: /^\/on-hold-reasons/, ask: () => warn('Change the on-hold reasons?', 'The list of reasons people choose from changes for everyone.') },
  { method: 'PUT', path: /^\/integration-settings\//, ask: () => warn('Change how Pulse connects?', 'This changes how email is sent for everyone. If it is wrong, nobody gets any email.', 'Save the connection') },
  { method: 'PATCH', path: /^\/scorecards\/config$/, ask: () => warn('Save the scoring rules?', 'Every score, in every month from the first, is worked out again with the new rules, and everyone sees the change.', 'Save the scoring') },

  // ── things that go to people or become final ──
  { method: 'POST', path: /^\/notifications\/broadcast$/, ask: (b) => warn('Send this message?', b?.everyone ? 'It goes to every person in Pulse.' : 'It goes to the people you chose.', 'Send the message') },
  { method: 'POST', path: /^\/declined-requests\/[^/]+\/[^/]+\/approve$/, ask: () => warn('Approve this request after all?', 'It was declined before. Approving it makes the change and tells the person.', 'Approve it') },
  { method: 'POST', path: /^\/tasks\/[^/]+\/marks-decision$/, ask: (b) => (b?.decision === 'rejected' ? danger('Refuse the marks?', 'No marks are given for this work and the person is told. Only an admin can change a refusal later.', 'Refuse the marks') : warn('Give the marks?', 'The marks are worked out by the usual rules and, once given, they are final.', 'Give the marks')) },
  { method: 'POST', path: /^\/tasks\/[^/]+\/review-action$/, ask: (b) => (b?.action === 'approve' ? warn('Approve this work?', 'The task is finished and its marks are worked out. The person is told.', 'Approve') : null) },
  { method: 'POST', path: /^\/tasks\/bulk$/, ask: (b) => warn(`Apply this to ${n(b?.task_ids) || 'these'} task${n(b?.task_ids) === 1 ? '' : 's'}?`, 'It changes every one of them at once.', 'Apply to all') },
  { method: 'DELETE', path: /^\/reports\/[^/]+$/, ask: () => danger('Delete this report?', 'The report and its schedules are removed for everyone who uses it. This cannot be undone.', 'Delete the report') },
  { method: ['POST', 'PATCH'], path: /^\/reports\/[^/]+\/schedules/, ask: () => warn('Save this schedule?', 'The report is emailed to the chosen people from now on.') },
  { method: 'DELETE', path: /^\/reports\/[^/]+\/schedules\//, ask: () => warn('Stop this schedule?', 'The report is no longer emailed to the people on it.', 'Stop it') },
];

const matches = (rule: Rule, method: string, path: string) => (Array.isArray(rule.method) ? rule.method.includes(method) : rule.method === method) && rule.path.test(path);

/** Called before every change is sent. Returns false when the person says no (nothing is sent). */
export async function confirmWrite(method: string, rawPath: string, body: unknown): Promise<boolean> {
  const path = rawPath.split('?')[0].replace(/\/+$/, '') || '/';
  const isDelete = method === 'DELETE';
  const rule = RULES.find((r) => matches(r, method, path));
  // a delete always asks, listed above or not
  const options = rule ? rule.ask((body ?? undefined) as Body, path) : isDelete ? danger('Delete this?', 'This cannot be undone.', 'Delete') : null;
  if (!options) return true;
  // only a change that needs a yes uses one up (background writes must not), so one yes never covers a second delete
  const fresh = takeYes();
  // the page just asked the same person about this same click: once is enough
  if (isDelete ? fresh : recentlyConfirmed()) return true;
  const ok = await appConfirm(options);
  takeYes();
  return ok;
}
