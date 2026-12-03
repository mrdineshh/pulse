import { countedFinishDay } from '@taskapp/shared-types';

/** Was a task finished in this period? By the same month rule as the scorecard and Home (see countedFinishDay). No period means any time. */
export function finishedInPeriod(row: { status?: { category?: string } | null; completed_at?: string | null; due_date?: string | null; effective_due_date?: string | null }, range: { from: string; to: string } | null | undefined): boolean {
  if (row.status?.category !== 'done' || !row.completed_at) return false;
  const on = countedFinishDay(new Date(row.completed_at).toLocaleDateString('en-CA'), (row.effective_due_date ?? row.due_date)?.slice(0, 10));
  return !range || (on >= range.from && on <= range.to);
}
