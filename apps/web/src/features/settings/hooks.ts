import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationPreference } from '@taskapp/shared-types';
import { apiClient } from '../../lib/api-client/client';
import { useSessionStore } from '../../lib/auth/session-store';
import { toast } from '../../lib/toast/toast-store';

export function useUpdateProfile() {
  const setCurrentUser = useSessionStore((s) => s.setCurrentUser);
  const currentUser = useSessionStore((s) => s.currentUser);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { full_name?: string; avatar_url?: string | null }) => apiClient.me.update(data),
    onSuccess: (_result, vars) => {
      if (currentUser) setCurrentUser({ ...currentUser, ...(vars.avatar_url === null ? { ...vars, avatar_url: undefined } : vars) } as typeof currentUser);
      qc.invalidateQueries({ queryKey: ['avatars'] });
      toast.success('Profile updated');
    },
  });
}

/** Role-toggle (docs/10-OPEN-DECISIONS.md §G3) — presentation lens only; permissions stay the
 * full union of every role the user holds, so this never needs a token refresh, just a
 * currentUser update plus a re-fetch of anything whose content depends on active role. */
export function useSetActiveRole() {
  const setCurrentUser = useSessionStore((s) => s.setCurrentUser);
  const currentUser = useSessionStore((s) => s.currentUser);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roleId: string) => apiClient.me.setActiveRole(roleId),
    onSuccess: async (result) => {
      try {
        const me = await apiClient.me.get();
        if (me) setCurrentUser(me as any);
      } catch {
        if (currentUser) setCurrentUser({ ...currentUser, active_role_id: result.active_role_id });
      }
      // Everything the new view may see or do has changed: drop every cached list and refetch what is on screen,
      // so the switch takes effect immediately without reloading the page.
      // reset, not just refresh: nothing fetched for the old role may stay on screen (counts, lists, people), so everything is cleared and loaded again
      await qc.resetQueries();
    },
  });
}

const PREFERENCES_KEY = ['notification-preferences'];

export function useNotificationPreferences() {
  return useQuery({ queryKey: PREFERENCES_KEY, queryFn: () => apiClient.me.notificationPreferences() });
}

export function useUpdateNotificationPreference() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NotificationPreference | NotificationPreference[]) => apiClient.me.updateNotificationPreferences(Array.isArray(input) ? input : [input]),
    // Optimistic update: the checkbox is bound directly to query-cache data, so without this
    // it visually snaps back to its old state for the round-trip before the invalidated query
    // refetches — looks like the click didn't register even though it did.
    onMutate: async (input) => {
      const entries = Array.isArray(input) ? input : [input];
      await qc.cancelQueries({ queryKey: PREFERENCES_KEY });
      const previous = qc.getQueryData<NotificationPreference[]>(PREFERENCES_KEY);
      qc.setQueryData<NotificationPreference[]>(PREFERENCES_KEY, (current) =>
        (current ?? []).map((p) => entries.find((e) => e.type === p.type && e.channel === p.channel) ?? p),
      );
      return { previous };
    },
    onError: (_err, _entry, context) => {
      if (context?.previous) qc.setQueryData(PREFERENCES_KEY, context.previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: PREFERENCES_KEY }),
  });
}
