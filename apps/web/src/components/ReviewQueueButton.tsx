import { useEffect, useRef, useState } from 'react';
import { taskPath, taskState } from '../lib/utils/taskPath';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck } from 'lucide-react';
import { apiClient } from '../lib/api-client/client';
import { FirstName } from '../components/ui/FirstName';

function ago(iso: string) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 60) return `${Math.max(1, min)}m`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

type ReviewItem = NonNullable<Awaited<ReturnType<typeof apiClient.dashboards.reviewQueue>>>[number];

/** The tasks sent to this person for review (empty for anyone who approves nothing). One query shared by the header button and the phone menu. */
export function useReviewQueue(): ReviewItem[] {
  const { data } = useQuery({
    queryKey: ['dashboards', 'review-queue'],
    queryFn: () => apiClient.dashboards.reviewQueue(),
    refetchInterval: 30_000,
    retry: false,
  });
  return data ?? [];
}

/** The list itself: used in the desktop drop-down and in the phone's "More" sheet, so both always say the same thing. */
export function ReviewQueueList({ items, onPick }: { items: ReviewItem[]; onPick?: () => void }) {
  const navigate = useNavigate();
  return (
    <ul className="max-h-80 overflow-y-auto">
      {items.map((t) => (
        <li key={t.id} style={{ borderBottom: '1px solid var(--neu-dark)' }}>
          <button
            onClick={() => { onPick?.(); navigate(taskPath(t), { state: taskState(t) }); }}
            className="flex w-full items-start justify-between gap-3 px-4 py-2.5 text-left hover:bg-[rgba(37,99,235,0.05)]"
          >
            <span className="min-w-0">
              <span className="block break-words text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t.title}</span>
              {t.parent_title && <span className="block text-[11px]" style={{ color: 'var(--brand)' }}>Part of {t.parent_title}</span>}
              <span className="block text-xs" style={{ color: 'var(--text-faint)' }}><FirstName name={t.assignee_name} fallback="The owner" /> asks you to check this{t.priority ? ` · ${t.priority} priority` : ''}</span>
            </span>
            <span className="shrink-0 text-[11px]" style={{ color: 'var(--text-faint)' }}>{ago(t.submitted_at)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Header shortcut for anyone who approves work: shows how many tasks were sent for review and opens a
 * short list to jump straight to them. Renders nothing when there is nothing waiting.
 */
export function ReviewQueueButton() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const items = useReviewQueue();

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  if (items.length === 0) return null;

  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((v) => !v)} className="nav-icon-btn relative" aria-label={`${items.length} tasks waiting for your review`} title="Waiting for your review">
        <ClipboardCheck className="h-4 w-4" />
        <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full border-2 border-amber-500 bg-[var(--surface)] px-1 text-[10px] font-bold text-[color:var(--ink)] ">
          {items.length}
        </span>
      </button>
      {open && (
        <div
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl animate-pop-in"
          style={{ background: 'var(--neu-bg)', boxShadow: '8px 8px 24px var(--neu-dark), -4px -4px 12px var(--neu-light)' }}
        >
          <div className="px-4 py-3 text-xs font-semibold uppercase tracking-wider" style={{ borderBottom: '1px solid var(--neu-dark)', color: 'var(--text-faint)' }}>
            Waiting for your review ({items.length})
          </div>
          <ReviewQueueList items={items} onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
