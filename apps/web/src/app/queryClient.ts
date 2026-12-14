import { MutationCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@taskapp/api-client';
import { toast } from '../lib/toast/toast-store';
import { showOneTaskNoticeIfApplicable } from '../lib/toast/one-task-notice';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Keep staleTime short so polling intervals can fire correctly.
      // Data is never shown stale for more than 5s — real-time tasks use refetchInterval.
      staleTime: 20_000,
      // going back to a page seen in the last half hour shows it at once and refreshes it quietly, instead of the loader again
      gcTime: 30 * 60_000,
      retry: 1,
      // Refetch on tab focus + network reconnect (P1-02 §4 — eliminates the stale-list bug
      // where a task assigned while the user was in another tab doesn't appear on return).
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    },
  },
  // Global error surfacing (docs/10-OPEN-DECISIONS.md §M9) — every useMutation call in the app
  // gets a toast on failure without each hook needing its own onError. UNAUTHENTICATED is
  // excluded: apiClient's onAuthFailure already redirects to /login for that case, so a toast
  // would just flash pointlessly mid-navigation. A mutation can still add its own onError for
  // anything needing bespoke handling — this only fires as a fallback alongside it.
  mutationCache: new MutationCache({
    // Anything that changes a task, a date or a request also changes what the scorecards, dashboards, SLA and reports show, so those
    // refresh as soon as the change is saved (only the ones on screen are fetched again).
    onSuccess: () => {
      // Anything saved anywhere can change what other pages show (a new subtask appears in the scorecard, a decision clears a request, a role
      // changes a menu), so everything on screen is fetched again; only the pages that are open are actually reloaded.
      queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'whats-new' });
    },
    onError: (error, variables, _context, mutation) => {
      if (error instanceof ApiError && (error.code === 'UNAUTHENTICATED' || error.code === 'CANCELLED')) return;
      // Starting a second task is explained in a pop-up rather than a passing toast.
      // (the retry re-runs the same move once the pop-up has put the other task on hold)
      const run = mutation.options.mutationFn;
      if (showOneTaskNoticeIfApplicable(error, run ? async () => { await (run as (v: unknown) => Promise<unknown>)(variables); queryClient.invalidateQueries({ queryKey: ['tasks'] }); queryClient.invalidateQueries({ queryKey: ['dashboards'] }); } : undefined)) return;
      const message = error instanceof Error ? error.message : 'Something went wrong';
      toast.error(message);
    },
  }),
});
