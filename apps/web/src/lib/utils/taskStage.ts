/** The stage a task is in, as people name it: every status of the workflow has its own place, so no filter hides one inside another. */
export type TaskStage = 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'on_hold' | 'done' | 'cancelled';

interface StatusLike { category?: string | null; key?: string | null; label?: string | null; requires_hold_reason?: boolean | null; is_review_status?: boolean | null }

export function taskStage(status?: StatusLike | null): TaskStage {
  const cat = status?.category ?? status?.key ?? 'todo';
  if (cat === 'done') return 'done';
  if (cat === 'cancelled') return 'cancelled';
  if (cat === 'in_progress') {
    if (status?.requires_hold_reason) return 'on_hold';
    if (status?.is_review_status || status?.key === 'in_review' || /review/i.test(status?.label ?? '')) return 'in_review';
    if (status?.key === 'blocked' || /blocked/i.test(status?.label ?? '')) return 'blocked';
    return 'in_progress';
  }
  return 'todo';
}
