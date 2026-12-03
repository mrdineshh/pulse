import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BellRing } from 'lucide-react';
import type { MyRequestKind } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';

/** "in 5 hours" / "in 40 minutes" for a moment in the future. */
export function timeUntil(iso: string, now = Date.now()): string {
  const mins = Math.max(1, Math.ceil((new Date(iso).getTime() - now) / 60_000));
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const h = Math.max(1, Math.round(mins / 60));
  return `${h} hour${h === 1 ? '' : 's'}`;
}

/**
 * "Remind them" for a request that is waiting on a higher role. It turns on a day after the request was made, and after one
 * reminder it stays off for 24 hours, so it cannot be pressed again and again. The server enforces the same rule.
 */
/** Not shown to a Viewer, who only looks. */
export function RemindButton(props: Parameters<typeof RemindButtonBody>[0]) {
  return useViewOnly() ? null : <RemindButtonBody {...props} />;
}

function RemindButtonBody({ kind, id, remindAt, lastRemindedAt, compact }: { kind: MyRequestKind; id: string; remindAt: string; lastRemindedAt?: string | null; compact?: boolean }) {
  const qc = useQueryClient();
  const [now, setNow] = useState(Date.now());
  const [sentAt, setSentAt] = useState<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const send = useMutation({
    mutationFn: () => apiClient.requestReminders.remind(kind, id),
    onSuccess: (r) => {
      setSentAt(Date.now());
      toast.success(`Reminder sent to ${r.reminded} ${r.reminded === 1 ? 'person' : 'people'} (in the app and as a desktop alert)`);
      qc.invalidateQueries({ queryKey: ['my-requests'] });
      qc.invalidateQueries({ queryKey: ['scorecard'] });
      qc.invalidateQueries({ queryKey: ['scorecards'] });
    },
    onError: (e) => {
      toast.error(e instanceof Error ? e.message : 'Could not send the reminder');
      qc.invalidateQueries({ queryKey: ['my-requests'] });
    },
  });

  const lastMs = Math.max(lastRemindedAt ? new Date(lastRemindedAt).getTime() : 0, sentAt ?? 0);
  const readyAt = Math.max(new Date(remindAt).getTime(), lastMs ? lastMs + 86_400_000 : 0);
  const ready = now >= readyAt;
  const reminded = lastMs > 0 && !ready;
  const label = reminded ? `Reminded · again in ${timeUntil(new Date(readyAt).toISOString(), now)}` : ready ? 'Remind' : `Remind in ${timeUntil(new Date(readyAt).toISOString(), now)}`;
  const title = reminded
    ? 'You already reminded them. You can remind again 24 hours after the last reminder.'
    : ready
      ? 'Tell the people who decide that this is waiting (in the app and as a desktop alert)'
      : 'You can remind them once the request is a day old';
  return (
    <button
      type="button"
      title={title}
      disabled={!ready || send.isPending}
      onClick={() => send.mutate()}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border-2 border-amber-500 bg-white px-3 ${compact ? 'py-0.5 text-[11px]' : 'py-1.5 text-xs'} font-bold text-amber-700 transition-all hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-amber-300 dark:hover:bg-amber-950/30`}
    >
      <BellRing className="h-3.5 w-3.5" /> {label}
    </button>
  );
}
