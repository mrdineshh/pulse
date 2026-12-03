/**
 * One colour per state, used on every page so a task looks the same everywhere: completed green, in progress blue, to do grey,
 * on hold amber, in review violet, cancelled slate, and overdue red (chosen by the caller).
 */
export const STATE_COLORS = {
  todo: '#94a3b8',
  in_progress: '#3b82f6',
  hold: '#1066f0',
  review: '#5894f4',
  done: '#2260c5',
  cancelled: '#64748b',
  overdue: '#dc2626',
} as const;

type StatusLike = { label?: string | null; category?: string | null; requires_hold_reason?: boolean; is_review_status?: boolean } | null | undefined;

export function stateKey(status: StatusLike): keyof typeof STATE_COLORS {
  const label = String(status?.label ?? '').toLowerCase();
  const cat = status?.category;
  if (cat === 'done') return 'done';
  if (cat === 'cancelled') return 'cancelled';
  if (status?.requires_hold_reason || /hold/.test(label)) return 'hold';
  if (status?.is_review_status || /review/.test(label)) return 'review';
  if (cat === 'in_progress') return 'in_progress';
  return 'todo';
}

export function stateColorOf(status: StatusLike, overdue = false): string {
  return overdue ? STATE_COLORS.overdue : STATE_COLORS[stateKey(status)];
}
