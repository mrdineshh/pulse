import { useQuery } from '@tanstack/react-query';
import { Award } from 'lucide-react';
import { countPlannedDays } from '@taskapp/shared-types';
import type { MarksTracker } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { FirstName } from '../../components/ui/FirstName';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** The create form: what the task will be worth, before it exists ("worth up to 25 marks"). Nothing is saved. */
export function MarksWorthLine({ departmentId, unit, value, start, due, priorityId, assigneeId, group = false, half = false }: { departmentId: string; unit: 'hours' | 'days'; value: string; start: string; due: string; priorityId: string; assigneeId: string; group?: boolean; half?: boolean }) {
  const days = start && due && due >= start ? countPlannedDays(start, due) : null;
  const amount = unit === 'days' ? (half ? 0.5 : days) : value ? Number(value) : null;
  const ready = !!departmentId && !!start && !!due && !!amount && amount > 0;
  const { data } = useQuery({
    enabled: ready,
    queryKey: ['marks-worth', departmentId, unit, amount, start, due, priorityId, assigneeId, group],
    queryFn: () => apiClient.tasks.marksWorth({ department_id: departmentId, unit, value: amount ?? undefined, start, due, priority_id: priorityId || undefined, assignee_id: assigneeId || undefined, group }),
    staleTime: 30_000,
  });
  if (!ready || !data) return null;
  return (
    <div className="rounded-xl px-3.5 py-2.5 text-xs leading-relaxed" style={{ background: 'color-mix(in srgb, #0d59d2 8%, var(--surface))', border: '1px solid color-mix(in srgb, #0d59d2 25%, var(--surface))', color: 'var(--text-muted)' }}>
      <p className="flex items-center gap-1.5 text-sm font-bold" style={{ color: 'var(--text-primary)' }}><Award className="h-4 w-4" style={{ color: 'var(--t-blue)' }} /> Worth up to {fmt(data.worth)} marks</p>
      <p>
        About {fmt(data.marks_per_day)} marks for each day In Progress, and the rest when finished.
        {data.priority_bonus_pct > 0 && <> <strong style={{ color: 'var(--t-blue)' }}>This priority adds {data.priority_bonus_pct}%, and takes {data.late_deduction_pct}% off if late.</strong></>}
      </p>
    </div>
  );
}

/** The task page: what it is worth, what has been earned so far, and what is left to earn. */
export function MarksTrackerCard({ taskId }: { taskId: string }) {
  const { data } = useQuery({ queryKey: ['tasks', taskId, 'marks-tracker'], queryFn: () => apiClient.tasks.marksTracker(taskId), refetchInterval: 60_000 });
  const t: MarksTracker | null | undefined = data;
  if (!t) return null;
  if (t.finished) {
    // a finished task earns nothing more: say what it earned and why, never "N left"
    const forWork = Math.round(Math.min(t.earned, t.worth) * 10) / 10;
    return (
      <div className="neu-card !py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--text-primary)' }}><Award className="h-4 w-4" style={{ color: 'var(--t-blue)' }} /> Marks for this task</h2>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}><strong style={{ color: 'var(--text-primary)' }}>{fmt(t.earned)}</strong> earned · finished, nothing more to come</p>
        </div>
        <div className="neu-progress-track"><div className="neu-progress-fill" style={{ width: '100%' }} /></div>
        <ul className="list-disc space-y-1 pl-5 text-xs" style={{ color: 'var(--text-muted)' }}>
          <li>{fmt(forWork)} for the work (the task was worth {fmt(t.worth)}).</li>
          {t.bonus > 0 && <li><strong style={{ color: 'var(--t-blue)' }}>+{fmt(t.bonus)} above its worth</strong>: {t.notes.length > 0 ? t.notes.join('; ') : 'extra marks'}.</li>}
          {t.reduced > 0 && <li><strong style={{ color: 'var(--t-blue)' }}>{fmt(t.reduced)} less than its worth</strong>{t.notes.length > 0 ? `: ${t.notes.join('; ')}` : '.'}</li>}
          {t.earned_by.length > 1 && <li>Earned by: {t.earned_by.map((e, i) => <span key={e.user_id}>{i > 0 ? ' · ' : ''}<FirstName name={e.name} /> {fmt(e.marks)}</span>)}.</li>}
        </ul>
      </div>
    );
  }
  const left = Math.max(0, Math.round((t.worth - t.earned) * 10) / 10);
  const pct = t.worth > 0 ? Math.min(100, Math.round((t.earned / t.worth) * 100)) : 0;
  return (
    <div className="neu-card !py-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--text-primary)' }}><Award className="h-4 w-4" style={{ color: 'var(--t-blue)' }} /> Marks for this task</h2>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          <strong style={{ color: 'var(--text-primary)' }}>{fmt(t.earned)}</strong> earned so far of <strong style={{ color: 'var(--text-primary)' }}>{fmt(t.worth)}</strong> · {fmt(left)} left
        </p>
      </div>
      <div className="neu-progress-track"><div className="neu-progress-fill" style={{ width: `${pct}%` }} /></div>
      <ul className="list-disc space-y-1 pl-5 text-xs" style={{ color: 'var(--text-muted)' }}>
        <li>About {fmt(t.marks_per_day)} marks for every day it is In Progress; the rest comes when it is finished.</li>
        {t.priority_bonus_pct > 0 && <li>High priority: {t.priority_bonus_pct}% more, and {t.late_deduction_pct}% off if late.</li>}
        <li>A subtask earns like a task. The same hour is never paid twice.</li>
        {t.earned_by.length > 1 && <li>Earned so far by: {t.earned_by.map((e, i) => <span key={e.user_id}>{i > 0 ? ' · ' : ''}<FirstName name={e.name} /> {fmt(e.marks)}</span>)}.</li>}
        {t.waiting_for_approval && <li><strong>Waiting for your manager to give the marks.</strong></li>}
        {t.refused && <li><strong>Your manager did not give marks for this task.</strong></li>}
      </ul>
    </div>
  );
}
