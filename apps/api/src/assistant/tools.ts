import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AccessTokenPayload } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { TasksService } from '../tasks/tasks.service';
import { TimesheetService } from '../timesheet/timesheet.service';
import { ScorecardsService } from '../scorecards/scorecards.service';
import { CallsService } from '../calls/calls.service';
import { RequestRemindersService } from '../tasks/request-reminders.service';
import { MonitoringService } from '../monitoring/monitoring.service';
import { LeadershipService } from '../scorecards/leadership.service';
import { can } from '../common/permissions.util';
import { effectiveDueDate, isOverdueOnBusinessDay } from '../common/business-days.util';
import { grantCoversPerson, grantScope } from '../common/access-grants.util';
import { APP_UPDATES } from './updates.content';
import { bestMatches, matchDepartment } from './fuzzy';
import { APP_CATALOG, searchCatalog } from './app-catalog';
import { gatewayAnswer, readApp } from './app-gateway';
import type { AliasesService } from '../system-health/aliases.service';
import type { IssuesService } from '../system-health/issues.service';
import type { ChecksService } from '../system-health/checks.service';
import { plannedSpan } from './marks-span';
import { PERMISSION_INFO, getOrgHolidays } from '@taskapp/shared-types';
import { DEFAULT_SCORECARD_STYLES, defaultStyleForDepartment } from '@taskapp/shared-types';
import { doingWhere } from '../common/team.util';

type Args = Record<string, unknown>;
/** What a lookup may need beyond who is asking: the person's own login, so reads of the app go through the app's own rules. */
export interface ToolContext { token?: string }
type Fn = (user: AccessTokenPayload, args: Args, ctx?: ToolContext) => Promise<unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const dateKey = (v: unknown): string | undefined => {
  const s = str(v);
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
};
const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** Keep a tool result small enough for the model: long text is cut, long lists are capped. */
function trim(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > 400 ? `${value.slice(0, 400)}...` : value;
  if (Array.isArray(value)) return value.slice(0, 60).map((v) => trim(v, depth + 1));
  if (value && typeof value === 'object' && depth < 6) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null || v === undefined || k === 'avatar_url' || k === 'avatarUrl' || k === 'description_html') continue;
      out[k] = trim(v, depth + 1);
    }
    return out;
  }
  return value;
}

const prop = (type: string, description: string) => ({ type, description });


/** Who the person is, from the database: name, email, home department and each role with the department it applies to. */
export async function loadProfile(prisma: PrismaService, user: AccessTokenPayload) {
  const me = await prisma.user.findUnique({
    where: { id: user.sub },
    select: { id: true, fullName: true, email: true, primaryDepartment: { select: { id: true, name: true } } },
  });
  const assignments = await prisma.userRole.findMany({ where: { userId: user.sub }, select: { departmentOverride: true, role: { select: { name: true } } } });
  const departments = await prisma.department.findMany({ select: { id: true, name: true } });
  const nameOf = new Map(departments.map((d) => [d.id, d.name]));
  const mgr = await prisma.user.findUnique({ where: { id: user.sub }, select: { manager: { select: { fullName: true } } } });
  const open = await prisma.task.findMany({ where: { AND: [doingWhere(user.sub)], deletedAt: null, isGroup: false, status: { category: { in: ['todo', 'in_progress'] } } }, select: { dueDate: true, heldDays: true, graceDays: true, parentTask: { select: { isGroup: true } }, status: { select: { category: true, requiresHoldReason: true, isReviewStatus: true } } }, take: 300 });
  const hol = getOrgHolidays();
  const nowAt = new Date();
  const overdueNow = open.filter((t) => t.dueDate && !t.status.requiresHoldReason && !t.status.isReviewStatus && isOverdueOnBusinessDay(effectiveDueDate(t.dueDate, t.heldDays ?? 0, hol), nowAt, hol, t.graceDays ?? 1)).length;
  return {
    reports_to: mgr?.manager?.fullName ?? null,
    right_now: { open_tasks_and_subtasks: open.length, in_progress: open.filter((t) => t.status.category === 'in_progress' && !t.status.requiresHoldReason && !t.status.isReviewStatus).length, overdue: overdueNow },
    name: me?.fullName ?? null,
    email: me?.email ?? user.email ?? null,
    home_department: me?.primaryDepartment?.name ?? null,
    roles: assignments.map((a) => ({ role: a.role.name, applies_to: a.departmentOverride ? nameOf.get(a.departmentOverride) ?? 'one department' : 'all departments' })),
    sees_whole_organisation: user.hasOrgWideRole,
    departments_in_scope: user.hasOrgWideRole ? 'all departments' : user.departmentIds.map((id) => nameOf.get(id)).filter(Boolean),
  };
}

export const TOOL_DECLARATIONS = [
  {
    name: 'answer_directly',
    description: 'Call this ONLY when the question needs no data from Pulse: a greeting or thanks, how Pulse or a feature works, how scoring works, or guidance on how to do something. For anything about real tasks, people, hours, calls, scores, requests, counts or dates, call a data tool instead.',
    parameters: { type: 'OBJECT', properties: { reason: prop('STRING', 'Why no data is needed') } },
  },
  {
    name: 'score_history',
    description: 'The overall score out of 100 for one person month by month, for up to the last 12 months. Use it for trend charts and "how has X been doing over time".',
    parameters: { type: 'OBJECT', properties: { person_id: prop('STRING', 'Omit for the asker'), months: prop('INTEGER', 'How many months back, default 6, max 12') } },
  },
  {
    name: 'my_activity',
    description: 'EVERYTHING a person has DONE in Pulse: their actions on tasks (created, edited, changed status, commented, reviewed, approved, decided marks, reassigned, logged time, requested things...), counted by kind and by month, grouped as everyday work versus manager or admin actions, with the most recent ones named. Use it for what have I done, what actions did I perform, what did X do last week, how active am I, by role. Defaults to the asker and the last 30 days.',
    parameters: { type: 'OBJECT', properties: { person_id: prop('STRING', 'Omit for the asker'), from: prop('STRING', 'YYYY-MM-DD, default 30 days ago'), to: prop('STRING', 'YYYY-MM-DD, default today') } },
  },
  {
    name: 'my_usage',
    description: 'How a person uses Pulse: last sign-in, the pages they opened and how often, active days. For the asker only (an admin may ask about anyone).',
    parameters: { type: 'OBJECT', properties: { person_id: prop('STRING', 'Omit for the asker'), days: prop('INTEGER', 'How many days back, default 14, max 60') } },
  },
  {
    name: 'my_requests_history',
    description: 'Every request a person has SENT and how each ended: more time, archive or delete, change of dates, marks, overtime, call changes, with state (waiting, approved, declined), who decided and their message. Use it for what happened to my requests.',
    parameters: { type: 'OBJECT', properties: { person_id: prop('STRING', 'Omit for the asker') } },
  },
  {
    name: 'my_comments',
    description: 'The work notes and comments a person wrote on tasks (task, date, text), newest first.',
    parameters: { type: 'OBJECT', properties: { person_id: prop('STRING', 'Omit for the asker'), limit: prop('INTEGER', 'Default 15') } },
  },
  {
    name: 'who_am_i',
    description: 'The signed-in person: name, roles, departments and what they are allowed to look at. Call this when you need to know the asker or their access.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'find_people',
    description: 'Find people the asker is allowed to see, by part of a name or email. Leave the text empty to list the people in the asker scope. Use it to turn a name into a person_id.',
    parameters: { type: 'OBJECT', properties: { text: prop('STRING', 'Part of a name or email'), } },
  },
  {
    name: 'attention_items',
    description: 'What needs attention right now: late work, work waiting for a reviewer or an answer, tasks without owner or dates, and for managers the same across their team. Use it for what needs my attention, what is stuck, what is late.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'team_health',
    description: 'For managers and above: how the team is doing, who carries a heavy load, who is idle, waiting and late work across the team.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'leadership_scorecard',
    description: 'For managers, heads and Management: how managers and heads are doing on the leadership scorecard (answering requests, reviewing, team results, overdue team work, activity) for a period.',
    parameters: { type: 'OBJECT', properties: { from: prop('STRING', 'YYYY-MM-DD, default the first of this month'), to: prop('STRING', 'YYYY-MM-DD, default today') } },
  },
  {
    name: 'my_settings',
    description: 'The asker settings: which notifications and emails they get or switched off, their work location, who they report to.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'task_time_logs',
    description: 'Every time entry on one task (who, when, how long, note), and the total. Needs a task_id from list_tasks or search_tasks.',
    parameters: { type: 'OBJECT', properties: { task_id: prop('STRING', 'The task id') }, required: ['task_id'] },
  },
  {
    name: 'audit_recent',
    description: 'For admins: the latest recorded activity across the whole organisation (who opened or changed what and when), optionally for one person or for words in the page or action.',
    parameters: { type: 'OBJECT', properties: { person_id: prop('STRING', 'Optional person'), text: prop('STRING', 'Optional words in the page, action or target'), limit: prop('INTEGER', 'Default 30, max 80') } },
  },
  {
    name: 'work_summary',
    description: 'THE FASTEST WAY TO ANSWER ANYTHING ABOUT A PERSON WORK in one call: the tasks AND subtasks they finished in the period (names and dates), what is open right now by stage (to do, in progress, in review, blocked, on hold) with names, what is overdue, their customer calls (count, minutes, customers), hours worked and the score. Use it first for questions like how many tasks did I finish, what did I do this month, what is pending, how am I doing, what is X working on. Defaults to the asker and to this month.',
    parameters: {
      type: 'OBJECT',
      properties: { person_id: prop('STRING', 'Omit for the asker'), from: prop('STRING', 'YYYY-MM-DD, default the first of this month'), to: prop('STRING', 'YYYY-MM-DD, default today') },
    },
  },
  {
    name: 'list_tasks',
    description: 'List tasks (and optionally subtasks) the asker may see. By default it lists the asker own tasks. Each row has title, status, priority, owner, dates, hours used and flags.',
    parameters: {
      type: 'OBJECT',
      properties: {
        person_id: prop('STRING', 'Whose tasks. Omit for the asker. Only people the asker may see are allowed.'),
        status_category: prop('STRING', 'One of todo, in_progress, done. Leave it out unless the person asked for that status; never set it when looking up a task by name.'),
        text: prop('STRING', 'Words in the task title'),
        include_subtasks: prop('BOOLEAN', 'Subtasks are listed by default (marked part_of); set false to hide them'),
        overdue: prop('BOOLEAN', 'Only overdue open tasks'),
        due_this_week: prop('BOOLEAN', 'Only open tasks ending within 7 days'),
        date_field: prop('STRING', 'due, start, created or completed (used with date_from and date_to)'),
        date_from: prop('STRING', 'YYYY-MM-DD'),
        date_to: prop('STRING', 'YYYY-MM-DD'),
        limit: prop('INTEGER', 'At most this many rows (default 40, max 100)'),
      },
    },
  },
  {
    name: 'get_task',
    description: 'Full details of one task or subtask by its id (from list_tasks).',
    parameters: { type: 'OBJECT', properties: { task_id: prop('STRING', 'The task id') }, required: ['task_id'] },
  },
  {
    name: 'get_timesheet',
    description: 'Hours worked by day, the tasks worked on, customer calls and totals for one person over a period (at most about 3 months).',
    parameters: {
      type: 'OBJECT',
      properties: { person_id: prop('STRING', 'Omit for the asker'), from: prop('STRING', 'YYYY-MM-DD'), to: prop('STRING', 'YYYY-MM-DD') },
      required: ['from', 'to'],
    },
  },
  {
    name: 'get_scorecard',
    description: 'The monthly score (out of 100), marks and the reasons behind it for one employee over a period.',
    parameters: {
      type: 'OBJECT',
      properties: { person_id: prop('STRING', 'Omit for the asker'), from: prop('STRING', 'YYYY-MM-DD'), to: prop('STRING', 'YYYY-MM-DD') },
      required: ['from', 'to'],
    },
  },
  {
    name: 'get_leaderboard',
    description: 'The ranking and scores for a period. Give a department name (or id) for one department. With no department it returns every department the asker may see, each with its ranking (use it for "who is the top performer").',
    parameters: {
      type: 'OBJECT',
      properties: { department: prop('STRING', 'Department name or id. Omit for all departments the asker may see'), from: prop('STRING', 'YYYY-MM-DD'), to: prop('STRING', 'YYYY-MM-DD') },
      required: ['from', 'to'],
    },
  },
  {
    name: 'get_calls_summary',
    description: 'Customer calls made: totals and who made how many, for a period. Defaults to the asker own calls unless the asker may see the team. Give a department for the calls of a whole team.',
    parameters: {
      type: 'OBJECT',
      properties: { person_id: prop('STRING', 'Omit for the asker'), department: prop('STRING', 'Department name, for the calls of a whole team (managers and above)'), from: prop('STRING', 'YYYY-MM-DD'), to: prop('STRING', 'YYYY-MM-DD') },
      required: ['from', 'to'],
    },
  },
  {
    name: 'list_calls',
    description: 'The individual customer calls (customer, date, minutes, who made it, what happened in short) for a period. Use it for "longest call", "which customers did I call", "what calls did X make". Defaults to the asker own calls.',
    parameters: {
      type: 'OBJECT',
      properties: { person_id: prop('STRING', 'Omit for the asker'), from: prop('STRING', 'YYYY-MM-DD'), to: prop('STRING', 'YYYY-MM-DD'), limit: prop('INTEGER', 'At most this many, default 30') },
      required: ['from', 'to'],
    },
  },
  {
    name: 'marks_calculator',
    description: 'Works out, with the real scoring rules, what a task is worth in marks, the marks per working day while it is In Progress, the share paid on finishing, the deduction if it runs late. A subtask earns like any task by its own days. Use it for any question like how many marks do I get for a task of some size. Dates are not needed: give working_days instead (for example 7 for a task of seven working days).',
    parameters: {
      type: 'OBJECT',
      properties: {
        department: prop('STRING', 'Department name. Omit for the asker own department'),
        unit: prop('STRING', 'hours or days: how the estimate is counted'),
        value: prop('NUMBER', 'When unit is hours: the hours PER WORKING DAY (1 means one hour each day, so 1 hour per day for 7 days is value 1 with working_days 7). When unit is days: the number of days'),
        working_days: prop('INTEGER', 'How many working days the task runs from start to end date'),
        priority: prop('STRING', 'low, medium, high, urgent or critical. Only counts when a manager gave the task to someone else'),
        given_by_manager: prop('BOOLEAN', 'True when a manager or higher gave the task to the person'),
        group: prop('BOOLEAN', 'True for the share one person earns on a group project (75 percent while two or more are on it)'),
      },
    },
  },
  {
    name: 'team_overview',
    description: 'For managers and above: totals per department and per person for everyone in the asker scope (all departments the asker may see, unless one is given): open, in progress, overdue and finished tasks in the period (default this month), plus the hours worked and the customer calls made by each person and in total. Use it for a team hours total, who is in a team and how a team is doing. Use it for any question about teams, departments, everyone or the whole company. Not available to employees.',
    parameters: { type: 'OBJECT', properties: { department_id: prop('STRING', 'Optional: only this department, by name (for example GCP-Tech or tech team) or id'), from: prop('STRING', 'Period start for finished counts, YYYY-MM-DD'), to: prop('STRING', 'Period end, YYYY-MM-DD') } },
  },
  {
    name: 'my_requests',
    description: 'Everything the asker has sent that is still waiting for an answer: requests for more time, date or owner changes, archive or delete, marks, call changes, and work waiting for review, each with how long it has waited.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'requests_to_answer',
    description: 'For managers and above: requests from people that wait for the asker to decide (time, date changes, archive or delete, marks, overtime). Not available to employees.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'search_tasks',
    description: 'Find tasks by words in the title, status, department or overdue, across the people the asker may see. Employees only ever get their own tasks. Use it for questions like which tasks are overdue in my department, or find the task about X.',
    parameters: {
      type: 'OBJECT',
      properties: {
        text: prop('STRING', 'Words in the task title'),
        department: prop('STRING', 'Department name (managers and above)'),
        status_category: prop('STRING', 'todo, in_progress or done'),
        overdue: prop('BOOLEAN', 'Only overdue open tasks'),
        limit: prop('INTEGER', 'At most this many, default 30'),
      },
    },
  },
  {
    name: 'my_leave',
    description: 'Leave days of one person: upcoming and past. Defaults to the asker.',
    parameters: { type: 'OBJECT', properties: { person_id: prop('STRING', 'Omit for the asker') } },
  },
  {
    name: 'holidays',
    description: 'Company holidays (days off) for the asker work location: the upcoming ones, or for a given year.',
    parameters: { type: 'OBJECT', properties: { year: prop('INTEGER', 'A year, for example 2026. Omit for the upcoming ones') } },
  },
  {
    name: 'org_structure',
    description: 'Who reports to whom: the asker manager, and the asker direct reports (managers). Also the departments the asker can see with their number of people.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'my_access',
    description: 'In plain words, what the asker is allowed to do and see in Pulse (their roles and permissions, and any extra access given to them). Use it for what can I do, can I approve, can I see X.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'my_notifications',
    description: 'The asker latest notifications (what they were told about), unread first.',
    parameters: { type: 'OBJECT', properties: { unread_only: prop('BOOLEAN', 'Only unread') } },
  },
  {
    name: 'my_recognition',
    description: 'Thanks (kudos) the asker received or gave, and badges, for a period. Managers may ask for someone in their team.',
    parameters: { type: 'OBJECT', properties: { person_id: prop('STRING', 'Omit for the asker') } },
  },
  {
    name: 'my_overtime',
    description: 'Overtime requests of one person with their state (waiting, approved, declined).',
    parameters: { type: 'OBJECT', properties: { person_id: prop('STRING', 'Omit for the asker') } },
  },
  {
    name: 'reference_info',
    description: 'How Pulse is set up: priorities, workflow statuses (stages a task moves through), on-hold reasons, and for managers the response and resolution time rules (SLA). Use it for what statuses exist, what priorities exist, which hold reasons can I choose.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'saved_reports',
    description: 'Reports the asker saved or that were shared with them (name and who made it).',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'admin_overview',
    description: 'For admins: people count, open bug reports, archived tasks and requests waiting. Not available to others.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'find_app_data',
    description: 'Finds which page of Pulse data answers a question, for ANYTHING the other lookups do not cover: people and roles, departments, workflows and statuses, priorities, custom fields, SLA targets, holidays, organisation settings, scoring rules, archived tasks, reports, bug reports, activity history, pending requests, notifications, attachments, comments, reviews, and more. Returns the matching pages with what each holds and its filters. Then call read_app with the path.',
    parameters: { type: 'OBJECT', properties: { text: prop('STRING', 'The question or a few key words, for example: who holds the admin role, or sla targets, or archived tasks') }, required: ['text'] },
  },
  {
    name: 'read_app',
    description: 'Reads one page of Pulse data exactly as the person asking could open it in the app (their own permissions apply: if they may not see it, it says so). Use a path from find_app_data, replacing :id style parts with a real id taken from an earlier answer. Reads only, never changes anything.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: prop('STRING', 'The path, for example /departments or /tasks/<task id>/comments'),
        filters: prop('STRING', 'Optional filters written like a web address query, for example department_id=<id>&from=2026-11-01&to=2026-11-30'),
      },
      required: ['path'],
    },
  },
  {
    name: 'system_health',
    description: 'For admins only: how the system itself is doing. Open and new problems found by the monitoring (what, how serious, how many people), the self-checks (database, jobs, assistant, email), how fast and how reliable the server is, and questions the assistant could not answer. Use it for: any errors today, is everything working, what broke, system status, any bugs.',
    parameters: { type: 'OBJECT', properties: { days: prop('INTEGER', 'Look back this many days, default 1') } },
  },
  {
    name: 'app_updates',
    description: 'The log of what changed in Pulse, newest first, with dates.',
    parameters: { type: 'OBJECT', properties: { limit: prop('INTEGER', 'How many entries (default 12)') } },
  },
];

/** The assistant can only read. Every tool goes through the same services the screens use, so it sees exactly what the person could see there. */
export function buildTools(prisma: PrismaService, tasks: TasksService, timesheet: TimesheetService, scorecards: ScorecardsService, calls: CallsService, reminders: RequestRemindersService, monitoring: MonitoringService, leadership: LeadershipService, health?: { aliases?: AliasesService; issues?: IssuesService; checks?: ChecksService }): Record<string, Fn> {
  const calls_ = calls;
  /** May this person look at that person's work? Themselves always; managers and above inside their scope. */
  /** A department named loosely (any case, hyphens or spaces, typing slips, the word team, a part of a name, or an id). */
  async function findDept(wanted: string) {
    const all = await prisma.department.findMany({ select: { id: true, name: true } });
    // a name an admin taught the assistant comes first
    const taught = await health?.aliases?.lookup('department', wanted);
    const byAlias = taught ? all.find((d) => d.id === taught.targetId) : undefined;
    return byAlias ?? matchDepartment(wanted, all);
  }
  /** When a name matches nothing the answer lists the real departments, so the lookup can be repeated with the right one instead of asking the person. */
  async function noDept(wanted: string | undefined) {
    const all = await prisma.department.findMany({ select: { name: true }, orderBy: { name: 'asc' } });
    return { error: `No department matches "${wanted ?? ''}". Pick the closest of these and call again with it: ${all.map((d) => d.name).join(', ')}` };
  }

  async function mayView(user: AccessTokenPayload, personId: string, feature: 'tasks' | 'scorecard' | 'calls' = 'tasks') {
    if (personId === user.sub) return;
    const target = await prisma.user.findUnique({ where: { id: personId }, select: { primaryDepartmentId: true } });
    if (!target) throw new ForbiddenException('That person is not available to you.');
    const dept = target.primaryDepartmentId;
    // the same rules as the screens: scorecards follow the reports permission, everything else follows manager rights or org-wide view
    const byRole = feature === 'scorecard' ? can(user, 'report.view', dept) : user.hasOrgWideRole || can(user, 'task.delete', dept);
    if (byRole) return;
    if (await grantCoversPerson(prisma, user, feature, personId)) return;
    throw new ForbiddenException('You can only look at your own work. Managers and heads can look at their team.');
  }
  /** The departments where this person holds manager rights. Someone who manages one department and is an employee in another sees team data for the first only. */
  const leaderDepts = (user: AccessTokenPayload) => user.departmentIds.filter((d) => can(user, 'task.delete', d));
  const isLeader = (user: AccessTokenPayload) => user.hasOrgWideRole || leaderDepts(user).length > 0;
  const range = (a: Args) => {
    const from = dateKey(a.from) ?? istToday().slice(0, 8) + '01';
    const to = dateKey(a.to) ?? istToday();
    return { from, to };
  };
  /** People the asker may look at: everyone for org-wide roles, the departments they manage, and themselves. */
  const scopeUsers = (user: AccessTokenPayload): Prisma.UserWhereInput => {
    if (user.hasOrgWideRole) return {};
    const depts = new Set(leaderDepts(user));
    const people = new Set<string>([user.sub]);
    // people and departments opened to this person by an access grant
    for (const f of ['tasks', 'timesheet', 'scorecard', 'calls'] as const) {
      const g = grantScope(user, f);
      if (!g) continue;
      if (g.org) return {};
      g.departmentIds.forEach((d) => depts.add(d));
      g.personIds.forEach((p) => people.add(p));
    }
    return { OR: [{ primaryDepartmentId: { in: [...depts] } }, { id: { in: [...people] } }] };
  };

  // lets one tool call another (set once the tool map exists)
  let this_search: (user: AccessTokenPayload, a: Args) => Promise<unknown> = async () => null;
  const tools: Record<string, Fn> = {
    async answer_directly() {
      return { ok: true };
    },

    async score_history(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person, 'scorecard');
      const target = await prisma.user.findUnique({ where: { id: person }, select: { primaryDepartmentId: true, fullName: true } });
      if (!target) return { error: 'Person not found' };
      const n = Math.min(Math.max(Number(a.months) || 6, 1), 12);
      const [y0, m0] = istToday().split('-').map(Number);
      const out: { month: string; score: number | null; tasks_finished?: number; calls?: number }[] = [];
      for (let i = n - 1; i >= 0; i--) {
        const first = new Date(Date.UTC(y0, m0 - 1 - i, 1));
        const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
        const key = (d: Date) => d.toISOString().slice(0, 10);
        const sc: any = await scorecards.getUserScorecard(person, target.primaryDepartmentId, new Date(`${key(first)}T00:00:00+05:30`), new Date(`${key(last)}T23:59:59+05:30`));
        out.push({ month: first.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }), score: sc ? sc.overall_score : null, tasks_finished: sc?.raw?.completed_count, calls: sc?.raw?.calls_logged });
      }
      return { person: target.fullName, months: out };
    },

    async who_am_i(user) {
      const person = await loadProfile(prisma, user);
      return { today: istToday(), person, can_see_team: isLeader(user), org_wide: user.hasOrgWideRole };
    },

    async find_people(user, a) {
      const text = str(a.text);
      // a name may come as "demo emp1", "Demo Emp1" or an email: every word must appear in the name or the email
      const words = (text ?? '').split(/[\s._@-]+/).filter((w) => w.length > 0);
      const rows = await prisma.user.findMany({
        where: { isActive: true, AND: [scopeUsers(user), ...words.map((w) => ({ OR: [{ fullName: { contains: w, mode: 'insensitive' as const } }, { email: { contains: w, mode: 'insensitive' as const } }] }))] },
        select: { id: true, fullName: true, email: true, primaryDepartment: { select: { id: true, name: true } } },
        orderBy: { fullName: 'asc' },
        take: 40,
      });
      if (!rows.length && text) {
        // a name an admin taught the assistant
        const taught = await health?.aliases?.lookup('person', text);
        if (taught) {
          const p = await prisma.user.findFirst({ where: { id: taught.targetId, isActive: true, AND: [scopeUsers(user)] }, select: { id: true, fullName: true, email: true, primaryDepartment: { select: { id: true, name: true } } } });
          if (p) return [{ person_id: p.id, name: p.fullName, email: p.email, department: p.primaryDepartment?.name, department_id: p.primaryDepartment?.id }];
        }
        // nothing matched exactly: look for the closest names (typing slips, swapped or missing letters, words in another order)
        const everyone = await prisma.user.findMany({
          where: { isActive: true, AND: [scopeUsers(user)] },
          select: { id: true, fullName: true, email: true, primaryDepartment: { select: { id: true, name: true } } },
          take: 600,
        });
        const close = bestMatches(text, everyone, (u) => [u.fullName, u.email.split('@')[0]], { threshold: 0.6, limit: 5 });
        if (close.length) {
          return {
            match: 'closest',
            note: 'No exact match, these are the closest names. Use the first one unless the scores are close; say once that you took it to mean that name.',
            people: close.map((c) => ({ person_id: c.item.id, name: c.item.fullName, email: c.item.email, department: c.item.primaryDepartment?.name, department_id: c.item.primaryDepartment?.id, closeness: Math.round(c.score * 100) / 100 })),
          };
        }
      }
      if (!rows.length) return { found: 0, note: 'Nobody with that name is inside what the asker is allowed to see. Do NOT say the person cannot be found or does not exist. Say in one plain sentence that this person is outside what they can see (employees see only their own work, managers and heads see the departments they lead), and offer what they can see: their own work or their own team.' };
      return rows.map((r) => ({ person_id: r.id, name: r.fullName, email: r.email, department: r.primaryDepartment?.name, department_id: r.primaryDepartment?.id }));
    },

    async list_tasks(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person);
      const limit = Math.min(Math.max(Number(a.limit) || 40, 1), 100);
      const status = str(a.status_category);
      const today = istToday();
      const hasRange = !!(dateKey(a.date_from) || dateKey(a.date_to));
      // finished work is looked up over the last 90 days unless a period is given
      const doneDefault = status === 'done' && !hasRange;
      const baseQuery = {
        assignee_id: [person],
        include_subtasks: a.include_subtasks === false ? undefined : 'true',
        q: undefined,
        overdue: a.overdue ? 'true' : undefined,
        due_this_week: a.due_this_week ? 'true' : undefined,
        date_field: hasRange ? (str(a.date_field) ?? 'due') : doneDefault ? 'completed' : undefined,
        date_from: hasRange ? dateKey(a.date_from) : doneDefault ? new Date(Date.parse(today) - 90 * 86_400_000).toISOString().slice(0, 10) : undefined,
        date_to: hasRange ? dateKey(a.date_to) : undefined,
        limit: 200,
        sort: 'due_date',
      };
      // a name asked in words ("the quarterly report task") is searched by its distinctive words: try the whole phrase, then each word
      const phrase = (str(a.text) ?? '').replace(/\b(the|my|task|tasks|subtask|subtasks|a|an)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      let res: any = await tasks.list(user, { ...baseQuery, q: phrase || undefined } as never);
      if (phrase && !(res.items ?? []).length && phrase.includes(' ')) {
        for (const w of phrase.split(' ').filter((x) => x.length > 3).sort((x, y) => y.length - x.length)) {
          res = await tasks.list(user, { ...baseQuery, q: w } as never);
          if ((res.items ?? []).length) break;
        }
      }
      let looselyMatched: string | null = null;
      if (phrase && !(res.items ?? []).length) {
        // no title contains those words: find the closest titles among this person's tasks (typing slips, missing letters, words in another order)
        const every: any = await tasks.list(user, { ...baseQuery, q: undefined } as never);
        const close = bestMatches(phrase, (every.items ?? []) as any[], (x) => x.title ?? '', { threshold: 0.6, limit: 8 });
        if (close.length) {
          res = { items: close.map((c) => c.item) };
          looselyMatched = close[0].item.title;
        }
      }
      // a manager naming a task that is not their own: look across the people they may see
      if (str(a.text) && !str(a.person_id) && !(res.items ?? []).length && isLeader(user)) {
        const wide: any = await (this_search(user, { text: str(a.text), limit: limit }));
        if (wide?.count) return { ...wide, note: 'Not among the asker own tasks; these are the matches among the people the asker may see.' };
      }
      let items: any[] = res.items ?? [];
      if (status) items = items.filter((t) => t.status?.category === status);
      if (status === 'done') items.sort((x, y) => String(y.completed_at ?? '').localeCompare(String(x.completed_at ?? '')));
      const day = (v: unknown) => (v ? new Date(v as string).toISOString().slice(0, 10) : undefined);
      return {
        ...(looselyMatched ? { match: 'closest', note: `No task has exactly that name. These are the closest titles, the best being ${looselyMatched}; say once that you took it to mean that.` } : {}),
        count: items.length,
        shown: Math.min(items.length, limit),
        tasks: items.slice(0, limit).map((t) => {
          const end = day(t.effective_due_date ?? t.due_date);
          const open = t.status?.category !== 'done' && t.status?.category !== 'cancelled';
          return trim({
            task_id: t.id,
            title: t.title,
            part_of: t.parentTask && !t.parentTask.isGroup ? t.parentTask.title : undefined,
            status: t.status?.label,
            priority: t.priority?.label ?? t.priority?.name,
            owner: t.assignee?.fullName,
            start: day(t.start_date),
            end,
            finished_on: day(t.completed_at),
            overdue: open && !t.overdue_exempt && end && end < today ? true : undefined,
            hours_used: Math.round(((t.total_logged_minutes ?? 0) / 60) * 10) / 10,
            on_hold_reason: t.onHoldReason?.label,
            subtasks: t._count?.subtasks || undefined,
          });
        }),
      };
    },

    async my_activity(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person);
      const toKey = dateKey(a.to) ?? istToday();
      const fromKey = dateKey(a.from) ?? new Date(Date.parse(toKey) - 30 * 86_400_000).toISOString().slice(0, 10);
      const lo = new Date(`${fromKey}T00:00:00+05:30`);
      const hi = new Date(Date.parse(`${toKey}T00:00:00+05:30`) + 86_400_000);
      const rows = await prisma.activityLogEntry.findMany({ where: { actorId: person, createdAt: { gte: lo, lt: hi } }, orderBy: { createdAt: 'desc' }, take: 1500, select: { action: true, createdAt: true, task: { select: { title: true } } } });
      // actions that only a manager or admin can take; everything else is everyday work
      const MANAGER_KINDS = /^(marks_decided|marked_overdue|outcome_adjusted|reassigned|reopened|approval_|request_decided|review_|sent_back|archived|unarchived|collaborator_removed|time_log_updated)/;
      const human = (x: string) => x.replace(/_/g, ' ');
      const byAction = new Map<string, number>();
      const byMonth = new Map<string, number>();
      let everyday = 0;
      let managerLevel = 0;
      for (const r of rows) {
        byAction.set(r.action, (byAction.get(r.action) ?? 0) + 1);
        const m = r.createdAt.toISOString().slice(0, 7);
        byMonth.set(m, (byMonth.get(m) ?? 0) + 1);
        if (MANAGER_KINDS.test(r.action)) managerLevel++; else everyday++;
      }
      const prof = await loadProfile(prisma, { ...user, sub: person } as AccessTokenPayload).catch(() => null);
      return trim({
        period: { from: fromKey, to: toKey },
        total_actions: rows.length,
        everyday_work_actions: everyday,
        manager_or_admin_actions: managerLevel,
        roles_held: prof?.roles,
        note: 'The activity history records what was done, not which role the person was acting as at that moment. Group by the kind of action: everyday work versus manager or admin actions, and show the roles the person holds.',
        by_kind: [...byAction].sort((x, y) => y[1] - x[1]).map(([k, n]) => ({ action: human(k), times: n, level: MANAGER_KINDS.test(k) ? 'manager or admin' : 'everyday work' })),
        by_month: [...byMonth].sort().map(([m, n]) => ({ month: m, actions: n })),
        most_recent: rows.slice(0, 20).map((r) => ({ what: human(r.action), task: r.task?.title, on: r.createdAt.toISOString().slice(0, 16).replace('T', ' ') })),
      });
    },

    async my_usage(user, a) {
      const person = str(a.person_id) ?? user.sub;
      if (person !== user.sub && !can(user, 'audit.view')) throw new ForbiddenException('You can only look at how you use Pulse yourself.');
      const days = Math.min(Math.max(Number(a.days) || 14, 1), 60);
      const since = new Date(Date.now() - days * 86_400_000);
      const [me, rows] = await Promise.all([
        prisma.user.findUnique({ where: { id: person }, select: { fullName: true, lastLoginAt: true } }),
        prisma.userActivity.findMany({ where: { userId: person, occurredAt: { gte: since } }, select: { kind: true, action: true, path: true, occurredAt: true }, orderBy: { occurredAt: 'desc' }, take: 3000 }),
      ]);
      const pages = new Map<string, number>();
      const activeDays = new Set<string>();
      for (const r of rows) {
        activeDays.add(r.occurredAt.toISOString().slice(0, 10));
        if (r.path) { const k = r.path.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'a task'); pages.set(k, (pages.get(k) ?? 0) + 1); }
      }
      return trim({ person: me?.fullName, last_sign_in: me?.lastLoginAt?.toISOString().slice(0, 16).replace('T', ' '), days_checked: days, active_days: activeDays.size, actions_recorded: rows.length, most_used_pages: [...pages].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([path, n]) => ({ page: path, times: n })) });
    },

    async my_requests_history(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person);
      const [actions, times, overtime, calls] = await Promise.all([
        prisma.taskActionRequest.findMany({ where: { requesterId: person }, orderBy: { createdAt: 'desc' }, take: 15, select: { actionType: true, status: true, reason: true, reviewerNote: true, createdAt: true, decidedAt: true, task: { select: { title: true } }, reviewer: { select: { fullName: true } } } }),
        prisma.taskTimeRequest.findMany({ where: { requesterId: person }, orderBy: { createdAt: 'desc' }, take: 15, select: { minutes: true, status: true, note: true, createdAt: true, task: { select: { title: true } } } }),
        prisma.overtimeRequest.findMany({ where: { userId: person }, orderBy: { createdAt: 'desc' }, take: 10, select: { day: true, minutes: true, status: true, task: { select: { title: true } } } }),
        prisma.callChangeRequest.findMany({ where: { requesterId: person }, orderBy: { createdAt: 'desc' }, take: 10, select: { status: true, createdAt: true, call: { select: { customerName: true } } } }),
      ]);
      const d = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : undefined);
      return trim({
        task_requests: actions.map((r) => ({ task: r.task?.title, asked_to: String(r.actionType).replace(/_/g, ' '), state: r.status, reason: r.reason, decided_by: r.reviewer?.fullName, their_message: r.reviewerNote, sent: d(r.createdAt), decided: d(r.decidedAt) })),
        more_time_requests: times.map((r) => ({ task: r.task?.title, hours: Math.round((r.minutes / 60) * 10) / 10, state: r.status, note: r.note, sent: d(r.createdAt) })),
        overtime_requests: overtime.map((r) => ({ task: r.task?.title, day: r.day, hours: Math.round((r.minutes / 60) * 10) / 10, state: r.status })),
        call_change_requests: calls.map((r) => ({ call: r.call?.customerName, state: r.status, sent: d(r.createdAt) })),
      });
    },

    async my_comments(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person);
      const limit = Math.min(Math.max(Number(a.limit) || 15, 1), 40);
      const rows = await prisma.taskComment.findMany({ where: { authorId: person, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: limit, select: { body: true, createdAt: true, task: { select: { title: true } } } });
      const plain = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
      return { count_shown: rows.length, notes: rows.map((r) => ({ task: r.task?.title, on: r.createdAt.toISOString().slice(0, 10), text: plain(r.body) })) };
    },

    async attention_items(user) {
      const res: any = await monitoring.attention(user);
      return trim({
        sections: (res.sections ?? []).map((x: any) => ({ title: x.title, count: x.count, hint: x.hint, items: (x.items ?? []).slice(0, 12).map((i: any) => ({ what: i.label, detail: i.detail })) })),
      });
    },

    async team_health(user) {
      if (!isLeader(user)) throw new ForbiddenException('The team view is for managers and heads.');
      const res: any = await monitoring.team(user);
      return trim(res);
    },

    async leadership_scorecard(user, a) {
      const { from, to } = range(a);
      const rows = await leadership.list(user.sub, new Date(`${from}T00:00:00+05:30`), new Date(`${to}T23:59:59+05:30`));
      return trim({ period: { from, to }, people: rows });
    },

    async my_settings(user) {
      const [me, off] = await Promise.all([
        prisma.user.findUnique({ where: { id: user.sub }, select: { workCountry: true, workState: true, onboardedAt: true, manager: { select: { fullName: true } } } }),
        prisma.notificationPreference.findMany({ where: { userId: user.sub, enabled: false }, select: { type: true, channel: true } }),
      ]);
      return {
        work_location: me ? `${me.workState}, ${me.workCountry}` : undefined,
        reports_to: me?.manager?.fullName ?? 'nobody is set as the manager',
        switched_off: off.map((o) => ({ notification: o.type.replace(/_/g, ' '), channel: String(o.channel).replace(/_/g, ' ') })),
        note: off.length === 0 ? 'Every notification is on.' : 'Everything else is on. Settings, Alerts is where these are changed.',
      };
    },

    async task_time_logs(user, a) {
      const id = str(a.task_id);
      if (!id) return { error: 'task_id is required' };
      await tasks.get(user, id); // the same access check as opening the task
      const logs = await prisma.timeLog.findMany({ where: { taskId: id }, orderBy: { loggedAt: 'desc' }, take: 60, select: { minutes: true, note: true, loggedAt: true, user: { select: { fullName: true } } } });
      const total = logs.reduce((n, l) => n + l.minutes, 0);
      return trim({ total_hours: Math.round((total / 60) * 10) / 10, entries: logs.map((l) => ({ by: l.user?.fullName, on: l.loggedAt.toISOString().slice(0, 16).replace('T', ' '), minutes: l.minutes, note: l.note })) });
    },

    async audit_recent(user, a) {
      if (!can(user, 'audit.view')) throw new ForbiddenException('The activity history is for admins.');
      const limit = Math.min(Math.max(Number(a.limit) || 30, 1), 80);
      const person = str(a.person_id);
      const text = str(a.text);
      const rows = await prisma.userActivity.findMany({
        where: { ...(person ? { userId: person } : {}), ...(text ? { OR: [{ path: { contains: text, mode: 'insensitive' } }, { action: { contains: text, mode: 'insensitive' } }, { target: { contains: text, mode: 'insensitive' } }] } : {}) },
        orderBy: { occurredAt: 'desc' },
        take: limit,
        select: { userName: true, kind: true, action: true, path: true, target: true, occurredAt: true },
      });
      return trim(rows.map((r) => ({ who: r.userName, kind: r.kind, what: r.action, where: r.path?.split('?')[0], target: r.target, at: r.occurredAt.toISOString().slice(0, 16).replace('T', ' ') })));
    },

    async work_summary(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person, 'tasks');
      const { from, to } = range(a);
      const owner = await prisma.user.findUnique({ where: { id: person }, select: { fullName: true, workCountry: true, workState: true, primaryDepartmentId: true } });
      if (!owner) return { error: 'Person not found' };
      const lo = new Date(`${from}T00:00:00+05:30`);
      const hi = new Date(Date.parse(`${to}T00:00:00+05:30`) + 86_400_000);
      const day = (v: Date | null | undefined) => (v ? v.toISOString().slice(0, 10) : undefined);
      const sel = { id: true, title: true, dueDate: true, heldDays: true, graceDays: true, completedAt: true, startDate: true, parentTask: { select: { title: true, isGroup: true } }, status: { select: { label: true, category: true, key: true, requiresHoldReason: true, isReviewStatus: true } } } as const;
      const [finished, open] = await Promise.all([
        prisma.task.findMany({ where: { assigneeId: person, deletedAt: null, isGroup: false, completedAt: { gte: lo, lt: hi }, status: { category: 'done' } }, orderBy: { completedAt: 'desc' }, take: 80, select: sel }),
        prisma.task.findMany({ where: { assigneeId: person, deletedAt: null, isGroup: false, status: { category: { in: ['todo', 'in_progress'] } } }, orderBy: { dueDate: 'asc' }, take: 120, select: sel }),
      ]);
      const isSub = (t: { parentTask: { isGroup: boolean } | null }) => !!t.parentTask && !t.parentTask.isGroup;
      const stageOf = (st: { category: string; key: string | null; label: string; requiresHoldReason: boolean; isReviewStatus: boolean }) =>
        st.category === 'todo' ? 'to do' : st.requiresHoldReason ? 'on hold' : st.isReviewStatus || st.key === 'in_review' || /review/i.test(st.label) ? 'in review' : st.key === 'blocked' || /blocked/i.test(st.label) ? 'blocked' : 'in progress';
      const holidays = getOrgHolidays();
      const now = new Date();
      const openRows = open.map((t) => {
        const stage = stageOf(t.status);
        const eff = t.dueDate ? effectiveDueDate(t.dueDate, t.heldDays ?? 0, holidays) : null;
        const overdue = !!eff && stage !== 'on hold' && stage !== 'in review' && isOverdueOnBusinessDay(eff, now, holidays, t.graceDays ?? 1);
        return { title: t.title, is_subtask: isSub(t), part_of: isSub(t) ? t.parentTask!.title : undefined, stage, end: day(eff ?? undefined), overdue: overdue || undefined };
      });
      const byStage: Record<string, { tasks: number; subtasks: number }> = {};
      for (const r of openRows) { const b = (byStage[r.stage] ??= { tasks: 0, subtasks: 0 }); if (r.is_subtask) b.subtasks++; else b.tasks++; }
      const fin = finished.map((t) => ({ title: t.title, is_subtask: isSub(t), part_of: isSub(t) ? t.parentTask!.title : undefined, finished_on: day(t.completedAt) }));
      let callsInfo: unknown = null;
      try {
        const c: any = await calls_.summary(user, { owner_id: person, from, to });
        callsInfo = { total_calls: c.total_calls, total_minutes: c.total_minutes, hours: Math.round((c.total_minutes / 60) * 10) / 10, days: (c.by_day ?? []).map((d: any) => ({ date: d.date, calls: d.calls, minutes: d.minutes, customers: d.customers })) };
      } catch { callsInfo = { note: 'Calls are not available to the asker for this person.' }; }
      let hours: unknown = null;
      try {
        const ts: any = await timesheet.forUser(user, person, from, to);
        hours = { task_hours: Math.round(((ts.totals?.logged_minutes ?? 0) / 60) * 10) / 10, days_with_work: ts.totals?.days_with_work, working_days: ts.totals?.working_days };
      } catch { hours = null; }
      let score: unknown = null;
      try {
        await mayView(user, person, 'scorecard');
        const sc: any = await scorecards.getUserScorecard(person, owner.primaryDepartmentId, lo, new Date(hi.getTime() - 1000));
        score = sc ? { out_of_100: sc.overall_score, marks: sc.marks?.total } : null;
      } catch { score = null; }
      return trim({
        person: owner.fullName,
        period: { from, to },
        finished: {
          tasks_count: fin.filter((x) => !x.is_subtask).length,
          subtasks_count: fin.filter((x) => x.is_subtask).length,
          items: fin,
        },
        open_now: { by_stage: byStage, overdue_count: openRows.filter((r) => r.overdue).length, items: openRows.slice(0, 40) },
        customer_calls: callsInfo,
        hours_worked: hours,
        score,
        note: 'Tasks and subtasks are counted separately; always mention both. If the person has customer calls in the period, mention the count and offer details.',
      });
    },

    async get_task(user, a) {
      const id = str(a.task_id);
      if (!id) return { error: 'task_id is required' };
      const t: any = await tasks.get(user, id); // the same access check as opening the task
      const plain = (html: string) => (html ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
      const [collabs, files, approvals] = await Promise.all([
        prisma.taskCollaborator.findMany({ where: { taskId: t.id }, orderBy: { position: 'asc' }, select: { status: true, part: true, partDescription: true, user: { select: { fullName: true } } }, take: 20 }),
        prisma.taskAttachment.findMany({ where: { taskId: t.id }, orderBy: { createdAt: 'desc' }, take: 20, select: { fileName: true, createdAt: true, uploadedBy: { select: { fullName: true } } } }),
        prisma.approvalStep.count({ where: { taskId: t.id, status: 'pending' } }),
      ]);
      const [subs, notes, activity] = await Promise.all([
        prisma.task.findMany({ where: { parentTaskId: t.id, deletedAt: null }, select: { title: true, dueDate: true, status: { select: { label: true } }, assignee: { select: { fullName: true } } }, take: 30 }),
        prisma.taskComment.findMany({ where: { taskId: t.id, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 10, select: { body: true, createdAt: true, author: { select: { fullName: true } } } }),
        prisma.activityLogEntry.findMany({ where: { taskId: t.id }, orderBy: { createdAt: 'desc' }, take: 15, select: { action: true, createdAt: true, actor: { select: { fullName: true } } } }),
      ]);
      const day = (v: unknown) => (v ? new Date(v as string).toISOString().slice(0, 10) : undefined);
      return trim({
        task_id: t.id,
        title: t.title,
        description: plain(t.description ?? ''),
        status: t.status?.label,
        priority: t.priority?.label,
        owner: t.assignee?.fullName,
        created_by: t.createdBy?.fullName,
        department: t.department?.name,
        start: day(t.start_date),
        end: day(t.due_date),
        updated_end: day(t.effective_due_date),
        why_the_end_date_moved: (t.date_notes ?? []).map((n: any) => n.reason).filter(Boolean),
        estimate: t.estimate_value ? `${t.estimate_value} ${t.estimate_unit}` : undefined,
        hours_logged: Math.round(((t.total_logged_minutes ?? 0) / 60) * 10) / 10,
        hours_used_day_based: typeof t.worked_minutes === 'number' ? Math.round((t.worked_minutes / 60) * 10) / 10 : undefined,
        on_hold_reason: t.onHoldReason?.label,
        finished_on: day(t.completed_at),
        shared_with: collabs.map((c) => ({ who: c.user?.fullName, state: c.status, part: c.part, doing: c.partDescription })),
        attached_files: files.map((f) => ({ name: f.fileName, by: f.uploadedBy?.fullName, on: f.createdAt.toISOString().slice(0, 10) })),
        approvals_waiting: approvals || undefined,
        subtasks: subs.map((x) => ({ title: x.title, status: x.status?.label, owner: x.assignee?.fullName, end: day(x.dueDate) })),
        work_notes: notes.map((n) => ({ by: n.author?.fullName, on: day(n.createdAt), text: plain(n.body) })),
        recent_activity: activity.map((x) => ({ what: x.action.replace(/_/g, ' '), by: x.actor?.fullName, on: day(x.createdAt) })),
      });
    },

    async get_timesheet(user, a) {
      const person = str(a.person_id) ?? user.sub;
      const { from, to } = range(a);
      const res = await timesheet.forUser(user, person, from, to);
      return trim(res);
    },

    async get_scorecard(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person, 'scorecard');
      const { from, to } = range(a);
      const target = await prisma.user.findUnique({ where: { id: person }, select: { primaryDepartmentId: true, fullName: true } });
      if (!target) return { error: 'Person not found' };
      const sc = await scorecards.getUserScorecard(person, target.primaryDepartmentId, new Date(`${from}T00:00:00+05:30`), new Date(`${to}T23:59:59+05:30`));
      return sc ? trim({ person: target.fullName, ...(sc as object) }) : { note: 'No employee scorecard for this person. Managers and heads are judged on a leadership scorecard instead.' };
    },

    async get_leaderboard(user, a) {
      const { from, to } = range(a);
      const mine = await prisma.user.findUnique({ where: { id: user.sub }, select: { primaryDepartmentId: true } });
      const wanted = str(a.department) ?? str(a.department_id);
      const all = await prisma.department.findMany({ select: { id: true, name: true } });
      const visible = all.filter((d) => user.hasOrgWideRole || user.departmentIds.includes(d.id));
      const mineOnly = isLeader(user) ? visible.filter((d) => user.hasOrgWideRole || leaderDepts(user).includes(d.id) || d.id === mine?.primaryDepartmentId) : visible.filter((d) => d.id === mine?.primaryDepartmentId);
      let chosen = visible;
      if (wanted) {
        const hit = await findDept(wanted);
        if (!hit) return noDept(wanted);
        if (!mineOnly.some((d) => d.id === hit.id)) throw new ForbiddenException('That department is not available to you.');
        chosen = [hit];
      } else {
        chosen = mineOnly;
      }
      const out: unknown[] = [];
      for (const d of chosen) {
        const rows = await scorecards.getLeaderboard(d.id, new Date(`${from}T00:00:00+05:30`), new Date(`${to}T23:59:59+05:30`));
        out.push({ department: d.name, ranking: trim(rows) });
      }
      return { period: { from, to }, departments: out };
    },

    async get_calls_summary(user, a) {
      const person = str(a.person_id);
      const wantedDept = str(a.department);
      if (wantedDept && !person) {
        const dept = await findDept(wantedDept);
        if (!dept) return noDept(wantedDept);
        if (!user.hasOrgWideRole && !leaderDepts(user).includes(dept.id)) throw new ForbiddenException('That department is not available to you.');
        const { from, to } = range(a);
        return { department: dept.name, ...(trim(await calls.summary(user, { department_id: dept.id, from, to })) as object) };
      }
      if (person) await mayView(user, person, 'calls');
      const { from, to } = range(a);
      if (person || !isLeader(user)) return trim(await calls.summary(user, { owner_id: person ?? user.sub, from, to }));
      if (user.hasOrgWideRole) return trim(await calls.summary(user, { from, to }));
      // a manager of some departments only: their departments' calls plus their own
      const parts = await Promise.all([...leaderDepts(user).map((d) => calls.summary(user, { department_id: d, from, to })), calls.summary(user, { owner_id: user.sub, from, to })]);
      const people = new Map<string, any>();
      for (const p of parts) for (const row of p.by_person) people.set(row.owner_id, row);
      const by_person = [...people.values()].sort((x, y) => y.calls - x.calls);
      return trim({ total_calls: by_person.reduce((n, r) => n + r.calls, 0), total_minutes: by_person.reduce((n, r) => n + r.minutes, 0), by_person });
    },

    async list_calls(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person, 'calls');
      const { from, to } = range(a);
      const rows: any[] = await calls.list(user, { owner_id: person, from, to });
      const limit = Math.min(Math.max(Number(a.limit) || 30, 1), 60);
      const mins = (r: any) => Number(r.durationMinutes ?? r.duration_minutes ?? 0);
      const sorted = [...rows].sort((x, y) => mins(y) - mins(x));
      return trim({
        count: rows.length,
        total_minutes: rows.reduce((n, r) => n + mins(r), 0),
        longest: sorted[0] ? { customer: sorted[0].customerName, date: sorted[0].callDate, minutes: mins(sorted[0]) } : null,
        calls: rows.slice(0, limit).map((r) => ({ customer: r.customerName, date: r.callDate, minutes: mins(r), made_by: r.owner?.fullName, summary: r.description })),
      });
    },

    async marks_calculator(user, a) {
      const me = await prisma.user.findUnique({ where: { id: user.sub }, select: { primaryDepartmentId: true } });
      const wantedDept = str(a.department);
      const found = wantedDept ? await findDept(wantedDept) : null;
      if (wantedDept && !found) return noDept(wantedDept);
      const dept = found ?? (await prisma.department.findUnique({ where: { id: me?.primaryDepartmentId ?? '' }, select: { id: true, name: true } }));
      if (!dept) return { error: 'No department' };
      const unit = str(a.unit) === 'days' ? 'days' : 'hours';
      const value = Number(a.value) > 0 ? Number(a.value) : null;
      const n = Math.min(Math.max(Math.round(Number(a.working_days) || (unit === 'days' && value ? value : 1)), 1), 120);
      // a task of exactly n working days from the next working day, skipping weekends and company holidays (so n is n)
      const { start, due } = plannedSpan(n, getOrgHolidays(), new Date(`${istToday()}T00:00:00Z`));
      const prio = str(a.priority)?.toLowerCase();
      const byManager = !!a.given_by_manager;
      const worth = await scorecards.taskWorth({
        departmentId: dept.id,
        estimateUnit: unit,
        estimateValue: value ?? (unit === 'days' ? n : 8),
        startDate: start,
        dueDate: due,
        priority: prio ? { key: prio, label: prio } : null,
        assignedByHigher: byManager,
        group: !!a.group,
      });
      const cfg: any = await scorecards.getConfig();
      const s = cfg.settings;
      const styleKey = s.department_styles?.[dept.id] ?? defaultStyleForDepartment(dept.name);
      const style = { ...DEFAULT_SCORECARD_STYLES[styleKey as keyof typeof DEFAULT_SCORECARD_STYLES], ...(s.styles?.[styleKey] ?? {}) };
      const byDays = style.task_basis === 'days';
      const r2 = (v: number) => Math.round(v * 100) / 100;
      // exact numbers, rounded only when shown
      const W = worth.worth_exact;
      const share = (s.daily_share_pct ?? 85) / 100;
      const daily = W * share; // earned day by day while In Progress
      const finishing = W - daily; // paid when it is finished
      const onTime = 0; // finishing on time earns no extra bonus any more
      const lateFinishing = finishing * ((s.late_credit_pct ?? 100) / 100); // a late finish pays this share of the finishing marks
      const penalty = W * ((s.overdue_penalty_pct ?? 0) / 100) * (worth.priority_bonus_pct > 0 ? s.priority_overdue_multiplier ?? 2 : 1); // taken once for running past the end date
      const perFullDay = worth.effort_days_exact > 0 ? (W / Math.max(worth.effort_days_exact, 0.25)) * share : 0;
      const notes: string[] = ['Days on hold, in review, on leave or still in To do earn nothing.', 'Finishing early pays nothing extra: only the hours really worked are paid.'];
      if (byDays && worth.effort_days_exact <= 0.25) notes.push('A task counts for at least a quarter of a working day, however small its estimate.');
      if (byDays) notes.push('Marks follow the hours really worked: every started hour counts as a whole hour, and the day a task is finished counts as a whole 8 hours less the hours it waited that day.');
      if (prio && !byManager) notes.push('A priority only adds marks when a manager or higher gave the task to someone else; a task you create or take yourself gets none.');
      if (unit === 'hours') notes.push(`If the clocked time goes more than ${s.over_budget_tolerance_pct}% over the estimate, only ${s.over_budget_credit_pct}% of the marks are earned.`);
      notes.push(`A task reopened because the work was not right earns ${s.rework_credit_pct}% of its marks. Asking for 3 or more days and needing less than 40% of them takes ${s.underuse_deduction_pct}% off the finishing marks.`);
      return {
        department: dept.name,
        counted_by: byDays ? 'effort days: marks follow the work logged, a full working day of 8 hours earns a full day of marks' : 'one fixed value per task, earned day by day across the days the task runs',
        working_days_the_task_runs: n,
        task_worth_marks: r2(W),
        share_earned_while_in_progress_pct: s.daily_share_pct,
        marks_earned_while_in_progress_in_all: r2(daily),
        ...(byDays
          ? { marks_for_a_full_8_hour_day_of_work: r2(perFullDay), marks_per_hour_of_work: r2(perFullDay / 8) }
          : { marks_per_working_day_in_progress: r2(daily / n) }),
        marks_paid_on_finishing: r2(finishing),
        extra_for_finishing_on_time_note: 'Finishing on time earns no extra bonus. Finishing late takes off the overdue deduction. A task that runs past a month receives the finishing share of that month on its last working day.',
        total_if_finished_on_time: r2(W + onTime),
        finishing_marks_if_finished_late: r2(lateFinishing),
        deduction_if_overdue_marks: r2(penalty),
        total_if_finished_late: r2(daily + lateFinishing - penalty),
        subtasks: 'A subtask is worth like any task by its own days In Progress (the same marks a day); its main task gives up those hours but keeps a small share (10% by default) of the marks for them, and earns its full day when no subtask is worked. No limit on how many subtasks count.',
        notes,
      };
    },

    async team_overview(user, a) {
      if (!isLeader(user)) throw new ForbiddenException('The team view is for managers and heads.');
      const wantedDept = str(a.department_id) ?? str(a.department);
      const found = wantedDept ? await findDept(wantedDept) : null;
      if (wantedDept && !found) return noDept(wantedDept);
      if (found && !user.hasOrgWideRole && !leaderDepts(user).includes(found.id)) throw new ForbiddenException('That department is not available to you.');
      const dept = found?.id;
      const { from, to } = range(a);
      const people = await prisma.user.findMany({
        where: { isActive: true, AND: [scopeUsers(user), dept ? { primaryDepartmentId: dept } : {}] },
        select: { id: true, fullName: true, primaryDepartment: { select: { name: true } } },
        orderBy: { fullName: 'asc' },
        take: 300,
      });
      const ids = people.map((p) => p.id);
      const open = await prisma.task.findMany({
        where: { deletedAt: null, assigneeId: { in: ids }, parentTaskId: null, status: { category: { in: ['todo', 'in_progress'] } } },
        select: { assigneeId: true, dueDate: true, heldDays: true, status: { select: { category: true, isReviewStatus: true, requiresHoldReason: true, key: true } } },
        take: 30000,
      });
      const done = await prisma.task.groupBy({
        by: ['assigneeId'],
        where: { deletedAt: null, assigneeId: { in: ids }, parentTaskId: null, completedAt: { gte: new Date(`${from}T00:00:00+05:30`), lt: new Date(Date.parse(`${to}T00:00:00+05:30`) + 86_400_000) } },
        _count: { _all: true },
      });
      const doneBy = new Map(done.map((d) => [d.assigneeId, d._count._all]));
      // hours worked and calls per person, from the same timesheet the app shows (so the numbers always agree), for teams of a sensible size
      const sheets = new Map<string, { hours: number; calls: number; call_hours: number }>();
      if (people.length <= 40) {
        await Promise.all(people.map(async (p) => {
          try {
            const t: any = await timesheet.forUser(user, p.id, from, to);
            sheets.set(p.id, { hours: Math.round(((t.totals?.logged_minutes ?? 0) / 60) * 10) / 10, calls: t.totals?.calls ?? 0, call_hours: Math.round(((t.totals?.call_minutes ?? 0) / 60) * 10) / 10 });
          } catch { /* a sheet this person may not see is simply left out */ }
        }));
      }
      const today = Date.parse(istToday());
      const rows = people.map((p) => {
        const mine = open.filter((t) => t.assigneeId === p.id);
        const overdue = mine.filter((t) => !t.status.isReviewStatus && !t.status.requiresHoldReason && t.dueDate && Date.parse(t.dueDate.toISOString().slice(0, 10)) + (t.heldDays ?? 0) * 86_400_000 < today).length;
        return { person_id: p.id, name: p.fullName, department: p.primaryDepartment?.name ?? 'No department', open_tasks: mine.length, in_progress: mine.filter((t) => t.status.category === 'in_progress' && !t.status.requiresHoldReason).length, on_hold: mine.filter((t) => t.status.requiresHoldReason).length, in_review: mine.filter((t) => t.status.isReviewStatus).length, overdue, finished_in_period: doneBy.get(p.id) ?? 0, hours_worked: sheets.get(p.id)?.hours, calls_made: sheets.get(p.id)?.calls, call_hours: sheets.get(p.id)?.call_hours };
      });
      const byDept = new Map<string, { department: string; people: number; open_tasks: number; in_progress: number; on_hold: number; in_review: number; overdue: number; finished_in_period: number; hours_worked: number; calls_made: number }>();
      for (const r of rows) {
        const d = byDept.get(r.department) ?? { department: r.department, people: 0, open_tasks: 0, in_progress: 0, on_hold: 0, in_review: 0, overdue: 0, finished_in_period: 0, hours_worked: 0, calls_made: 0 };
        d.people++; d.open_tasks += r.open_tasks; d.in_progress += r.in_progress; d.on_hold += r.on_hold; d.in_review += r.in_review; d.overdue += r.overdue; d.finished_in_period += r.finished_in_period; d.hours_worked = Math.round((d.hours_worked + (r.hours_worked ?? 0)) * 10) / 10; d.calls_made += r.calls_made ?? 0;
        byDept.set(r.department, d);
      }
      return {
        period: { from, to },
        ...(found ? { department_matched: found.name } : {}),
        ...(rows.length === 0 ? { empty: `${found ? `The department ${found.name}` : 'This'} has no active people you can see, so there is nothing to report. Say that plainly in one sentence (and who leads it, if known). Never say data could not be found.` } : {}),
        note: 'Counts are main tasks (subtasks are not counted separately). Overdue excludes tasks waiting for review or on hold.',
        totals: { people: rows.length, people_with_no_open_tasks: rows.filter((r) => r.open_tasks === 0).map((r) => r.name), open_tasks: rows.reduce((x, r) => x + r.open_tasks, 0), in_progress: rows.reduce((x, r) => x + r.in_progress, 0), on_hold: rows.reduce((x, r) => x + r.on_hold, 0), in_review: rows.reduce((x, r) => x + r.in_review, 0), overdue: rows.reduce((x, r) => x + r.overdue, 0), finished_in_period: rows.reduce((x, r) => x + r.finished_in_period, 0) },
        departments: [...byDept.values()],
        people: rows,
      };
    },

    async my_requests(user) {
      const rows = await reminders.mine(user);
      return { count: rows.length, requests: trim(rows) };
    },

    async requests_to_answer(user) {
      if (!isLeader(user)) throw new ForbiddenException('Requests to answer are for managers and heads.');
      const safe = async (fn: () => Promise<unknown>) => { try { return await fn(); } catch { return []; } };
      const [changes, time, actions, marks, overtime] = await Promise.all([
        safe(() => tasks.listChangeRequests(user)),
        safe(() => tasks.listPendingTimeRequests(user)),
        safe(() => tasks.listPendingActionRequests(user)),
        safe(() => tasks.listPendingMarks(user)),
        safe(() => tasks.pendingOvertime(user)),
      ]);
      return trim({ date_or_owner_changes: changes, more_time: time, archive_delete_or_call: actions, marks_decisions: marks, overtime });
    },

    async search_tasks(user, a) {
      const limit = Math.min(Math.max(Number(a.limit) || 30, 1), 100);
      const status = str(a.status_category);
      const dept = str(a.department) ? await findDept(str(a.department)!) : null;
      if (str(a.department) && !dept) return noDept(str(a.department));
      // a name asked in words ("the vendor contract review task"): drop filler words
      const phrase = (str(a.text) ?? '').replace(/\b(the|my|task|tasks|subtask|subtasks|a|an|called|named|about)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      const q: any = { q: phrase || undefined, overdue: a.overdue ? 'true' : undefined, limit: 200, sort: 'due_date' };
      if (!isLeader(user)) q.assignee_id = [user.sub];
      else if (dept) {
        if (!user.hasOrgWideRole && !leaderDepts(user).includes(dept.id)) throw new ForbiddenException('That department is not available to you.');
        q.department_id = dept.id;
      } else if (!user.hasOrgWideRole) {
        const own = leaderDepts(user);
        if (own.length === 1) q.department_id = own[0];
      }
      let res: any = await tasks.list(user, q as never);
      if (phrase && !(res.items ?? []).length) {
        // no title contains those words: the closest titles (typing slips, words in another order)
        const every: any = await tasks.list(user, { ...q, q: undefined } as never);
        const close = bestMatches(phrase, (every.items ?? []) as any[], (x) => x.title ?? '', { threshold: 0.6, limit: 8 });
        if (close.length) res = { items: close.map((c) => c.item) };
      }
      let items: any[] = res.items ?? [];
      if (!user.hasOrgWideRole && isLeader(user) && !q.department_id) items = items.filter((t) => leaderDepts(user).includes(t.department?.id) || t.assignee?.id === user.sub);
      if (status) items = items.filter((t) => t.status?.category === status);
      const day = (v: unknown) => (v ? new Date(v as string).toISOString().slice(0, 10) : undefined);
      return {
        count: items.length,
        tasks: items.slice(0, limit).map((t) => trim({ task_id: t.id, title: t.title, status: t.status?.label, owner: t.assignee?.fullName, department: t.department?.name, end: day(t.effective_due_date ?? t.due_date), finished_on: day(t.completed_at) })),
      };
    },

    async my_leave(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person);
      const rows = await prisma.userLeave.findMany({ where: { userId: person }, orderBy: { fromDate: 'desc' }, take: 40, select: { fromDate: true, toDate: true, note: true } });
      const today = istToday();
      const d = (x: Date) => x.toISOString().slice(0, 10);
      return {
        upcoming_or_now: rows.filter((r) => d(r.toDate) >= today).map((r) => ({ from: d(r.fromDate), to: d(r.toDate), note: r.note })),
        past: rows.filter((r) => d(r.toDate) < today).slice(0, 15).map((r) => ({ from: d(r.fromDate), to: d(r.toDate), note: r.note })),
      };
    },

    async holidays(user, a) {
      const me = await prisma.user.findUnique({ where: { id: user.sub }, select: { workCountry: true, workState: true } });
      const cal = await prisma.holidayCalendar.findFirst({ where: { country: me?.workCountry ?? undefined, state: me?.workState ?? undefined }, select: { id: true } }) ?? (await prisma.holidayCalendar.findFirst({ select: { id: true } }));
      if (!cal) return { holidays: [] };
      const year = Number(a.year) || 0;
      const today = new Date(istToday() + 'T00:00:00Z');
      const rows = await prisma.holiday.findMany({
        where: { calendarId: cal.id, ...(year ? { date: { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) } } : { date: { gte: today } }) },
        orderBy: { date: 'asc' },
        take: 40,
        select: { date: true, name: true },
      });
      return { holidays: rows.map((r) => ({ date: r.date.toISOString().slice(0, 10), name: r.name })) };
    },

    async org_structure(user) {
      const me = await prisma.user.findUnique({ where: { id: user.sub }, select: { manager: { select: { fullName: true, email: true } } } });
      const reports = isLeader(user)
        ? await prisma.user.findMany({ where: { managerId: user.sub, isActive: true }, select: { fullName: true, primaryDepartment: { select: { name: true } } }, take: 100 })
        : [];
      const all = await prisma.department.findMany({ select: { id: true, name: true } });
      const visible = all.filter((d) => user.hasOrgWideRole || user.departmentIds.includes(d.id));
      const counts = await prisma.user.groupBy({ by: ['primaryDepartmentId'], where: { isActive: true, primaryDepartmentId: { in: visible.map((d) => d.id) } }, _count: { _all: true } });
      const n = new Map(counts.map((c) => [c.primaryDepartmentId, c._count._all]));
      const leaders = await prisma.userRole.findMany({ where: { role: { name: { in: ['Head', 'Manager'] } }, user: { isActive: true } }, select: { departmentOverride: true, role: { select: { name: true } }, user: { select: { fullName: true } } } });
      const leadersOf = (deptId: string) => leaders.filter((l) => l.departmentOverride === deptId).map((l) => `${l.user.fullName} (${l.role.name})`);
      return {
        my_manager: me?.manager ? { name: me.manager.fullName, email: me.manager.email } : 'nobody is set as the manager',
        my_direct_reports: reports.map((r) => ({ name: r.fullName, department: r.primaryDepartment?.name })),
        departments: visible.map((d) => ({ name: d.name, people: isLeader(user) ? n.get(d.id) ?? 0 : undefined, led_by: leadersOf(d.id) })),
      };
    },

    async my_access(user) {
      const profile = await loadProfile(prisma, user);
      const groups = new Map<string, string[]>();
      for (const key of user.permissions) {
        const info = (PERMISSION_INFO as Record<string, { label: string; group: string }>)[key];
        if (!info) continue;
        groups.set(info.group, [...(groups.get(info.group) ?? []), info.label]);
      }
      const grants = Object.entries(user.grants ?? {}).map(([feature, g]: [string, any]) => ({ feature, everyone: !!g.org, departments: g.departmentIds?.length ?? 0, people: g.personIds?.length ?? 0 }));
      return { who: profile, can_do: [...groups].map(([group, labels]) => ({ area: group, abilities: labels })), extra_access_given: grants, is_manager_level: isLeader(user), sees_whole_organisation: user.hasOrgWideRole };
    },

    async my_notifications(user, a) {
      const rows = await prisma.notification.findMany({
        where: { userId: user.sub, channel: 'in_app', clearedAt: null, ...(a.unread_only ? { isRead: false } : {}) },
        orderBy: [{ isRead: 'asc' }, { createdAt: 'desc' }],
        take: 15,
        select: { type: true, payload: true, isRead: true, createdAt: true },
      });
      return rows.map((r) => ({ about: r.type.replace(/_/g, ' '), task: (r.payload as any)?.taskTitle, from: (r.payload as any)?.requesterName ?? (r.payload as any)?.actorName, note: (r.payload as any)?.note ?? (r.payload as any)?.reason, read: r.isRead, on: r.createdAt.toISOString().slice(0, 10) }));
    },

    async my_recognition(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person, 'scorecard');
      const since = new Date(Date.now() - 90 * 86_400_000);
      const [got, gave] = await Promise.all([
        prisma.kudos.findMany({ where: { toId: person, createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 15, select: { message: true, createdAt: true, byManager: true } }),
        person === user.sub ? prisma.kudos.count({ where: { fromId: person, createdAt: { gte: since } } }) : Promise.resolve(null),
      ]);
      return { last_90_days: true, thanks_received: got.map((k) => ({ message: k.message.slice(0, 200), on: k.createdAt.toISOString().slice(0, 10), from_a_manager: k.byManager })), thanks_given: gave };
    },

    async my_overtime(user, a) {
      const person = str(a.person_id) ?? user.sub;
      await mayView(user, person);
      const rows = await prisma.overtimeRequest.findMany({ where: { userId: person }, orderBy: { createdAt: 'desc' }, take: 20, select: { day: true, endDay: true, minutes: true, status: true, task: { select: { title: true } } } });
      return rows.map((r) => ({ task: r.task?.title, day: r.endDay ? `${r.day} to ${r.endDay}` : r.day, hours: Math.round((r.minutes / 60) * 10) / 10, state: r.status }));
    },

    async reference_info(user) {
      const me = await prisma.user.findUnique({ where: { id: user.sub }, select: { primaryDepartmentId: true } });
      const dept = me?.primaryDepartmentId;
      const [priorities, statuses, reasons] = await Promise.all([
        prisma.priorityDefinition.findMany({ where: { isActive: true, OR: [{ departmentId: null }, { departmentId: dept }] }, orderBy: { displayOrder: 'asc' }, select: { label: true } }),
        prisma.workflowStatus.findMany({ where: { workflow: { OR: [{ departmentId: null }, { departmentId: dept }] } } as never, orderBy: { displayOrder: 'asc' }, select: { label: true, category: true, requiresHoldReason: true, isReviewStatus: true }, take: 30 }).catch(() => [] as { label: string; category: string }[]),
        prisma.onHoldReason.findMany({ where: { isActive: true }, orderBy: { label: 'asc' }, select: { label: true } }),
      ]);
      const sla = can(user, 'sla.view')
        ? (await prisma.sLAPolicy.findMany({ where: { isActive: true }, take: 20, select: { name: true, responseTimeMinutes: true, resolutionTimeMinutes: true } })).map((x) => ({ name: x.name, respond_within_hours: Math.round((x.responseTimeMinutes / 60) * 10) / 10, resolve_within_hours: Math.round((x.resolutionTimeMinutes / 60) * 10) / 10 }))
        : undefined;
      return trim({ priorities: priorities.map((x) => x.label), statuses: [...new Map((statuses as any[]).map((x) => [x.label, x])).values()].map((x: any) => ({ name: x.label, stage: x.category, needs_a_hold_reason: x.requiresHoldReason || undefined, is_review: x.isReviewStatus || undefined })), on_hold_reasons: reasons.map((x) => x.label), response_time_rules: sla });
    },

    async saved_reports(user) {
      const rows = await prisma.savedReport.findMany({ where: { OR: [{ createdById: user.sub }, { visibility: 'org' as never }] }, orderBy: { updatedAt: 'desc' }, take: 25, select: { name: true, visibility: true, createdBy: { select: { fullName: true } } } }).catch(async () => prisma.savedReport.findMany({ where: { createdById: user.sub }, take: 25, select: { name: true, visibility: true, createdBy: { select: { fullName: true } } } }));
      return rows.map((r) => ({ name: r.name, shared: r.visibility, made_by: r.createdBy?.fullName }));
    },

    async admin_overview(user) {
      if (!can(user, 'role.manage')) throw new ForbiddenException('The admin overview is for admins.');
      const [people, bugs, archived] = await Promise.all([
        prisma.user.count({ where: { isActive: true } }),
        prisma.bugReport.findMany({ where: { resolvedAt: null }, orderBy: { createdAt: 'desc' }, take: 8, select: { description: true, createdAt: true, reporter: { select: { fullName: true } } } }),
        prisma.task.count({ where: { deletedAt: { not: null } } }),
      ]);
      return { active_people: people, archived_tasks: archived, open_bug_reports: bugs.map((b) => ({ from: b.reporter?.fullName, on: b.createdAt.toISOString().slice(0, 10), text: b.description.slice(0, 160) })) };
    },

    async find_app_data(user, a) {
      const text = str(a.text) ?? '';
      const hits = searchCatalog(text, 8);
      return {
        note: 'Call read_app with one of these paths. Replace :id style parts with a real id from an earlier answer. If read_app says the person has no access, tell them so plainly.',
        pages: (hits.length ? hits : APP_CATALOG.slice(0, 8)).map((e) => ({ path: e.path, area: e.area, holds: e.what, filters: e.params })),
      };
    },

    async read_app(user, a, ctx) {
      return gatewayAnswer(await readApp(ctx?.token, a.path, str(a.filters) ?? a.query));
    },

    async system_health(user, a) {
      if (!can(user, 'bug_report.manage') && !can(user, 'role.manage')) throw new ForbiddenException('System health is for admins.');
      if (!health?.issues || !health?.checks) return { error: 'System health is not available right now.' };
      const days = Math.min(Math.max(Number(a.days) || 1, 1), 30);
      const [overview, list, latest, misses] = await Promise.all([
        health.issues.overview(),
        health.issues.list({ status: 'open', days, pageSize: 8 }),
        health.checks.latest(),
        prisma.assistantInteraction.count({ where: { flagged: true, review: 'open' } }),
      ]);
      return trim({
        open_problems: overview.open,
        serious_open: overview.serious,
        new_in_last_day: overview.new_today,
        fixed_problems_that_came_back: overview.regressed,
        people_affected_last_day: overview.people_affected_24h,
        problems: list.issues.map((i) => ({ title: i.title, how_serious: i.severity, where: i.source, times: i.occurrences, people: i.usersAffected, last_seen: i.lastSeenAt.toISOString(), explained: i.aiSummary ?? undefined })),
        self_checks: latest ? { all_passing: latest.ok, last_run: latest.started_at, checks: latest.results.map((r) => ({ name: r.label, result: r.status, detail: r.detail })) } : 'not run yet',
        assistant_questions_to_review: misses,
        where_to_look: 'Admin, System health',
      });
    },

    async app_updates(_user, a) {
      const n = Math.min(Math.max(Number(a.limit) || 12, 1), 30);
      const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
      return APP_UPDATES.slice(0, n).map((u) => ({ date: fmt(u.date), title: u.title, summary: u.text.split('. ')[0].replace(/\.$/, '') + '.', full_text: u.text, note: 'Use summary for lists; use full_text only when the person asks for detail.' }));
    },
  };
  this_search = tools.search_tasks;
  return tools;
}
