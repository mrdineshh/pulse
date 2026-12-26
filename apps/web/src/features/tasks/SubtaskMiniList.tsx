import { endOf } from '../../lib/utils/overdue';
import { useMemo, useState } from 'react';
import { useFlow } from '../../components/ui/useFlow';
import { Link } from 'react-router-dom';
import { ListTree, Plus } from 'lucide-react';
import { countPlannedDays } from '@taskapp/shared-types';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { fmtDate } from '../../lib/utils/dates';
import { isTaskOverdue } from '../../lib/utils/overdue';
import { FirstName } from '../../components/ui/FirstName';

/** The colour of one subtask's status, the same as a row on All Tasks. */
function looks(s: any) {
  const cat = s.status?.category;
  const isDone = cat === 'done';
  const late = !!s.due_date && !isDone && cat !== 'cancelled' && !s.on_hold_since && isTaskOverdue(s);
  const color = late ? 'var(--coral)' : isDone ? 'var(--green)' : cat === 'cancelled' ? 'var(--muted)' : s.status?.requires_hold_reason ? 'var(--amber)' : cat === 'in_progress' ? 'var(--brand)' : 'var(--muted)';
  return { color, late };
}

/** The subtasks of a main task: how far along they are, then five at a time. Everything about one opens from its row. */
export function SubtaskMiniList({ items, footer }: { items: any[]; footer?: React.ReactNode }) {
  const [adding, setAdding] = useState(false);
  const live = items.filter((s) => s.status?.category !== 'cancelled');
  const done = live.filter((s) => s.status?.category === 'done').length;
  const sorted = useMemo(() => [...items].sort((a, b) => String(a.start_date ?? a.created_at).localeCompare(String(b.start_date ?? b.created_at))), [items]);
  const { shown, box, bar } = useFlow(sorted, 5, '');

  return (
    <section className="card scroll-mt-4" id="subtasks">
      <header>
        <h2 className="row"><span className="hicon hi-board"><ListTree className="w-4 h-4" /></span>{live.length ? `Subtasks · ${done} of ${live.length} done` : 'Subtasks'}</h2>
        {footer && <button type="button" className="btn small" aria-expanded={adding} onClick={() => setAdding((v) => !v)}><Plus className="i" />Add subtask</button>}
      </header>
      {live.length > 0 && (
        <span className="block h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface-3)' }} role="progressbar" aria-label="Subtasks done" aria-valuenow={done} aria-valuemin={0} aria-valuemax={live.length}>
          <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${(done / live.length) * 100}%`, background: 'var(--green)' }} />
        </span>
      )}
      {footer && <div className="pt-3" hidden={!adding}>{footer}</div>}
      {items.length === 0 ? (
        <p className="small muted pt-3">No subtasks yet. Break the work into parts.</p>
      ) : (
        <div ref={box}>
          {shown.map((s) => {
            const { color, late } = looks(s);
            const days = s.start_date && s.due_date ? countPlannedDays(String(s.start_date).slice(0, 10), String(s.due_date).slice(0, 10)) : null;
            // approved overtime (a weekend or holiday on a day-based subtask counts as a whole 8 hours) is part of the hours it took
            const otHours = Math.round(((s as { overtime_minutes?: number }).overtime_minutes ?? 0) / 6) / 10;
            // a finished subtask shows the hours it really used (the same number as its own page and the Timesheet); otherwise the planned hours
            const used = (s as { worked_minutes?: number | null }).worked_minutes;
            const total = used ? used / 60 : (days ?? 0) * 8 + otHours;
            const planned = s.estimate_unit === 'hours' && s.estimate_value ? `${s.estimate_value} h a day` : total ? `${Math.round(total * 10) / 10} hours ${used || s.status?.category === 'done' ? 'used' : 'planned'}` : '—';
            return (
              <Link key={s.id} to={taskPath(s)} state={taskState(s)} className="flex items-center justify-between gap-3 px-2.5 py-2.5 rounded-lg hover:bg-[var(--surface-2)]" style={{ borderBottom: '1px solid var(--line)' }}>
                <span className="min-w-0">
                  <b className="block break-words text-[13px]">{s.title}</b>
                  <span className="block small muted">
                    <FirstName name={s.assignee?.full_name} fallback="Unassigned" /> · {s.start_date ? fmtDate(s.start_date) : '—'} to {endOf(s) ? fmtDate(endOf(s)!) : '—'} · {planned}
                  </span>
                </span>
                <span className="shrink-0 text-xs font-extrabold" style={{ color }}>● {late ? 'Overdue' : s.status?.label ?? '—'}</span>
              </Link>
            );
          })}
        </div>
      )}
      {bar}
    </section>
  );
}
