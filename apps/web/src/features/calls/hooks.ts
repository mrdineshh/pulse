import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CallInput, CallProposedChange } from '@taskapp/shared-types';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';

export type CallFilters = { department_id?: string; owner_id?: string; from?: string; to?: string; pending_details?: boolean; q?: string };

export function useCalls(filters: CallFilters) {
  return useQuery({ queryKey: ['calls', filters], queryFn: () => apiClient.calls.list(filters), refetchInterval: 60_000 });
}

/** Calls per person and per day for a period, for the timesheet and the timeline. */
export function useCallsSummary(params: { department_id?: string; owner_id?: string; from?: string; to?: string; team?: '1' }, enabled = true) {
  return useQuery({ queryKey: ['calls', 'summary', params], queryFn: () => apiClient.calls.summary(params), enabled, refetchInterval: 60_000 });
}

export function usePendingCallChanges(enabled = true) {
  return useQuery({ queryKey: ['calls', 'pending-changes'], queryFn: () => apiClient.calls.pendingChanges(), enabled, refetchInterval: 60_000 });
}

function useInvalidateCalls() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['calls'] });
}

export function useCreateCall() {
  const invalidate = useInvalidateCalls();
  return useMutation({
    mutationFn: (input: CallInput) => apiClient.calls.create(input),
    onSuccess: () => { invalidate(); toast.success('Call logged'); },
  });
}

export function useUpdateCall() {
  const invalidate = useInvalidateCalls();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<CallInput> }) => apiClient.calls.update(id, input),
    onSuccess: () => { invalidate(); toast.success('Call saved'); },
  });
}

export function useDeleteCall() {
  const invalidate = useInvalidateCalls();
  return useMutation({
    mutationFn: (id: string) => apiClient.calls.remove(id),
    onSuccess: () => { invalidate(); toast.success('Call deleted'); },
  });
}

export function useRequestCallChange() {
  const invalidate = useInvalidateCalls();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: CallProposedChange & { reason: string } }) => apiClient.calls.requestChange(id, input),
    onSuccess: () => { invalidate(); toast.success('Change request sent to your manager'); },
  });
}

export function useDecideCallChange() {
  const invalidate = useInvalidateCalls();
  return useMutation({
    mutationFn: ({ requestId, decision, note }: { requestId: string; decision: 'approved' | 'rejected'; note?: string }) =>
      apiClient.calls.decideChange(requestId, decision, note),
    onSuccess: (_r, v) => { invalidate(); toast.success(v.decision === 'approved' ? 'Change approved and applied' : 'Change rejected'); },
  });
}

/** The server takes up to 200 tasks at a time; "Select all" on a busy month can be more, so they go in turns. */
const CONVERT_AT_A_TIME = 200;

export function useConvertTasksToCalls() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (taskIds: string[]) => {
      const all = await apiClient.calls.convertTasks(taskIds.slice(0, CONVERT_AT_A_TIME));
      for (let i = CONVERT_AT_A_TIME; i < taskIds.length; i += CONVERT_AT_A_TIME) {
        const next = await apiClient.calls.convertTasks(taskIds.slice(i, i + CONVERT_AT_A_TIME));
        all.succeeded += next.succeeded;
        all.failed += next.failed;
        all.results.push(...next.results);
      }
      return all;
    },
    // also after a failure part way: some may already have been converted
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['calls'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}
