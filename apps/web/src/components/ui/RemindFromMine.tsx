import { useQuery } from '@tanstack/react-query';
import type { MyRequestKind } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { RemindButton } from './RemindButton';

/** The Remind button for one of this person's own waiting requests. Nothing is shown when the request is not theirs or has been answered. */
export function RemindFromMine({ kind, id, compact }: { kind: MyRequestKind; id: string | undefined; compact?: boolean }) {
  const { data } = useQuery({ queryKey: ['my-requests'], queryFn: () => apiClient.requestReminders.mine(), refetchInterval: 60_000, staleTime: 30_000 });
  const mine = id ? data?.find((r) => r.kind === kind && r.id === id) : undefined;
  if (!mine) return null;
  return <RemindButton kind={kind} id={mine.id} remindAt={mine.remind_at} lastRemindedAt={mine.last_reminded_at} compact={compact} />;
}
