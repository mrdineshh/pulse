import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';
import { isUuid, taskPath } from '../../lib/utils/taskPath';
import { setCurrentTask } from '../../lib/utils/currentTask';
import { useTask } from './hooks';
import { ContentLoader } from '../../components/ui/ContentLoader';

type Loaded = { id: string; title?: string; parent_task?: { title?: string | null } | null };

/**
 * Resolves the address of /tasks/:id (or /tasks/:id/:sub for a subtask) to the task's uuid, so the pages below keep working with a real id.
 * The address is the task's name. The exact task is known from the browser history when a link inside Pulse was clicked; a copied link
 * is looked up by name, and an old uuid or "<name>-<number>" link still works. Either way the address bar is rewritten to the plain name.
 */
export function TaskRoute({ suffix = '', children }: { suffix?: string; children: (id: string) => ReactNode }) {
  const { id: ref, sub } = useParams<{ id: string; sub?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const stateId = (location.state as { taskId?: string } | null)?.taskId;
  const knownId = isUuid(stateId) ? stateId : isUuid(ref) ? ref : undefined;
  // A broken link such as /tasks/undefined (some link built from a missing id) is not a task: it goes back to the list instead of asking the server for it.
  const brokenRef = ref === 'undefined' || ref === 'null';

  // The page's own query fetches the same task under the same key, so this adds no request.
  const byId = useTask(knownId);
  const byName = useQuery({
    queryKey: ['task-ref', ref, sub ?? ''],
    queryFn: () => (sub ? apiClient.tasks.get(sub, ref) : apiClient.tasks.get(ref!)),
    enabled: !!ref && !knownId && !brokenRef,
    staleTime: Infinity,
    retry: false,
  });
  const task = (knownId ? byId.data : byName.data) as Loaded | undefined;

  useEffect(() => {
    if (!task?.title) return;
    setCurrentTask({ id: task.id, title: task.title, parentTitle: task.parent_task?.title ?? null });
    const wanted = taskPath(task, suffix);
    if (location.pathname !== wanted) navigate(wanted + location.search + location.hash, { replace: true, state: { taskId: task.id } });
    // Only re-check when the task identity or its title changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, task?.title, task?.parent_task?.title]);

  if (brokenRef) return <Navigate to="/tasks" replace />;
  if (!ref) return null;
  if (knownId) return <>{children(knownId)}</>;
  if (byName.isLoading) return <ContentLoader />;
  // Unknown or forbidden task: hand the raw reference on so the page shows its normal not-found view.
  return <>{children(task?.id ?? ref)}</>;
}
