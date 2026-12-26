import { roleLabel } from '@taskapp/shared-types';

/**
 * Every word Pulse says in a notification, an e-mail or a desktop alert is written here, and only here.
 *
 * The rules (owner, 30 Nov 2026):
 *  - simple English, short sentences;
 *  - the title says what happened, so it can be understood without opening anything;
 *  - the text says what to do next;
 *  - a request always says WHO is asking, WHAT they want, on WHICH task, and WHY.
 */
export type Payload = Record<string, unknown>;

export interface Fact {
  label: string;
  value: string;
}

export type TagTone = 'blue' | 'amber' | 'red' | 'green';

export interface Message {
  /** The subject of the mail and the headline in the app. */
  title: string;
  /** What happened and what to do. */
  body: string;
  /** The small coloured word above the title of a mail. */
  tag: { text: string; tone: TagTone };
  /** The words on the button that opens the page. */
  button: string;
}

/** A date written as YYYY-MM-DD shown as the screens show it: 29 Nov 2026. */
export function indianDate(value: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  if (!m) return String(value ?? '');
  return new Date(`${m[0]}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatMinutes(minutes: number): string {
  if (!Number.isFinite(minutes)) return '0m';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

const text = (v: unknown): string => (v === undefined || v === null ? '' : String(v).trim());
/** A day, or "first to last", with every date written as the screens show it. */
const days = (v: unknown) => text(v).replace(/\d{4}-\d{2}-\d{2}/g, indianDate);
const task = (p: Payload) => text(p.taskTitle) || 'a task';
const n = (v: unknown) => Number(v) || 0;
const many = (count: unknown, one: string, more = `${one}s`) => `${n(count)} ${n(count) === 1 ? one : more}`;
/** A sentence ends with one full stop, however the words a person typed ended. */
const sentence = (words: string) => (words ? `${words.replace(/[\s.]+$/, '')}.` : '');
/** Words somebody typed, introduced by what they are: " Reason: the customer moved the date." */
const said = (label: string, words: unknown) => (text(words) ? ` ${label}: ${sentence(text(words))}` : '');
const verdict = (decision: unknown) => (decision === 'rejected' ? 'declined' : 'approved');
const Verdict = (decision: unknown) => (decision === 'rejected' ? 'Declined' : 'Approved');
/** The reason of a finish date request carries its day inside it. */
const plainReason = (reason: unknown) => text(reason).replace(/finished_on=(\d{4}-\d{2}-\d{2})/, (_, d: string) => `it was finished on ${indianDate(d)}`);

/** What somebody asks to do with a task: in the title ("asks to delete") and in the text ("wants to delete this task"). */
function action(type: unknown): { short: string; full: string } {
  switch (type) {
    case 'archive': return { short: 'archive a task', full: 'archive this task' };
    case 'delete': return { short: 'delete a task', full: 'delete this task for ever' };
    case 'convert_to_call': return { short: 'turn a task into a call', full: 'turn this task into a customer call' };
    case 'finish_date': return { short: 'change a finish date', full: 'count this task as finished on an earlier date' };
    default: return { short: 'change a task', full: 'change this task' };
  }
}

function marksWhy(reason: unknown): string {
  if (reason === 'past_dates') return 'added this work for dates that are already over';
  if (reason === 'under_plan') return 'finished this in much less time than planned';
  return 'finished this with no work recorded on it';
}

const tag = (t: string, tone: TagTone = 'blue') => ({ text: t, tone });
const OPEN_TASK = 'Open the task';

type Writer = (p: Payload) => Message;
const msg = (title: string, body: string, mark: Message['tag'], button = OPEN_TASK): Message => ({ title, body: body.replace(/\s+/g, ' ').trim(), tag: mark, button });
/** For the daily and weekly notes, whose text keeps its own lines. */
const note = (title: string, body: string, mark: Message['tag'], button: string): Message => ({ title, body, tag: mark, button });

/** Work added for dates that are over cannot be started any more: it is either completed or its dates are changed. */
const finishPast: Writer = (p) => msg(`Mark it complete if it is done: ${task(p)}`, 'This task was added for dates that are already over. If you did the work, mark it complete. If not, ask your manager to change the dates.', tag('Mark it complete', 'amber'));

const WRITERS: Record<string, Writer> = {
  /* ─── your own work: dates ─────────────────────────────────────────────── */
  due_soon: (p) => {
    const day = text(p.dayLabel) || 'tomorrow';
    return msg(`Ends ${day}: ${task(p)}`, `Your task ends ${day}${p.dueDate ? ` (${indianDate(p.dueDate)})` : ''}. Finish it and mark it complete as soon as possible. If you need more time, ask your manager now.`, tag('Ends soon', 'amber'));
  },
  due_today: (p) => msg(`Ends today, mark it complete: ${task(p)}`, 'If the work is done, mark it complete now. If you need longer, ask for more time.', tag('Ends today', 'amber')),
  grace_day: (p) => msg(`Last day to mark it complete: ${task(p)}`, `This task ended${p.dueDate ? ` on ${indianDate(p.dueDate)}` : ' yesterday'}. If the work is done, mark it complete today. From tomorrow it is counted as overdue.`, tag('Mark it complete', 'amber')),
  task_overdue: (p) => msg(
    `Overdue, finish it now: ${task(p)}`,
    text(p.comment)
      ? `${sentence(text(p.comment))} Finish the task and mark it complete as soon as possible.`
      : `This task ended${p.dueDate ? ` on ${indianDate(p.dueDate)}` : ''} and is not complete. Finish it and mark it complete as soon as possible. If you need more time, ask your manager.`,
    tag('Overdue', 'red'),
  ),
  start_task_reminder: (p) => (p.pastOver ? finishPast(p) : msg(
    p.today ? `Starts today: ${task(p)}` : p.future ? `Coming up: ${task(p)}` : `Not started yet: ${task(p)}`,
    p.future
      ? `This task starts on ${text(p.startDate) || 'its start date'}. Move it to In Progress on that day.`
      : `${p.today ? 'This task starts today' : `This task started on ${text(p.startDate) || 'its start date'}`}. Move it to In Progress when you begin, so your days earn marks.`,
    tag('Start it'),
    'Move it to In Progress',
  )),
  stale_todo_escalation: (p) => (p.pastOver ? finishPast(p) : msg(`Still not started after ${many(p.days, 'day')}: ${task(p)}`, 'This task is still in To Do. Move it to In Progress when you start. If something is stopping you, tell your manager.', tag('Start it', 'amber'))),
  task_on_hold: (p) => {
    if (p.daysOnHold) return msg(`On hold for ${many(p.daysOnHold, 'day')}: ${task(p)}`, `Your task is still on hold${p.waitingOn ? `, waiting for ${text(p.waitingOn)}` : ''}. Start it again if you can. If it is not needed, cancel it. A task on hold earns no marks.`, tag('On hold', 'amber'));
    const who = text(p.byName);
    return msg(
      who ? `${who} put your task on hold: ${task(p)}` : `Your task is on hold: ${task(p)}`,
      `${who ? `${who} put this task on hold.` : 'This task was put on hold.'}${said('Reason', p.reason)}${said('Waiting for', p.waitingOn)} It earns no marks while it is on hold.`,
      tag('On hold', 'amber'),
    );
  },
  on_leave_hold: (p) => msg(`On hold while you are away: ${task(p)}`, 'You told your team you are on leave, so this task is on hold. These days are not counted as late. Move it to In Progress when you are back.', tag('On leave')),
  leave_ended: (p) => msg(
    `Welcome back: your ${n(p.count) === 1 ? 'task is' : 'tasks are'} in progress again`,
    `Your leave is over. Back in progress: ${sentence(text(p.titles) || 'your tasks')}`,
    tag('Back to work', 'green'),
    'Open My Tasks',
  ),

  /* ─── your own work: the clock ─────────────────────────────────────────── */
  clock_in_reminder: (p) => msg(`Start your clock: ${task(p)}`, 'This task is in progress but your clock is off. Clock in so your work time is counted.', tag('Clock in'), 'Clock in'),
  clock_out_reminder: (p) => msg(`Your clock is still on: ${task(p)}`, 'If you have finished for now, clock out so the time is correct.', tag('Clock out')),
  day_end_paused: (p) => msg(`Your clock was stopped: ${task(p)}`, `Pulse stopped your clock because ${sentence(text(p.reason) || 'it was 6:30 PM, the end of the working day')} Your time is saved. You can clock in again at any time.`, tag('Clock stopped')),
  timer_auto_stopped: (p) => (p.assigneeName
    ? msg(`Clock of ${text(p.assigneeName)} was stopped: ${task(p)}`, `The clock ran for more than ${text(p.maxHours)} hours, so Pulse stopped it. Please check the time.`, tag('Clock stopped', 'amber'))
    : msg(`Your clock was stopped: ${task(p)}`, `The clock ran for more than ${text(p.maxHours)} hours, so Pulse stopped it. Please check the time and correct it if needed.`, tag('Clock stopped', 'amber'))),
  effort_budget_exceeded: (p) => msg(`Over the planned time: ${task(p)}`, `${formatMinutes(n(p.loggedMinutes))} is used, but ${formatMinutes(n(p.estimateMinutes))} was planned. The clock was stopped.`, tag('Over time', 'amber')),
  sla_breach: (p) => msg(`Time is running out: ${task(p)}`, `${p.percentElapsed ? `${text(p.percentElapsed)}% of the allowed time is used. ` : ''}Finish this task as soon as possible.`, tag('Time is running out', 'red')),

  /* ─── tasks given and moved ────────────────────────────────────────────── */
  task_assigned: (p) => msg(
    p.byName ? `${text(p.byName)} gave you a task: ${task(p)}` : `New task for you: ${task(p)}`,
    `${p.byName ? `${text(p.byName)} gave you this task.` : 'You have a new task.'}${p.dueDate ? ` It ends on ${indianDate(p.dueDate)}.` : ''} Move it to In Progress when you start.`,
    tag('New task'),
  ),
  task_reassigned: (p) => msg(`No longer your task: ${task(p)}`, `${p.byName ? `${text(p.byName)} gave this task to someone else.` : 'This task was given to someone else.'} You do not need to do anything.`, tag('Task moved')),
  team_task_assigned: (p) => msg(
    p.self ? `${text(p.assigneeName) || 'Someone'} took a task: ${task(p)}` : `${text(p.assigneeName) || 'Someone'} got a new task: ${task(p)}`,
    p.self ? `${text(p.assigneeName) || 'A person in your team'} took this task. This is only to keep you informed.` : `${text(p.assignedByName) || 'Someone'} gave this task to ${text(p.assigneeName) || 'a person in your team'}. This is only to keep you informed.`,
    tag('Your team'),
  ),
  task_needs_owner: (p) => msg(`Nobody has taken this task: ${task(p)}`, `${text(p.assignedByName) || 'A manager'} gave this task to the team. Take it if you can do it. Nobody can work on it until someone takes it.`, tag('Needs an owner', 'amber'), 'Take this task'),
  task_handover_needed: (p) => msg(`Choose a new owner: ${task(p)}`, `${text(p.fromName) || 'The owner'} is no longer active. Open the task and give it to someone else.`, tag('Needs a new owner', 'red'), 'Choose who takes over'),
  status_changed: (p) => {
    const who = text(p.byName);
    if (p.approvalRejected) return msg(`Not approved: ${task(p)}`, 'Your request to move this task was declined. Open the task to see why.', tag('Declined', 'amber'));
    if (p.completed) return msg(`${who || 'The owner'} completed: ${task(p)}`, `${who || 'The owner'} marked this task complete. You do not need to do anything.`, tag('Completed', 'green'));
    const to = text(p.toStatus) || 'a new stage';
    return msg(who ? `${who} moved your task to ${to}: ${task(p)}` : `Task is now ${to}: ${task(p)}`, who ? `${who} moved this task to ${to}.` : `This task moved to ${to}.`, tag('Update'));
  },
  date_extended: (p) => msg(
    `${text(p.byName) || 'The owner'} moved an end date: ${task(p)}`,
    `${text(p.byName) || 'The owner'} added ${many(p.days, 'day')}. New end date: ${text(p.to) || 'not given'} (it was ${text(p.from) || 'not given'}).${said('Reason', p.reason)} This was their one free change.`,
    tag('Date moved'),
  ),
  comment_mention: (p) => msg(`${text(p.byName) || 'Someone'} mentioned you: ${task(p)}`, `${text(p.byName) || 'Someone'} wrote your name in a comment. Open the task to read it and reply.`, tag('Comment'), 'Read the comment'),

  /* ─── review ───────────────────────────────────────────────────────────── */
  task_submitted_for_review: (p) => msg(
    `${text(p.assigneeName) || 'Someone'} asks you to check: ${task(p)}`,
    `${text(p.assigneeName) || 'The owner'} finished the work and sent it to you. Open the task and check it. Then approve it, or send it back with what to change.`,
    tag('Your review is needed', 'amber'),
    'Check the work',
  ),
  task_approved: (p) => msg(`Approved and completed: ${task(p)}`, `${text(p.reviewerName) || 'Your reviewer'} approved your work.${said('Note', p.comment)} You do not need to do anything more.`, tag('Approved', 'green')),
  review_changes_requested: (p) => msg(`Changes needed: ${task(p)}`, `${text(p.reviewerName) || 'Your reviewer'} checked your work and asks for changes.${said('What to change', p.comment)} Make the changes and send it again.`, tag('Changes needed', 'amber'), 'See what to change'),
  stale_review_escalation: (p) => msg(`${text(p.assigneeName) || 'Someone'} has waited ${many(p.days, 'day')} for your check: ${task(p)}`, `${text(p.assigneeName) || 'The owner'} sent this task to you ${many(p.days, 'day')} ago. Please check it today and approve it or send it back.`, tag('Waiting for you', 'red'), 'Check the work'),

  /* ─── requests: who asks, what, why, and what to do ────────────────────── */
  approval_requested: (p) => {
    const who = text(p.requesterName ?? p.byName) || 'Someone';
    return msg(`${who} asks for your approval: ${task(p)}`, `${who} wants to move this task${p.toStatus ? ` to ${text(p.toStatus)}` : ' to a new stage'}. It moves only if you say yes. Open the task and approve or decline.`, tag('Your approval is needed', 'amber'), 'Approve or decline');
  },
  task_action_requested: (p) => {
    const who = text(p.requesterName) || 'Someone';
    const a = action(p.actionType);
    return msg(
      `${who} asks to ${a.short}: ${task(p)}`,
      `${who} wants to ${a.full}.${said('Reason', plainReason(p.reason))}${p.keepMarks ? ' They also ask to keep the marks.' : ''} Open it and approve or decline.`,
      tag('Request', 'amber'),
      'Approve or decline',
    );
  },
  task_action_decided: (p) => msg(`${Verdict(p.decision)}, your request to ${action(p.actionType).short}: ${task(p)}`, `${p.byName ? `${text(p.byName)} ${verdict(p.decision)}` : `${Verdict(p.decision)}:`} your request to ${action(p.actionType).full}.${said('Note', p.comment)}`, tag('Your request', p.decision === 'rejected' ? 'amber' : 'green')),
  time_request: (p) => {
    const who = text(p.requesterName) || 'Someone';
    return msg(`${who} asks for ${formatMinutes(n(p.minutes))} more time: ${task(p)}`, `${who} wants ${formatMinutes(n(p.minutes))} added to this task.${said('Reason', p.note)} Open it and approve or decline.`, tag('Request', 'amber'), 'Approve or decline');
  },
  time_request_decided: (p) => msg(`${Verdict(p.decision)}, your request for more time: ${task(p)}`, `Your request for ${formatMinutes(n(p.minutes))} more was ${verdict(p.decision)}.${said('Note', p.comment)}`, tag('Your request', p.decision === 'rejected' ? 'amber' : 'green')),
  subtask_change_request: (p) => {
    const who = text(p.requesterName) || 'Someone';
    return msg(`${who} asks to change the dates or owner: ${task(p)}`, `${who} asks for a change to this task.${p.note ? ` ${sentence(text(p.note))}` : ''} Open it and approve or decline.`, tag('Request', 'amber'), 'Approve or decline');
  },
  subtask_change_decided: (p) => msg(
    `${Verdict(p.decision)}, your change request: ${task(p)}`,
    `${text(p.byName) || 'Your manager'} ${verdict(p.decision)} your change.${p.decision !== 'rejected' && p.applied ? ' The new dates or owner are already in place.' : ''}${said(p.decision === 'rejected' ? 'Reason' : 'Note', p.comment)}`,
    tag('Your request', p.decision === 'rejected' ? 'amber' : 'green'),
  ),
  overtime_requested: (p) => {
    const who = text(p.requesterName) || 'Someone';
    return msg(
      `${who} asks for overtime (${formatMinutes(n(p.minutes))}): ${task(p)}`,
      `${who} says they worked ${formatMinutes(n(p.minutes))} outside office hours on ${days(p.day) || 'a day'}.${said('What they did', p.note)} Check it, then approve or decline. Marks are added only if you approve.`,
      tag('Request', 'amber'),
      'Approve or decline',
    );
  },
  overtime_decided: (p) => msg(`${Verdict(p.decision)}, your overtime: ${task(p)}`, `${p.byName ? `${text(p.byName)} ${verdict(p.decision)} your overtime for ${days(p.day)}.` : `Your overtime for ${days(p.day)} was ${verdict(p.decision)}.`}${said('Note', p.comment)}`, tag('Your request', p.decision === 'rejected' ? 'amber' : 'green')),
  call_change_requested: (p) => {
    const who = text(p.requesterName) || 'Someone';
    return msg(`${who} asks to change a call: ${task(p)}`, `${who} wants to change the call with ${task(p)}.${said('Reason', p.reason)} Open it and approve or decline.`, tag('Request', 'amber'), 'Approve or decline');
  },
  call_change_decided: (p) => msg(`${Verdict(p.decision)}, your call change: ${task(p)}`, `Your request to change this call was ${verdict(p.decision)}.${said('Note', p.comment)}`, tag('Your request', p.decision === 'rejected' ? 'amber' : 'green'), 'Open the call'),
  task_marks_requested: (p) => {
    const who = text(p.assigneeName) || 'Someone';
    return msg(`${who} is waiting for marks: ${task(p)}`, `${who} ${marksWhy(p.reason)}. It earns no marks until you decide. Open Settings, then Requests, and give the marks or say no.`, tag('Marks to decide', 'amber'), 'Decide the marks');
  },
  task_marks_decided: (p) => (p.decision === 'rejected'
    ? msg(`No marks given: ${task(p)}`, `${text(p.byName) || 'Your manager'} did not give marks for this task.${said('Reason', p.comment)}`, tag('Marks', 'amber'))
    : msg(`Marks given: ${task(p)}`, `${text(p.byName) || 'Your manager'} gave you ${p.marks != null ? `${text(p.marks)} marks` : 'the marks'} for this task.${said('Note', p.comment)}`, tag('Marks', 'green'))),
  marks_month_end: (p) => msg(
    `${many(p.count, 'task')} waiting for your marks`,
    `${many(p.count, 'task is', 'tasks are')} waiting for you to give marks${n(p.old) > 0 ? `, ${n(p.old)} from last month` : ''}. Until you decide, they earn nothing. Open Settings, then Requests.`,
    tag('Marks to decide', 'amber'),
    'Decide the marks',
  ),
  finish_date_claimed: (p) => msg(
    `${text(p.byName) || 'Someone'} says this was finished earlier: ${task(p)}`,
    `${text(p.byName) || 'Someone'} marked this task complete late, but says the work was done on ${indianDate(p.finishedOn)}.${said('They wrote', p.comment)} If this is wrong, ask an admin to correct the finish date.`,
    tag('Please check', 'amber'),
    'Check the date',
  ),
  review_nudge: (p) => {
    const who = text(p.requesterName) || 'Someone';
    return msg(`${who} is waiting for your answer: ${task(p)}`, `${who} is waiting for ${text(p.waitingFor) || 'your answer'}.${said('They wrote', p.note)} Please answer today.`, tag('Reminder', 'amber'), 'Answer now');
  },
  request_reminder: (p) => {
    const who = text(p.requesterName) || 'Someone';
    return msg(`${who} reminds you to answer: ${task(p)}`, `${who} is still waiting for your answer on ${text(p.waitingFor) || 'their request'}. Please answer today.`, tag('Reminder', 'amber'), 'Answer now');
  },
  request_escalated: (p) => msg(
    `${text(p.requesterName) || 'Someone'} has waited ${p.waitingDays ? many(p.waitingDays, 'day') : 'over 2 days'} for an answer: ${task(p)}`,
    `${text(p.requesterName) || 'A person'} asked ${text(p.managerName) || 'their manager'} for ${text(p.kindLabel) || 'a decision'} and has no answer yet. As head of the department, you can decide it now.`,
    tag('Waiting too long', 'red'),
    'Approve or decline',
  ),
  request_taken_over: (p) => msg(`Already answered for you: ${task(p)}`, `${text(p.byName) || 'The head of the department'} answered this request. You do not need to do anything.`, tag('Done')),
  backdate_requested: (p) => msg(`${text(p.requesterName) || 'Someone'} asks to add an old ${text(p.kindLabel) || 'item'}: ${task(p)}`, `${text(p.requesterName) || 'A person'} wants to add a ${text(p.kindLabel) || 'item'} from more than two weeks ago. Open it and approve or decline.`, tag('Request', 'amber'), 'Approve or decline'),
  backdate_decided: (p) => msg(`${Verdict(p.decision)}, your old ${text(p.kindLabel) || 'item'}: ${task(p)}`, `Your request to add an old ${text(p.kindLabel) || 'item'} was ${verdict(p.decision)}.${said('Note', p.comment)}`, tag('Your request')),
  past_entry_created: (p) => {
    const who = text(p.assigneeName) || 'Someone';
    if (p.itemKind === 'call') return msg(`${who} added an earlier call: ${text(p.customerName) || task(p)}`, `${who} added a customer call dated ${indianDate(p.callDate)}. You do not need to approve it.`, tag('Past entry'), 'Open the call');
    const dates = `It is dated ${indianDate(p.startDate)} to ${indianDate(p.dueDate)}.`;
    return p.entryKind === 'recorded'
      ? msg(`${who} added work for past dates: ${task(p)}`, `${who} added ${p.parentTitle ? `a subtask of ${text(p.parentTitle)}` : 'a task'} whose dates are already over. ${dates} It is counted on those dates and you do not need to approve it. If the entry is not right, open it and mark it overdue.`, tag('Past entry'))
      : msg(`${who} added work that started earlier: ${task(p)}`, `${who} added ${p.parentTitle ? `a subtask of ${text(p.parentTitle)}` : 'a task'} that had already started. ${dates} You do not need to approve it.`, tag('Past entry'));
  },

  /* ─── working together ─────────────────────────────────────────────────── */
  collab_invited: (p) => msg(`${text(p.inviterName) || 'Someone'} asks you to help: ${task(p)}`, `${text(p.inviterName) || 'Someone'} wants you to do a part of this task. Open it and accept or decline.`, tag('Invitation'), 'Accept or decline'),
  collab_responded: (p) => msg(
    `${text(p.responderName) || 'Someone'} ${p.accepted ? 'will help' : 'cannot help'}: ${task(p)}`,
    `${text(p.responderName) || 'The person'} ${p.accepted ? 'accepted your invitation and will do their part.' : 'declined your invitation. Ask someone else if you still need help.'}`,
    tag('Reply', p.accepted ? 'green' : 'amber'),
  ),
  collab_turn: (p) => msg(`Your turn now: ${task(p)}`, `${text(p.fromName) || 'The person before you'} finished their part.${p.dueDate ? ` Your part ends on ${indianDate(p.dueDate)}.` : ''} Start your part now.`, tag('Your turn', 'green'), 'Start my part'),
  part_moved: (p) => msg(`Your dates moved: ${task(p)}`, `The person before you needed more time, so your part now runs from ${indianDate(p.startDate)} to ${indianDate(p.dueDate)}. You are not marked late for this.`, tag('New dates', 'amber')),
  part_on_hold: (p) => (p.toNext
    ? msg(`On hold, no days left: ${task(p)}`, `${text(p.fromName) || 'The person before you'} finished their part after its end date, and the days planned for your part have already passed. The task is on hold until a manager gives more days. You are not marked late for this wait.`, tag('On hold', 'amber'))
    : msg(`Needs more days: ${task(p)}`, `${text(p.fromName) || 'The person before'} finished their part after its end date, so no days are left for ${text(p.nextName) || 'the next person'}. The task is on hold. Open it and set the dates of their part, and it carries on by itself.`, tag('Give more days', 'amber'), 'Set the dates')),
  group_added: (p) => msg(`${text(p.byName) || 'Someone'} added you to a group project: ${task(p)}`, `You all work on this task together: anyone on it can start it, hold it, send it for review or complete it.${p.dueDate ? ` It ends on ${indianDate(p.dueDate)}.` : ''}`, tag('Group project'), 'Open the project'),
  group_updated: (p) => msg(`${text(p.byName) || 'Your manager'} changed the plan: ${task(p)}`, 'The dates or planned time of this group project changed. Open it to see the new ones.', tag('Group project'), 'Open the project'),
  group_removed: (p) => msg(`You are no longer on: ${task(p)}`, `${text(p.byName) || 'Someone'} took you off this group project. You keep the marks for the days you were on it.`, tag('Group project'), 'Open Pulse'),
  group_changed: (p) => msg(`${text(p.byName) || 'Someone'} changed who is on: ${task(p)}`, `${text(p.change) || 'The people on this group project changed.'} This is only to keep you informed.`, tag('Your team'), 'Open the project'),
  invite_unanswered: (p) => msg(`${text(p.inviteeName) || 'Someone'} has not replied yet: ${task(p)}`, `${text(p.inviteeName) || 'The person'} was invited more than two days ago and has not replied. Ask them, or invite someone else.`, tag('No reply yet', 'amber')),
  kudos_received: (p) => msg(`${text(p.byName) || 'Someone'} ${p.byManager ? 'praised your work' : 'thanked you'}`, `${p.taskTitle ? `For ${task(p)}: ` : ''}"${text(p.message)}"`, tag('Thank you', 'green'), 'See my scorecard'),
  leave_notice: (p) => msg(`${text(p.byName) || 'Someone'} will be on leave ${text(p.fromLabel)}`.trim(), `${text(p.byName) || 'A person in your team'} will be away ${text(p.fromLabel)}.${said('Note', p.note)} Their tasks go on hold for those days.`, tag('On leave'), 'Open Pulse'),

  /* ─── calls ────────────────────────────────────────────────────────────── */
  call_details_requested: (p) => msg(`Add the call details: ${task(p)}`, 'This task is now a customer call. Open Calls, then add what was discussed and how long it took.', tag('Details needed', 'amber'), 'Add the details'),

  /* ─── daily and weekly notes ───────────────────────────────────────────── */
  work_digest: (p) => note(`${many(p.count, 'task needs', 'tasks need')} you today${n(p.overdue) > 0 ? ` (${n(p.overdue)} overdue)` : ''}`, text(p.summary) || 'You have open work in Pulse.', tag('Your day', 'amber'), 'Open my work'),
  review_digest: (p) => note(`${many(p.count, 'thing is', 'things are')} waiting for you`, text(p.summary) || 'People are waiting for your answer.', tag('Waiting for you', 'amber'), 'Answer now'),
  week_warmup: (p) => note(`Your week: ${many(p.count, 'thing')} to plan`, text(p.summary) || 'A new week begins.', tag('This week'), 'Plan my week'),
  weekly_summary: (p) => {
    const first = Array.isArray(p.sections) ? (p.sections as { heading: string; lines: string[] }[])[0] : undefined;
    return note(`Your week: ${text(p.marks) || 0} marks`, `${text(p.summary) || 'Here is your week.'}${first ? `\n\n${first.heading}:\n${first.lines.join('\n')}` : ''}`, tag('Your week', 'green'), 'See my scorecard');
  },
  low_activity_reminder: (p) => msg(`Your score is low this month: ${text(p.score) || 0} out of 100`, `You have ${text(p.marks) || 0} marks for ${text(p.monthLabel) || 'this month'}. Add the tasks you worked on and your customer calls, so your work is counted.`, tag('Add your work', 'amber'), 'See my score'),
  missing_details_reminder: (p) => note(`${many(p.count, 'item needs', 'items need')} your details`, `Your score cannot count these until you add what is missing:\n${text(p.items)}\n\nOpen each one and fill it in.`, tag('Details needed', 'amber'), 'Add the details'),
  one_task_reminder: () => msg('Old notice about tasks in progress', 'You can ignore this. You may keep any number of tasks in progress.', tag('Old notice'), 'Open my tasks'),

  /* ─── your account, admins, and the app ────────────────────────────────── */
  role_assigned: (p) => msg(p.roleName ? `You are now ${roleLabel(String(p.roleName))}${p.departmentName ? ` in ${text(p.departmentName)}` : ''}` : 'You have a new role', 'Your access in Pulse changed. Refresh the page to use it.', tag('Your role'), 'Open Pulse'),
  role_revoked: (p) => msg(p.roleName ? `Your ${roleLabel(String(p.roleName))} role was removed` : 'One of your roles was removed', 'Your access in Pulse changed. Refresh the page.', tag('Your role', 'amber'), 'Open Pulse'),
  manager_assigned: (p) => msg(`Your new manager is ${text(p.managerName) || 'a team lead'}`, 'Your requests and reviews now go to them.', tag('Your team'), 'Open Pulse'),
  announcement: (p) => note(text(p.title) || 'Message from your admin', String(p.message ?? ''), tag('Announcement'), 'Open Pulse'),
  bug_reported: (p) => msg(`${text(p.reporterName) || 'Someone'} reported a bug`, `"${text(p.snippet)}"${p.pageUrl ? ` Page: ${text(p.pageUrl)}.` : ''} Open Bug Reports in Admin to read it.`, tag('Bug report', 'red'), 'Open the report'),
  system_issue: (p) => msg(
    `${p.regressed ? 'A problem came back' : 'Problem found'}: ${text(p.title) || 'something went wrong'}`,
    `Seriousness: ${text(p.severity) || 'not known'}. It happened ${many(p.count ?? 1, 'time')} to ${many(p.users ?? 0, 'person', 'people')} (${text(p.source) || 'app'}). Open System health in Admin to see what to do.`,
    tag('System problem', 'red'),
    'Open System health',
  ),
  system_digest: (p) => msg(`System health: ${text(p.headline) || 'daily summary'}`, `${sentence(text(p.summary) || 'Nothing needs attention')} Open System health in Admin for the details.`, tag('Daily health', p.tone === 'red' || p.tone === 'amber' || p.tone === 'green' ? p.tone : 'blue'), 'Open System health'),
};

/** The words of one notification. A kind without its own words still says something readable. */
export function messageFor(type: string, payload: Payload): Message {
  const write = WRITERS[type];
  if (write) return write(payload);
  return msg(`${type.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}${payload.taskTitle ? `: ${task(payload)}` : ''}`, 'Open Pulse to see it.', tag('Update'), 'Open in Pulse');
}

/** The kinds that have their own words. */
export const WRITTEN_TYPES: readonly string[] = Object.keys(WRITERS);

/** Kinds that ask the reader to approve, decide or answer something. */
export const REQUEST_TYPES: ReadonlySet<string> = new Set([
  'approval_requested', 'task_action_requested', 'time_request', 'subtask_change_request', 'overtime_requested', 'call_change_requested',
  'task_marks_requested', 'review_nudge', 'request_reminder', 'request_escalated', 'backdate_requested', 'task_submitted_for_review',
  'stale_review_escalation', 'finish_date_claimed',
]);

/** The short table under a message: who, what, which task and why, so nothing has to be guessed. */
export function factsFor(type: string, payload: Payload): Fact[] {
  const facts: Fact[] = [];
  const add = (label: string, value: unknown) => { if (text(value) !== '') facts.push({ label, value: text(value) }); };
  const isRequest = REQUEST_TYPES.has(type);
  const person = payload.senderName ?? payload.byName ?? payload.requesterName ?? payload.reviewerName ?? payload.responderName ?? payload.inviterName ?? payload.assigneeName;
  add(isRequest ? 'Asked by' : 'From', person);
  if (type === 'task_action_requested') add('Wants to', action(payload.actionType).full.replace(/^./, (c) => c.toUpperCase()));
  add(String(type).startsWith('call_') ? 'Customer' : 'Task', payload.taskTitle);
  add('Waiting for', payload.waitingFor);
  if (payload.minutes !== undefined) add(type === 'overtime_requested' || type === 'overtime_decided' ? 'Extra time' : 'Time asked', formatMinutes(Number(payload.minutes)));
  add('Worked on', days(payload.day));
  add('Dates', payload.startDate && payload.dueDate ? `${indianDate(payload.startDate)} to ${indianDate(payload.dueDate)}` : undefined);
  if (!(payload.startDate && payload.dueDate)) add('End date', payload.dueDate ? indianDate(payload.dueDate) : undefined);
  add('Finished on', payload.finishedOn ? indianDate(payload.finishedOn) : undefined);
  add('New stage', payload.toStatus);
  add('Answer', payload.decision !== undefined ? verdict(payload.decision) : undefined);
  // (for marks and a stopped clock the "reason" is a code, said in words in the text instead)
  const why = type === 'task_marks_requested' || type === 'day_end_paused' ? '' : plainReason(payload.reason);
  add('Reason', why);
  add('Role', payload.roleName ? roleLabel(String(payload.roleName)) : undefined);
  add('Department', payload.departmentName);
  add(type === 'overtime_requested' ? 'What they did' : isRequest && !why ? 'Reason' : 'Note', payload.comment ?? payload.note);
  return facts;
}
