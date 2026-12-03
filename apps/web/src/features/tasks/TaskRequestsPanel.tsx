import { useQuery } from '@tanstack/react-query';
import { Hourglass } from 'lucide-react';
import type { MyRequest } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { RemindButton } from '../../components/ui/RemindButton';

/** The requests this person has sent about a task or any of its subtasks that are still waiting for a decision. */
export function useTaskRequests(taskIds: string[]): MyRequest[] {
  const { data } = useQuery({ queryKey: ['my-requests'], queryFn: () => apiClient.requestReminders.mine(), refetchInterval: 60_000, staleTime: 30_000 });
  const wanted = new Set(taskIds);
  return (data ?? []).filter((r) => r.task_id && wanted.has(r.task_id));
}

/** Every waiting request about this task and its subtasks, each with its own Remind button (once a day). */
export function TaskRequestsPanel({ requests, subtaskTitle }: { requests: MyRequest[]; subtaskTitle: (taskId: string) => string | null }) {
  if (requests.length === 0) {
    return (
      <div className="note-empty flex flex-col items-center gap-2 py-8">
        <span className="tile tile-blue !w-10 !h-10 !rounded-xl"><Hourglass className="h-5 w-5" /></span>
        <p className="font-bold" style={{ color: 'var(--ink)' }}>No pending requests</p>
        <p className="text-xs">Anything you ask for on this task or its subtasks shows here until it is answered.</p>
      </div>
    );
  }
  return (
    <ul className="space-y-2.5">
      {requests.map((r) => {
        const sub = r.task_id ? subtaskTitle(r.task_id) : null;
        return (
          <li key={`${r.kind}-${r.id}`} className="req-card">
            <div className="min-w-0 flex-1">
              {sub && <p className="req-part">Part of this task · {sub}</p>}
              <p className="req-what">{r.what}</p>
              <p className="req-time">Sent {new Date(r.requested_at).toLocaleString()} · waiting for a decision</p>
            </div>
            <RemindButton kind={r.kind} id={r.id} remindAt={r.remind_at} lastRemindedAt={r.last_reminded_at} compact />
          </li>
        );
      })}
    </ul>
  );
}
