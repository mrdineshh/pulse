import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';

// --- Departments ---
export function useDepartmentsAdmin() {
  return useQuery({ queryKey: ['departments'], queryFn: () => apiClient.departments.list() });
}
export function useCreateDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; slug: string; description?: string }) => apiClient.departments.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['departments'] });
      toast.success('Department created');
    },
  });
}
export function useRemoveDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.departments.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['departments'] });
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      toast.success('Department removed. It is switched off and can be turned back on any time.');
    },
  });
}
export function useUpdateDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => apiClient.departments.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['departments'] });
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['user-access'] });
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['roles'] });
      toast.success('Department updated');
    },
  });
}

// --- Roles ---
export function useRoles(enabled = true) {
  return useQuery({ queryKey: ['roles'], queryFn: () => apiClient.roles.list(), enabled });
}
export function usePermissionKeys() {
  return useQuery({ queryKey: ['permissions'], queryFn: () => apiClient.roles.permissions() });
}
export function useCreateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; description?: string; department_id?: string | null; permission_keys?: string[] }) =>
      apiClient.roles.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['roles'] });
      toast.success('Role created');
    },
  });
}
export function useUpdateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => apiClient.roles.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['roles'] });
      toast.success('Role updated');
    },
  });
}
export function useDeleteRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.roles.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['roles'] });
      toast.success('Role deleted');
    },
  });
}

// --- Users ---
export function useUsersAdmin() {
  return useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiClient.users.list({ is_active: true }),
  });
}
/** Everyone, active or not — the Users page needs deactivated accounts so they can be reactivated. */
export function useAllUsersAdmin() {
  return useQuery({
    queryKey: ['admin-users', 'all'],
    queryFn: () => apiClient.users.list(),
  });
}
export function useInviteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      email: string;
      full_name: string;
      primary_department_id: string;
      work_country: string;
      work_state: string;
      manager_id?: string;
      role_ids?: string[];
      department_ids?: string[];
    }) => apiClient.users.invite(data as never),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['user-access'] });
      toast.success('User added — they can now sign in with their Google account');
    },
  });
}
export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => apiClient.users.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['user-access'] });
      toast.success('User updated');
    },
  });
}
export function useDeactivateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.users.deactivate(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['user-access'] });
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success('User deactivated — their tasks and history are preserved');
    },
  });
}
export function useReactivateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.users.update(id, { is_active: true }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['user-access'] });
      qc.invalidateQueries({ queryKey: ['users'] });
      toast.success('User reactivated');
    },
  });
}
export function useAssignRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, roleId, departmentId }: { userId: string; roleId: string; departmentId?: string }) =>
      apiClient.roles.assignToUser(userId, roleId, departmentId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['user-access'] });
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['roles'] });
      qc.invalidateQueries({ queryKey: ['departments'] });
      toast.success('Role assigned');
    },
  });
}
export function useRemoveRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, roleId, departmentId }: { userId: string; roleId: string; departmentId?: string | null }) =>
      apiClient.roles.removeFromUser(userId, roleId, departmentId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['user-access'] });
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['roles'] });
      qc.invalidateQueries({ queryKey: ['departments'] });
      toast.success('Role removed');
    },
  });
}

// --- Custom fields ---
export function useCustomFieldsAdmin(departmentId?: string) {
  return useQuery({ queryKey: ['custom-fields', departmentId], queryFn: () => apiClient.customFields.list(departmentId) });
}
export function useCreateCustomField() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => apiClient.customFields.create(data as never),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['custom-fields'] });
      toast.success('Custom field created');
    },
  });
}
export function useUpdateCustomField() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => apiClient.customFields.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['custom-fields'] });
      toast.success('Custom field updated');
    },
  });
}
export function useDeleteCustomField() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.customFields.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['custom-fields'] });
      toast.success('Custom field deleted');
    },
  });
}

// --- Workflows ---
export function useWorkflowsAdmin() {
  return useQuery({ queryKey: ['workflows'], queryFn: () => apiClient.workflows.list() });
}
export function useWorkflowStatusesAdmin(workflowId?: string) {
  return useQuery({
    queryKey: ['workflows', workflowId, 'statuses'],
    queryFn: () => apiClient.workflows.statuses(workflowId!),
    enabled: !!workflowId,
  });
}
export function useWorkflowTransitionsAdmin(workflowId?: string) {
  return useQuery({
    queryKey: ['workflows', workflowId, 'transitions'],
    queryFn: () => apiClient.workflows.transitions(workflowId!),
    enabled: !!workflowId,
  });
}
export function useCreateWorkflow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; department_id?: string | null; is_default?: boolean }) => apiClient.workflows.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows'] });
      toast.success('Workflow created');
    },
  });
}
export function useAddStatus(workflowId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => apiClient.workflows.addStatus(workflowId, data as never),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows', workflowId, 'statuses'] });
      toast.success('Status added');
    },
  });
}
export function useUpdateStatus(workflowId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => apiClient.workflows.updateStatus(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows', workflowId, 'statuses'] });
      toast.success('Status updated');
    },
  });
}
export function useRemoveStatus(workflowId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.workflows.removeStatus(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows', workflowId, 'statuses'] });
      toast.success('Status removed');
    },
  });
}
export function useAddTransition(workflowId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { from_status_id: string; to_status_id: string; required_permission?: string | null; requires_approval?: boolean }) =>
      apiClient.workflows.addTransition(workflowId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows', workflowId, 'transitions'] });
      toast.success('Transition added');
    },
  });
}
export function useUpdateTransition(workflowId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: { required_permission?: string | null; requires_approval?: boolean } }) =>
      apiClient.workflows.updateTransition(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows', workflowId, 'transitions'] });
      toast.success('Transition updated');
    },
  });
}
export function useUpdateWorkflow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => apiClient.workflows.update(id, data as never),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows'] });
      toast.success('Workflow updated');
    },
  });
}
export function useRemoveTransition(workflowId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.workflows.removeTransition(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows', workflowId, 'transitions'] });
      toast.success('Transition removed');
    },
  });
}

// --- Priorities ---
export function usePrioritiesAdmin() {
  return useQuery({ queryKey: ['priorities-admin'], queryFn: () => apiClient.priorities.list() });
}
export function useCreatePriority() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => apiClient.priorities.create(data as never),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['priorities-admin'] });
      toast.success('Priority created');
    },
  });
}
export function useUpdatePriority() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => apiClient.priorities.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['priorities-admin'] });
      toast.success('Priority updated');
    },
  });
}
export function useDeletePriority() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.priorities.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['priorities-admin'] });
      toast.success('Priority deleted');
    },
  });
}

// --- Integration settings ---
export function useIntegrationSetting(key: string) {
  return useQuery({ queryKey: ['integration-settings', key], queryFn: () => apiClient.integrationSettings.get(key) });
}
export function useUpsertIntegrationSetting(key: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ config, secret }: { config: Record<string, unknown>; secret?: string }) =>
      apiClient.integrationSettings.upsert(key, config, secret),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['integration-settings', key] });
      toast.success('Integration settings saved');
    },
  });
}
export function useTestIntegrationSetting(key: string) {
  return useMutation({ mutationFn: () => apiClient.integrationSettings.test(key) });
}

// --- Organization ---
export function useOrganizationSettings() {
  return useQuery({ queryKey: ['organization-settings'], queryFn: () => apiClient.organization.get() });
}
export function useUpdateOrganizationSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => apiClient.organization.update(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['organization-settings'] });
      toast.success('Organization settings saved');
    },
  });
}

// --- v1.1: SLA policies ---
export function useSLAPolicies(includeInactive = false) {
  return useQuery({ queryKey: ['sla-policies', includeInactive], queryFn: () => apiClient.slaPolicies.list(undefined, includeInactive) });
}
export function useSLASummary() {
  return useQuery({ queryKey: ['sla-summary'], queryFn: () => apiClient.slaPolicies.summary(), refetchInterval: 60_000 });
}
export function useCreateSLAPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => apiClient.slaPolicies.create(data as never),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sla-policies'] });
      qc.invalidateQueries({ queryKey: ['sla-summary'] });
      toast.success('SLA policy created');
    },
  });
}
export function useUpdateSLAPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => apiClient.slaPolicies.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sla-policies'] });
      qc.invalidateQueries({ queryKey: ['sla-summary'] });
      toast.success('SLA policy updated');
    },
  });
}
export function useDeleteSLAPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.slaPolicies.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sla-policies'] });
      qc.invalidateQueries({ queryKey: ['sla-summary'] });
      toast.success('SLA policy deleted');
    },
  });
}

// --- Holiday calendars (docs/10-OPEN-DECISIONS.md §G2) ---
export function useHolidayCalendars() {
  return useQuery({ queryKey: ['holiday-calendars'], queryFn: () => apiClient.holidayCalendars.list() });
}
export function useCreateHolidayCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { country: string; state: string }) => apiClient.holidayCalendars.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['holiday-calendars'] });
      qc.invalidateQueries({ queryKey: ['org-holidays'] });
      toast.success('Holiday calendar created');
    },
  });
}
export function useDeleteHolidayCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.holidayCalendars.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['holiday-calendars'] });
      qc.invalidateQueries({ queryKey: ['org-holidays'] });
      toast.success('Holiday calendar deleted');
    },
  });
}
export function useAddHoliday() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ calendarId, data }: { calendarId: string; data: { date: string; name: string } }) =>
      apiClient.holidayCalendars.addHoliday(calendarId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['holiday-calendars'] });
      qc.invalidateQueries({ queryKey: ['org-holidays'] });
      toast.success('Holiday added');
    },
  });
}
export function useBulkAddHolidays() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ calendarId, holidays }: { calendarId: string; holidays: { date: string; name: string }[] }) =>
      apiClient.holidayCalendars.bulkAddHolidays(calendarId, holidays),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ['holiday-calendars'] });
      qc.invalidateQueries({ queryKey: ['org-holidays'] });
      const skipped = result.submitted - result.created;
      toast.success(skipped > 0 ? `${result.created} holidays added (${skipped} already existed)` : `${result.created} holidays added`);
    },
  });
}
export function useRemoveHoliday() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ calendarId, holidayId }: { calendarId: string; holidayId: string }) =>
      apiClient.holidayCalendars.removeHoliday(calendarId, holidayId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['holiday-calendars'] });
      qc.invalidateQueries({ queryKey: ['org-holidays'] });
      toast.success('Holiday removed');
    },
  });
}

export function useSyncHolidays() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.holidayCalendars.syncNow(),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['holiday-calendars'] });
      qc.invalidateQueries({ queryKey: ['org-holidays'] });
      qc.invalidateQueries({ queryKey: ['org-holidays'] });
      toast.success(r.added > 0 ? `${r.added} new holiday${r.added > 1 ? 's' : ''} added` : 'Holidays are up to date');
    },
  });
}

// --- Per-user access (the "Manage access" panel) ---
export function useUserAccess(userId: string | null) {
  return useQuery({ queryKey: ['user-access', userId], queryFn: () => apiClient.userAccess.get(userId!), enabled: !!userId });
}

/** Runs one access change, then refreshes everything that shows people, roles or departments. */
export function useAccessAction<V>(fn: (v: V) => Promise<unknown>, message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const key of ['user-access', 'admin-users', 'users', 'roles', 'departments']) qc.invalidateQueries({ queryKey: [key] });
      toast.success(message);
    },
  });
}
