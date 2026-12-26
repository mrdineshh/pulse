import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';

type Row = { id: string; assignee_id: string | null; total_logged_minutes: number; parent_task_id?: string | null };

/**
 * A day task has no logged time of its own: show the period's hours from the person's timesheet, and for a main task those of its subtasks
 * (marked from_subtasks, so a total over many rows does not count them twice).
 */
export function useFilledHours<T extends Row>(rows: T[] | undefined, range?: { from?: string; to?: string } | null): (T & { from_subtasks: boolean })[] | undefined {
  const idleIds = useMemo(() => [...new Set((rows ?? []).filter((r) => !r.total_logged_minutes && r.assignee_id).map((r) => r.assignee_id!))].sort(), [rows]);
  const { data: sheets } = useQuery({
    queryKey: ['timesheet-team', idleIds, range?.from, range?.to],
    queryFn: () => apiClient.timesheet.team(idleIds, range?.from, range?.to),
    enabled: idleIds.length > 0,
    staleTime: 30_000,
  });
  return useMemo(() => {
    if (!rows) return rows;
    const worked = new Map((sheets?.people ?? []).flatMap((p) => p.tasks.map((t) => [`${p.user_id} ${t.task_id}`, t.minutes] as const)));
    const filled = rows.map((r) => ({ ...r, total_logged_minutes: r.total_logged_minutes || worked.get(`${r.assignee_id} ${r.id}`) || 0, from_subtasks: false }));
    for (const r of filled) {
      if (r.total_logged_minutes) continue;
      const under = filled.filter((x) => x.parent_task_id === r.id).reduce((n, x) => n + x.total_logged_minutes, 0);
      if (under) { r.total_logged_minutes = under; r.from_subtasks = true; }
    }
    return filled;
  }, [rows, sheets]);
}
