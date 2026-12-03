import { endOf } from '../../lib/utils/overdue';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronRight, Circle, ListTree, PauseCircle, PlayCircle, XCircle } from 'lucide-react';
import { countPlannedDays } from '@taskapp/shared-types';
import { Avatar } from '../../components/ui/Avatar';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { fmtDate } from '../../lib/utils/dates';
import { isTaskOverdue } from '../../lib/utils/overdue';
import { FirstName } from '../../components/ui/FirstName';

type Stage = 'all' | 'todo' | 'active' | 'done';

/** The status look of one subtask, the same as a row on All Tasks. */
function looks(s: any) {
  const cat = s.status?.category;
  const isDone = cat === 'done';
  const hold = cat === 'in_progress' && !!s.status?.requires_hold_reason;
  const late = !!s.due_date && !isDone && cat !== 'cancelled' && !s.on_hold_since && isTaskOverdue(s);
  const tone = late ? 'coral' : isDone ? 'green' : cat === 'cancelled' ? '' : hold ? 'amber' : s.status?.is_review_status ? 'violet' : cat === 'in_progress' ? 'blue' : 'teal';
  const Icon = isDone ? CheckCircle2 : cat === 'cancelled' ? XCircle : cat === 'in_progress' ? (hold ? PauseCircle : PlayCircle) : Circle;
  return { tone, Icon, late, cat };
}

/**
 * The subtasks of a main task as a small version of the All Tasks list: progress, stage tabs and one row per subtask
 * (status tile, title, owner, dates, planned hours). Everything about a subtask opens from its row.
 */
export function SubtaskMiniList({ items, footer }: { items: any[]; footer?: React.ReactNode }) {
  const [stage, setStage] = useState<Stage>('all');
  const live = items.filter((s) => s.status?.category !== 'cancelled');
  const done = live.filter((s) => s.status?.category === 'done').length;
  const pct = live.length ? Math.round((done / live.length) * 100) : 0;
  const counts = {
    all: items.length,
    todo: items.filter((s) => s.status?.category === 'todo').length,
    active: items.filter((s) => s.status?.category === 'in_progress').length,
    done: items.filter((s) => s.status?.category === 'done').length,
  };
  const shown = useMemo(() => {
    const list = stage === 'all' ? items : items.filter((s) => (stage === 'active' ? s.status?.category === 'in_progress' : s.status?.category === stage));
    return [...list].sort((a, b) => String(a.start_date ?? a.created_at).localeCompare(String(b.start_date ?? b.created_at)));
  }, [items, stage]);

  return (
    <section className="neu-card !p-0 scroll-mt-4 overflow-hidden" id="subtasks">
      <div className="px-4 pt-3.5 pb-3 space-y-3" style={{ borderBottom: '1px solid var(--line)' }}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="tile tile-violet !w-8 !h-8 !rounded-xl"><ListTree className="w-4 h-4" /></span>
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold" style={{ color: 'var(--ink)' }}>Subtasks</h2>
            <p className="text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>{done} of {live.length} finished</p>
          </div>
          <div className="ml-auto flex items-center gap-2 min-w-[9rem] flex-1 max-w-[16rem]">
            <span className="h-2 flex-1 rounded-full overflow-hidden" style={{ background: 'var(--surface-3)' }}>
              <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: pct === 100 ? 'var(--green)' : 'var(--brand)' }} />
            </span>
            <span className="text-xs font-extrabold tabular-nums" style={{ color: 'var(--ink)' }}>{pct}%</span>
          </div>
        </div>
        {items.length > 0 && (
          <div className="pill-tabs !inline-flex">
            {([['all', 'All'], ['todo', 'To do'], ['active', 'In progress'], ['done', 'Done']] as [Stage, string][]).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setStage(k)} className={`pill !py-1 !px-3 !text-xs ${stage === k ? 'active' : ''}`}>
                {label} <span className="ml-1 opacity-70 tabular-nums">{counts[k]}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <p className="px-4 py-4 text-sm" style={{ color: 'var(--ink-3)' }}>No subtasks yet. Break the work into parts below.</p>
      ) : shown.length === 0 ? (
        <p className="px-4 py-4 text-sm" style={{ color: 'var(--ink-3)' }}>Nothing in this stage.</p>
      ) : (
        <ul>
          {shown.map((s) => {
            const { tone, Icon, late } = looks(s);
            const days = s.start_date && s.due_date ? countPlannedDays(String(s.start_date).slice(0, 10), String(s.due_date).slice(0, 10)) : null;
            // approved overtime (a weekend or holiday on a day-based subtask counts as a whole 8 hours) is part of the hours it took
            const otHours = Math.round(((s as { overtime_minutes?: number }).overtime_minutes ?? 0) / 6) / 10;
            // a finished subtask shows the hours it really used (the same number as its own page and the Timesheet); otherwise the planned hours
            const used = (s as { worked_minutes?: number | null }).worked_minutes;
            const total = used ? used / 60 : (days ?? 0) * 8 + otHours;
            const planned = s.estimate_unit === 'hours' && s.estimate_value ? `${s.estimate_value} h a day` : total ? `${Math.round(total * 10) / 10} hours` : '—';
            return (
              <li key={s.id} style={{ borderTop: '1px solid var(--line)' }}>
                <Link to={taskPath(s)} state={taskState(s)} className="group grid grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_7.5rem_9.5rem_8.5rem_5.5rem_1rem] items-center gap-x-4 gap-y-1.5 px-4 py-2.5 transition-colors hover:bg-[var(--surface-2)]">
                  <span className="min-w-0 flex items-center gap-3">
                    <span className={`tile tile-solid ${tone ? `tile-${tone}` : ''} !w-8 !h-8 !rounded-xl`} style={tone ? undefined : { background: 'var(--fill-grey)', color: 'var(--ink-grey)' }}><Icon className="w-4 h-4" /></span>
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-bold group-hover:underline" style={{ color: 'var(--ink)' }}>{s.title}</span>
                      <span className="lg:hidden block text-[11px] break-words" style={{ color: 'var(--ink-3)' }}>
                        <FirstName name={s.assignee?.full_name} fallback="Unassigned" /> · {s.start_date ? fmtDate(s.start_date) : '—'} → {endOf(s) ? fmtDate(endOf(s)!) : '—'}
                      </span>
                    </span>
                  </span>
                  <span><span className={`chip !text-[11px] ${tone ? `chip-${tone}` : ''}`}>{late ? 'Overdue' : s.status?.label ?? '—'}</span></span>
                  <span className="hidden lg:flex items-center gap-2 min-w-0">
                    <Avatar name={s.assignee?.full_name} size={24} />
                    <span className="break-words text-xs font-semibold" style={{ color: 'var(--ink-2)' }}><FirstName name={s.assignee?.full_name} fallback="Unassigned" /></span>
                  </span>
                  <span className="hidden lg:block text-xs tabular-nums leading-tight" style={{ color: 'var(--ink-2)' }}>
                    {s.start_date ? fmtDate(s.start_date) : '—'}<br /><span style={{ color: late ? 'var(--coral)' : 'var(--ink-3)', fontWeight: late ? 700 : 500 }}>to {endOf(s) ? fmtDate(endOf(s)!) : '—'}</span>
                  </span>
                  <span className="hidden lg:block text-right text-xs font-bold tabular-nums" style={{ color: 'var(--ink)' }} title={!used && otHours ? `${days ?? 0} working day${days === 1 ? '' : 's'} (${(days ?? 0) * 8} hours) and ${otHours} hours of approved overtime` : undefined}>{planned}</span>
                  <ChevronRight className="hidden lg:block w-4 h-4 opacity-40 group-hover:opacity-100" style={{ color: 'var(--brand)' }} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {footer && <div className="px-4 py-3" style={{ borderTop: '1px solid var(--line)' }}>{footer}</div>}
    </section>
  );
}
