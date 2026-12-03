import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';

const key = (taskId: string) => ['tasks', taskId, 'collaborators'];

export function useCollaboration(taskId: string | undefined, enabled = true) {
  return useQuery({ queryKey: key(taskId ?? ''), queryFn: () => apiClient.collaborators.list(taskId!), enabled: !!taskId && enabled, refetchInterval: 30_000 });
}

export function useCollaboratorInvites() {
  return useQuery({ queryKey: ['collaborator-invites'], queryFn: () => apiClient.collaborators.invites(), refetchInterval: 30_000 });
}

/** After any collaboration change the task itself changes too (owner, status, who is working), so refresh both. */
function useRefresh(taskId: string) {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: key(taskId) });
    qc.invalidateQueries({ queryKey: ['tasks'] });
    qc.invalidateQueries({ queryKey: ['collaborator-invites'] });
    qc.invalidateQueries({ queryKey: ['dashboards'] });
  };
}

export function useAddCollaborators(taskId: string) {
  const refresh = useRefresh(taskId);
  return useMutation({
    mutationFn: (v: { user_ids: string[]; my_part?: string; part_note?: string; part_days?: Record<string, number> }) => apiClient.collaborators.add(taskId, v),
    onSuccess: (_r, v) => { refresh(); toast.success(v.user_ids.length === 1 ? 'Invitation sent' : `${v.user_ids.length} invitations sent`); },
  });
}

/** Group project: people are added at once. */
export function useAddMembers(taskId: string) {
  const refresh = useRefresh(taskId);
  return useMutation({
    mutationFn: (userIds: string[]) => apiClient.collaborators.addMembers(taskId, userIds),
    onSuccess: (_r, v) => { refresh(); toast.success(v.length === 1 ? 'Added to the project' : `${v.length} people added to the project`); },
  });
}

export function useRespondToInvite(taskId: string) {
  const refresh = useRefresh(taskId);
  return useMutation({
    mutationFn: (v: { accept: boolean; part_description?: string }) => apiClient.collaborators.respond(taskId, v.accept, v.part_description),
    onSuccess: (_r, v) => { refresh(); toast.success(v.accept ? 'You joined the task' : 'Invitation declined'); },
  });
}

export function useUpdateCollaboratorPart(taskId: string) {
  const refresh = useRefresh(taskId);
  return useMutation({
    mutationFn: (v: { userId: string; part_description?: string; planned_start?: string | null; planned_end?: string | null }) =>
      apiClient.collaborators.updatePart(taskId, v.userId, { part_description: v.part_description, planned_start: v.planned_start, planned_end: v.planned_end }),
    onSuccess: () => { refresh(); toast.success('Saved'); },
  });
}

export function useFinishPart(taskId: string) {
  const refresh = useRefresh(taskId);
  return useMutation({
    mutationFn: (partDescription?: string) => apiClient.collaborators.finishPart(taskId, partDescription),
    onSuccess: (r) => {
      refresh();
      toast.success(r.outcome === 'completed' ? 'Your part is done and the task is completed' : r.outcome === 'handed_over' ? (r.on_hold ? 'Your part is done. No days are left for the next person, so the task is on hold until a manager gives more days.' : 'Your part is done. The next person has been told.') : 'Your part is done. Waiting for the invited people to respond.');
    },
  });
}

export function useRemoveCollaborator(taskId: string) {
  const refresh = useRefresh(taskId);
  return useMutation({
    mutationFn: (userId: string) => apiClient.collaborators.remove(taskId, userId),
    onSuccess: () => { refresh(); toast.success('Removed'); },
  });
}
