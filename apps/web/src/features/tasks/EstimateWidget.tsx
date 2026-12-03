import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { countPlannedDays, MAX_PLANNED_HOURS_PER_DAY } from '@taskapp/shared-types';
import { toast } from '../../lib/toast/toast-store';
import { useSubmitEstimate } from './hooks';
import { NeuSelect } from '../../components/NeuSelect';

/**
 * Effort estimation (docs/10-OPEN-DECISIONS.md §H2) — set by the assignee, mandatory before a
 * task can move into the "In Progress" status, self-service editable for 30 minutes after
 * submission and Admin-overridable after that.
 */
export function EstimateWidget({
  taskId,
  estimateValue = null,
  estimateUnit = 'hours',
  startDate = null,
  dueDate = null,
  canEdit = true,
}: {
  taskId: string;
  estimateValue?: number | null;
  estimateUnit?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  canEdit?: boolean;
}) {
  const submitEstimate = useSubmitEstimate(taskId);
  const estimateVal = estimateValue ?? null;
  const estimateUnitVal = (estimateUnit as 'hours' | 'days') ?? 'hours';
  const [editing, setEditing] = useState(estimateValue === null || estimateValue === undefined);
  const [value, setValue] = useState(estimateValue ? String(estimateValue) : '');
  const [unit, setUnit] = useState<'hours' | 'days'>(estimateUnitVal);
  // Optimistic state to ensure immediate smooth display upon submission without any flashing delay
  const [submitted, setSubmitted] = useState<{ value: number; unit: 'hours' | 'days' } | null>(null);

  useEffect(() => {
    if (estimateValue !== null && estimateValue !== undefined) {
      setSubmitted(null);
      setValue(String(estimateValue));
      setEditing(false);
    }
  }, [estimateValue]);

  // A days estimate is never typed: it is the working days from the start date to the due date.
  const scheduleDays = startDate && dueDate ? countPlannedDays(startDate, dueDate) : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const v = unit === 'days' ? scheduleDays ?? 0 : Number(value);
    if (!v || v <= 0) return;
    if (unit === 'hours' && v > MAX_PLANNED_HOURS_PER_DAY) { toast.error(`A day cannot be planned past ${MAX_PLANNED_HOURS_PER_DAY} hours.`); return; }
    try {
      setSubmitted({ value: v, unit });
      setEditing(false);
      await submitEstimate.mutateAsync({ value: v, unit });
    } catch (err) {
      setSubmitted(null);
      setEditing(true);
      toast.error(err instanceof Error ? err.message : 'Could not submit this estimate');
    }
  }

  const effectiveVal = submitted ? submitted.value : estimateVal;
  const effectiveUnit = submitted ? submitted.unit : estimateUnitVal;

  return (
    <div className="neu-card">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-2 border-emerald-600 bg-[var(--surface)] text-emerald-600 ">
            <Clock className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[color:var(--ink)]">Effort Estimate</h2>
              {effectiveVal !== null && (
                <span className="rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  Mandatory Scheduled
                </span>
              )}
            </div>
            <p className="text-[11px] text-[color:var(--ink-3)]">Required time allocation &amp; budget</p>
          </div>
        </div>
        {canEdit && effectiveVal !== null && !editing && (
          <button
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1 rounded-xl border-2 border-blue-600 bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50  transition-all"
          >
            Edit
          </button>
        )}
      </div>

      {effectiveVal === null && !editing && (
        canEdit ? (
          <div className="space-y-2">
            <p className="text-sm text-[color:var(--ink-2)]">
              No estimate recorded yet — <strong className="text-amber-600 dark:text-amber-400">required before work can start</strong>.
            </p>
            <button
              onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-blue-600 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50  transition-all"
            >
              + Add Effort Estimate
            </button>
          </div>
        ) : (
          <p className="text-sm text-[color:var(--ink-3)]">No estimate recorded yet.</p>
        )
      )}

      {effectiveVal !== null && !editing && (
        <div className="space-y-1">
          <p className="text-base font-bold text-[color:var(--ink)]">
            {effectiveVal} {effectiveUnit === 'hours' ? (effectiveVal === 1 ? 'hour' : 'hours') + ' per day' : effectiveVal === 1 ? 'day' : 'days'}
          </p>
          <p className="text-[11px] text-[color:var(--ink-3)]">
            {effectiveUnit === 'hours'
              ? `A run pauses by itself after ${effectiveVal}h.`
              : `8 hours per working day.`}
          </p>
        </div>
      )}

      {editing && (
        <form onSubmit={handleSubmit} className="space-y-3">
          <p className="text-xs text-[color:var(--ink-3)]">
            {unit === 'days'
              ? '8 hours per working day of the task.'
              : estimateVal !== null && estimateUnitVal === 'hours'
                ? `Planned ${estimateVal}h a day. You can raise it to ${MAX_PLANNED_HOURS_PER_DAY}h.`
                : 'Hours a day, 8 at most.'}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {unit === 'hours' ? (
              <input
                type="number"
                min={0.25}
                max={MAX_PLANNED_HOURS_PER_DAY}
                step={0.25}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="w-24 neu-input"
                placeholder="0"
                required
              />
            ) : (
              <span className="rounded-xl border-2 border-[color:var(--line)] px-3 py-1.5 text-sm font-semibold text-[color:var(--ink)]">
                {scheduleDays !== null ? `${scheduleDays} working ${scheduleDays === 1 ? 'day' : 'days'}` : 'Set start and due dates first'}
              </span>
            )}
            <NeuSelect
              value={unit}
              onChange={(v) => setUnit(v as 'hours' | 'days')}
              options={[
                { value: 'hours', label: 'hours' },
                { value: 'days', label: 'days' },
              ]}
              compact
              style={{ minWidth: '85px' }}
            />
            <button
              type="submit"
              disabled={submitEstimate.isPending || (unit === 'days' && scheduleDays === null)}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-emerald-600 bg-[var(--surface)] px-3.5 py-1.5 text-xs font-semibold text-[color:var(--ink)] hover:bg-emerald-50 dark:hover:bg-emerald-950/30  transition-all disabled:opacity-50"
            >
              {submitEstimate.isPending ? 'Saving…' : 'Submit'}
            </button>
            {effectiveVal !== null && (
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="inline-flex items-center gap-1 rounded-xl border-2 border-[color:var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ink-2)] hover:bg-slate-100 dark:hover:bg-slate-800  transition-all"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
