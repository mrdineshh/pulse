import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { lazy, Suspense, useState, useEffect, type ComponentType } from 'react';
import { queryClient } from './queryClient';
import { Shell } from './Shell';
import { RequireAuth } from './RequireAuth';
import { LoginPage } from '../features/auth/LoginPage';
import { useBootstrapSession } from '../features/auth/useBootstrapSession';
import { OnboardingModal, needsFirstTimeSetup } from '../components/OnboardingModal';
import { DepartmentPickerModal, shouldShowDepartmentPicker } from '../components/DepartmentPickerModal';
import { useSessionStore } from '../lib/auth/session-store';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { StartingUp, ConnectionProblem, PageLoading } from '../components/StartScreens';
import { MyTasksPage } from '../pages/dashboard/MyTasksPage';
import { TaskListPage } from '../pages/tasks/TaskListPage';
import { CallsRedirect } from '../pages/calls/CallsRedirect';
import { TaskDetailPage } from '../pages/tasks/TaskDetailPage';
import { SubtasksPage } from '../pages/tasks/SubtasksPage';
import { NotificationsPage } from '../pages/notifications/NotificationsPage';
import { PageLoaderHost } from '../components/ui/PageLoaderHost';
import { NativeBridge } from './NativeBridge';

/** A page's code is fetched when first opened. If that fetch fails for a moment (a blink in the connection), try again before giving up. */
function lazyPage<T extends { default: ComponentType<any> }>(load: () => Promise<T>) {
  return lazy(async () => {
    for (let i = 0; ; i++) {
      try {
        return await load();
      } catch (e) {
        if (i >= 2) throw e;
        await new Promise((r) => setTimeout(r, 700 * (i + 1)));
      }
    }
  });
}

// Route-level code splitting: the shell, login and the daily-driver task pages load up front; reports
// (charts), admin console, timeline and the rest are fetched when first visited.
const KanbanBoardPage = lazyPage(() => import('../pages/tasks/KanbanBoardPage').then((m) => ({ default: m.KanbanBoardPage })));
const SLAAdminPage = lazyPage(() => import('../pages/admin/SLAAdminPage').then((m) => ({ default: m.SLAAdminPage })));
const ReportsListPage = lazyPage(() => import('../pages/reports/ReportsListPage').then((m) => ({ default: m.ReportsListPage })));
const ReportBuilderPage = lazyPage(() => import('../pages/reports/ReportBuilderPage').then((m) => ({ default: m.ReportBuilderPage })));
const ReportViewerPage = lazyPage(() => import('../pages/reports/ReportViewerPage').then((m) => ({ default: m.ReportViewerPage })));
const SettingsPage = lazyPage(() => import('../pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const RequestsPage = lazyPage(() => import('../pages/requests/RequestsPage').then((m) => ({ default: m.RequestsPage })));
const ArchivedTasksAdminPage = lazyPage(() => import('../pages/admin/ArchivedTasksAdminPage').then((m) => ({ default: m.ArchivedTasksAdminPage })));
const AdminLayout = lazyPage(() => import('../pages/admin/AdminLayout').then((m) => ({ default: m.AdminLayout })));
const AdminHomePage = lazyPage(() => import('../pages/admin/AdminHomePage').then((m) => ({ default: m.AdminHomePage })));
const DepartmentsAdminPage = lazyPage(() => import('../pages/admin/DepartmentsAdminPage').then((m) => ({ default: m.DepartmentsAdminPage })));
const RolesAdminPage = lazyPage(() => import('../pages/admin/RolesAdminPage').then((m) => ({ default: m.RolesAdminPage })));
const UsersAdminPage = lazyPage(() => import('../pages/admin/UsersAdminPage').then((m) => ({ default: m.UsersAdminPage })));
const OrgTreeAdminPage = lazyPage(() => import('../pages/admin/OrgTreeAdminPage').then((m) => ({ default: m.OrgTreeAdminPage })));
const WorkflowsAdminPage = lazyPage(() => import('../pages/admin/WorkflowsAdminPage').then((m) => ({ default: m.WorkflowsAdminPage })));
const PrioritiesAdminPage = lazyPage(() => import('../pages/admin/PrioritiesAdminPage').then((m) => ({ default: m.PrioritiesAdminPage })));
const IntegrationsAdminPage = lazyPage(() => import('../pages/admin/IntegrationsAdminPage').then((m) => ({ default: m.IntegrationsAdminPage })));
const ScorecardUserPage = lazyPage(() => import('../pages/scorecard/ScorecardPage').then((m) => ({ default: m.ScorecardUserPage })));
const ScorecardPage = lazyPage(() => import('../pages/scorecard/ScorecardPage').then((m) => ({ default: m.ScorecardPage })));
const TimelinePage = lazyPage(() => import('../pages/tasks/TimelinePage').then((m) => ({ default: m.TimelinePage })));
const EmployeeTimesheetPage = lazyPage(() => import('../pages/tasks/EmployeeTimesheetPage').then((m) => ({ default: m.EmployeeTimesheetPage })));
const EmployeeDetailPage = lazyPage(() => import('../pages/tasks/EmployeeDetailPage').then((m) => ({ default: m.EmployeeDetailPage })));
const NotifyAdminPage = lazyPage(() => import('../pages/admin/NotifyAdminPage').then((m) => ({ default: m.NotifyAdminPage })));
const AccessLogAdminPage = lazyPage(() => import('../pages/admin/AccessLogAdminPage').then((m) => ({ default: m.AccessLogAdminPage })));
const SystemHealthPage = lazyPage(() => import('../pages/admin/SystemHealthPage').then((m) => ({ default: m.SystemHealthPage })));
const AdminBugReportsPage = lazyPage(() => import('../pages/admin/AdminBugReportsPage').then((m) => ({ default: m.AdminBugReportsPage })));
const OrgSettingsAdminPage = lazyPage(() => import('../pages/admin/OrgSettingsAdminPage').then((m) => ({ default: m.OrgSettingsAdminPage })));

// the still logo from index.html stays on screen while the app starts; later page changes show nothing for a blink, then the beating logo
const PageFallback = PageLoading;

// Once the app is up and the browser is idle, fetch the other pages' code so moving between them is instant.
const PRELOADS = [
  () => import('../pages/tasks/KanbanBoardPage'),
  () => import('../pages/tasks/TimelinePage'),
  () => import('../pages/tasks/EmployeeTimesheetPage'),
  () => import('../pages/tasks/EmployeeDetailPage'),
  () => import('../pages/scorecard/ScorecardPage'),
  () => import('../pages/reports/ReportsListPage'),
  () => import('../pages/settings/SettingsPage'),
  () => import('../pages/reports/ReportViewerPage'),
  () => import('../pages/reports/ReportBuilderPage'),
];
const ADMIN_PRELOADS = [
  () => import('../pages/admin/AdminLayout'),
  () => import('../pages/admin/AdminHomePage'),
  () => import('../pages/admin/UsersAdminPage'),
  () => import('../pages/admin/DepartmentsAdminPage'),
  () => import('../pages/admin/RolesAdminPage'),
  () => import('../pages/admin/OrgTreeAdminPage'),
  () => import('../pages/admin/WorkflowsAdminPage'),
  () => import('../pages/admin/PrioritiesAdminPage'),
  () => import('../pages/admin/SLAAdminPage'),
  () => import('../pages/admin/OrgSettingsAdminPage'),
  () => import('../pages/admin/ArchivedTasksAdminPage'),
  () => import('../pages/admin/IntegrationsAdminPage'),
  () => import('../pages/admin/AccessLogAdminPage'),
  () => import('../pages/admin/NotifyAdminPage'),
  () => import('../pages/admin/AdminBugReportsPage'),
  () => import('../pages/admin/SystemHealthPage'),
];
function preloadPages(admin: boolean) {
  const run = () => (admin ? [...PRELOADS, ...ADMIN_PRELOADS] : PRELOADS).forEach((load, i) => setTimeout(() => void load().catch(() => undefined), i * 400));
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (idle) idle(run, { timeout: 4000 });
  else setTimeout(run, 2000);
}

function AppRoutes() {
  const { failed, retry } = useBootstrapSession();
  const bootstrapped = useSessionStore((s) => s.bootstrapped);
  const currentUser = useSessionStore((s) => s.currentUser);
  const [showDeptPicker, setShowDeptPicker] = useState(false);
  // Only someone brand new goes through set-up. The server remembers who has, so signing in again never asks again.
  const firstTime = needsFirstTimeSetup(currentUser as { onboarded?: boolean } | null);

  // Only regular employees choose their own department — Admins, Management, Heads and Managers
  // get theirs from an Admin (the API refuses self-service changes for those roles).
  useEffect(() => {
    const brandNew = (currentUser as { onboarding_kind?: string } | null)?.onboarding_kind !== 'existing';
    if (firstTime && brandNew && Array.isArray(currentUser?.roles) && currentUser!.roles.length > 0 && currentUser!.roles.every((r) => r.name === 'Employee')) {
      setShowDeptPicker(shouldShowDepartmentPicker(currentUser!.id));
    } else {
      setShowDeptPicker(false);
    }
  }, [currentUser?.id, firstTime]);

  useEffect(() => {
    if (bootstrapped && currentUser) preloadPages(!!currentUser.permissions?.includes('department.manage'));
  }, [bootstrapped, currentUser?.id]);

  if (failed) return <ConnectionProblem onRetry={retry} />;
  if (!bootstrapped) return <StartingUp />;

  return (
    <>
    <Suspense fallback={<PageFallback />}>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<Shell />}>
          <Route index element={<MyTasksPage />} />
          <Route path="calls" element={<CallsRedirect />} />
          <Route path="tasks" element={<TaskListPage />} />
          <Route path="tasks/board" element={<Navigate to="/tasks?view=board" replace />} />
          <Route path="tasks/timeline" element={<TimelinePage />} />
          {/* /tasks/timesheet on its own is not a page: without this it would be read as the address of a task */}
          <Route path="tasks/timesheet" element={<Navigate to="/tasks/timesheet/employees" replace />} />
          <Route path="tasks/timesheet/employees" element={<EmployeeTimesheetPage />} />
          <Route path="tasks/timesheet/employees/:userId" element={<EmployeeDetailPage />} />
          <Route path="tasks/:id/subtasks" element={<SubtasksPage />} />
          <Route path="tasks/:id" element={<TaskDetailPage />} />
          <Route path="tasks/:id/:sub" element={<TaskDetailPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="requests" element={<RequestsPage />} />
          <Route path="monitoring" element={<Navigate to="/" replace />} />
          <Route path="scorecard" element={<ScorecardPage />} />
          <Route path="scorecard/:userId" element={<ScorecardUserPage />} />
          <Route path="reports" element={<ReportsListPage />} />
          <Route path="reports/builder" element={<ReportBuilderPage />} />
          <Route path="reports/:id" element={<ReportViewerPage />} />
          <Route path="reports/:id/edit" element={<ReportBuilderPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="admin" element={<AdminLayout />}>
            <Route index element={<AdminHomePage />} />
            <Route path="departments" element={<DepartmentsAdminPage />} />
            <Route path="roles" element={<RolesAdminPage />} />
            <Route path="users" element={<UsersAdminPage />} />
            <Route path="org-tree" element={<OrgTreeAdminPage />} />
            <Route path="custom-fields" element={<Navigate to="/admin/priorities" replace />} />
            <Route path="workflows" element={<WorkflowsAdminPage />} />
            <Route path="priorities" element={<PrioritiesAdminPage />} />
            <Route path="archived-tasks" element={<ArchivedTasksAdminPage />} />
            <Route path="integrations" element={<IntegrationsAdminPage />} />
            <Route path="sla" element={<SLAAdminPage />} />
            <Route path="holidays" element={<Navigate to="/admin/organization?part=holidays" replace />} />
            <Route path="on-hold-reasons" element={<Navigate to="/admin/organization?part=on-hold" replace />} />
            <Route path="organization" element={<OrgSettingsAdminPage />} />
            <Route path="organization/workflows" element={<Navigate to="/admin/workflows" replace />} />
            <Route path="organization/priorities" element={<Navigate to="/admin/priorities" replace />} />
            <Route path="scorecard-weights" element={<Navigate to="/admin/organization?part=scorecard" replace />} />
            <Route path="notify" element={<NotifyAdminPage />} />
            <Route path="access-log" element={<AccessLogAdminPage />} />
            <Route path="bug-reports" element={<AdminBugReportsPage />} />
            <Route path="system-health" element={<SystemHealthPage />} />
            <Route path="system-health/:tab" element={<SystemHealthPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
    {/* First sign-in only: department first (non-skippable), then the short set-up */}
    {firstTime && showDeptPicker && <DepartmentPickerModal onDone={() => setShowDeptPicker(false)} />}
    {firstTime && !showDeptPicker && <OnboardingModal />}
    </>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AppRoutes />
          <PageLoaderHost />
          <NativeBridge />
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
