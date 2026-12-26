import { Link, useLocation } from 'react-router-dom';
import { useCurrentTask } from '../lib/utils/currentTask';
import { useTask, useEmployeeTimesheetDetail, useUsers } from '../features/tasks/hooks';
import { useReport, useReports } from '../features/reports/hooks';
import { userSlug, reportIdFromRef } from '../lib/utils/refs';

const STATIC_LABELS: Record<string, string> = {
  // Task views
  tasks: 'Tasks',
  board: 'Kanban',
  'my-tasks': 'My Tasks',
  kanban: 'Kanban',
  timeline: 'Timeline',
  // Timesheet
  timesheet: 'Timesheet',
  timesheets: 'Timesheet',
  employees: 'Employees',
  employee: 'Employee',
  // Team & people
  team: 'Team',
  scorecard: 'Scorecard',
  calls: 'Customer Calls',
  leaderboard: 'Leaderboard',
  // Reports
  reports: 'Reports',
  builder: 'Report Builder',
  // Common
  edit: 'Edit',
  settings: 'Settings',
  notifications: 'Notifications',
  'bug-reports': 'Bug Reports',
  'system-health': 'System Health',
  issues: 'Issues',
  assistant: 'Assistant',
  checks: 'Self-checks',
  performance: 'Performance',
  // Admin sections
  admin: 'Admin',
  departments: 'Departments',
  roles: 'Roles and Permissions',
  users: 'Users',
  'custom-fields': 'Custom Fields',
  workflows: 'Workflows',
  priorities: 'Priorities and Fields',
  sla: 'SLA Policies',
  organization: 'Organisation Settings',
  'access-log': 'Access History',
  'org-tree': 'Org tree',
  notify: 'Notify',
  'archived-tasks': 'Archived Tasks',
  holidays: 'Holidays',
  'holiday-calendars': 'Holiday Calendars',
  'on-hold-reasons': 'On-Hold Reasons',
  'scorecard-weights': 'Scorecard Weights',
  integrations: 'Integrations',
  'org-settings': 'Org Settings',
  'user-settings': 'Profile Settings',
};

const TASK_PAGES = new Set(['board', 'timeline', 'timesheet', 'subtasks']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Full-path breadcrumbs with dynamic label resolution for tasks, employees, reports, etc.
 * Raw database UUIDs are never exposed in the navigation UI.
 */
export function Breadcrumbs() {
  const location = useLocation();
  const segments = location.pathname.split('/').filter(Boolean);

  // 1. Task detail dynamic resolution
  const taskIdSegment = segments[0] === 'tasks' && segments[1] && UUID_RE.test(segments[1]) ? segments[1] : undefined;
  const { data: task } = useTask(taskIdSegment);
  const openTask = useCurrentTask();

  // 2. Employee timesheet / detail dynamic resolution
  const employeeIndex = segments.findIndex((s) => s === 'employees' || s === 'employee');
  const employeeIdSegment =
    employeeIndex !== -1 && segments[employeeIndex + 1] && UUID_RE.test(segments[employeeIndex + 1])
      ? segments[employeeIndex + 1]
      : undefined;
  const { data: employeeTimesheet } = useEmployeeTimesheetDetail(employeeIdSegment);
  const { data: allUsers } = useUsers(undefined, true);

  // 3. Saved report dynamic resolution
  const reportIdSegment = segments[0] === 'reports' && segments[1] && UUID_RE.test(segments[1]) ? segments[1] : undefined;
  const { data: report } = useReport(reportIdSegment);

  const userList = ((allUsers as unknown) as Array<{ id: string; fullName?: string; full_name?: string; email?: string }>) || [];
  // the list of saved reports is only needed for names on the reports pages (people without report access never ask for it)
  const { data: allReports } = useReports(segments[0] === 'reports');
  const reportList = ((allReports as unknown) as Array<{ id: string; name: string }>) || [];
  const employeeUser = employeeIdSegment ? userList.find((u) => u.id === employeeIdSegment) : undefined;
  const resolvedEmployeeName =
    employeeTimesheet?.[0]?.assignee_name ||
    employeeUser?.fullName ||
    employeeUser?.email ||
    'Employee Detail';

  const crumbs: { label: string; to: string }[] = [{ label: 'Home', to: '/' }];
  let path = '';
  const inTimesheet = segments[0] === 'tasks' && segments[1] === 'timesheet';

  for (let idx = 0; idx < segments.length; idx++) {
    const segment = segments[idx];
    path += `/${segment}`;

    // The timesheet reads "Home / Timesheet / person": the first two parts of its address are not pages, so they get no link.
    if (inTimesheet && idx < 2) continue;
    if (inTimesheet && idx === 2) {
      crumbs.push({ label: 'Timesheet', to: path });
      continue;
    }

    if (UUID_RE.test(segment)) {
      if (segment === taskIdSegment) {
        crumbs.push({ label: task?.title ?? 'Task Details', to: path });
        continue;
      }
      if (segment === employeeIdSegment) {
        crumbs.push({ label: resolvedEmployeeName, to: path });
        continue;
      }
      if (segment === reportIdSegment) {
        crumbs.push({ label: report?.name ?? 'Report View', to: path });
        continue;
      }
      // Check if it's a known user ID (e.g. /admin/users/:id)
      const userMatch = userList.find((u) => u.id === segment);
      if (userMatch) {
        crumbs.push({ label: userMatch.fullName || userMatch.email || 'User Profile', to: path });
        continue;
      }
      // Never expose raw UUID in UI — use clean contextual fallback
      const prevSegment = segments[idx - 1];
      const fallbackLabel =
        prevSegment === 'departments'
          ? 'Department Details'
          : prevSegment === 'roles'
            ? 'Role Details'
            : 'Details';
      crumbs.push({ label: fallbackLabel, to: path });
      continue;
    }

    // a task (and its subtask) is shown by its real name; the address only holds the lower-case version
    if (segments[0] === 'tasks' && (idx === 1 || idx === 2) && !TASK_PAGES.has(segment) && segments[1] !== 'timesheet') {
      const real = segments.length >= 3 && idx === 1 ? openTask?.parentTitle : openTask?.title;
      crumbs.push({ label: real ?? segment.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()), to: path });
      continue;
    }
    // readable addresses: a person (after Scorecard or Employees) or a saved report (after Reports)
    const before = segments[idx - 1];
    if ((before === 'scorecard' || before === 'employees' || before === 'employee') && !STATIC_LABELS[segment]) {
      const person = userList.find((u) => userSlug(u) === segment);
      if (person) {
        crumbs.push({ label: person.full_name || person.fullName || person.email || segment, to: path });
        continue;
      }
    }
    if (before === 'reports' && !STATIC_LABELS[segment]) {
      const rid = reportIdFromRef(segment, reportList);
      const rep = reportList.find((r) => r.id === rid);
      if (rep) {
        crumbs.push({ label: rep.name, to: path });
        continue;
      }
    }

    crumbs.push({ label: STATIC_LABELS[segment] ?? segment.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()), to: path });
  }

  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-[0.82rem]" style={{ color: 'var(--text-faint)' }}>
      {crumbs.map((crumb, i) => (
        <span key={crumb.to} className="flex items-center gap-1.5">
          {i > 0 && <span aria-hidden>/</span>}
          {i === crumbs.length - 1 ? (
            <span className="font-bold" style={{ color: 'var(--text-primary)' }}>{crumb.label}</span>
          ) : (
            <Link to={crumb.to} className="font-medium hover:underline" style={{ color: 'var(--text-muted)' }}>
              {crumb.label}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}
