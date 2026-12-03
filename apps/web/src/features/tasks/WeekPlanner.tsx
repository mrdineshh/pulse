import { endOf } from '../../lib/utils/overdue';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, PartyPopper, Phone } from 'lucide-react';
import { useCallsSummary } from '../calls/hooks';
import { useSessionStore } from '../../lib/auth/session-store';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { holidayName, useOrgHolidays } from '../../lib/holidays/useOrgHolidays';

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const keyOf = (v: unknown) => String(v ?? '').slice(0, 10);

/** The colour of a task, the same as its status everywhere else. */
function toneOf(t: any, dayKey?: string) {
  const cat = t.status?.category;
  if (cat === 'done') return 'green';
  const due = keyOf(endOf(t));
  if (due && dayKey && due < ymd(new Date()) ) return 'coral';
  if (cat === 'in_progress' && t.status?.requires_hold_reason) return 'amber';
  if (t.status?.is_review_status) return 'violet';
  if (cat === 'in_progress') return 'blue';
  return 'teal';
}

/**
 * The week on the Home page: move week by week, see every task that runs on each day as a coloured bar, holidays and
 * weekends marked, and click a day to list what is due, what runs and what was finished on it.
 */
export function WeekPlanner({ tasks, finished }: { tasks: any[]; finished: any[] }) {
  useOrgHolidays();
  const today = new Date();
  const todayKey = ymd(today);
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<string>(todayKey);

  const days = useMemo(() => {
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7) + offset * 7);
    return Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offset, todayKey]);

  // my customer calls in the week shown: a count on each day, and the details of the day picked
  const myId = useSessionStore((st) => st.currentUser?.id);
  const { data: weekCalls } = useCallsSummary({ owner_id: myId, from: ymd(days[0]), to: ymd(days[6]) }, !!myId);
  const callsOn = (k: string) => weekCalls?.by_day.find((c) => c.date === k);

  const runsOn = (t: any, k: string) => {
    const s = keyOf(t.start_date ?? t.startDate) || keyOf(t.created_at);
    const e = keyOf(endOf(t)) || s;
    return !!s && s <= k && k <= e;
  };
  const dueOn = (k: string) => tasks.filter((t) => keyOf(endOf(t)) === k);
  const doneOn = (k: string) => finished.filter((t) => keyOf(t.completed_at ?? t.completedAt ?? t.updated_at) === k);

  const label = offset === 0 ? 'This week' : offset === 1 ? 'Next week' : offset === -1 ? 'Last week'
    : `${days[0].toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${days[6].toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
  const weekDue = days.reduce((n, d) => n + dueOn(ymd(d)).length, 0);

  const pickedRunning = tasks.filter((t) => runsOn(t, picked));
  const pickedDue = dueOn(picked);
  const pickedDone = doneOn(picked);
  const pickedHoliday = holidayName(picked);
  const pickedDate = new Date(`${picked}T00:00:00`);

  return (
    <section className="neu-card flex flex-col">
      <div className="card-head">
        <h2 className="flex items-center gap-2"><CalendarDays className="w-4 h-4" style={{ color: 'var(--brand)' }} /> {label}</h2>
        <div className="flex items-center gap-1">
          <span className="chip chip-violet mr-1">{weekDue} due</span>
          <button type="button" onClick={() => setOffset((o) => o - 1)} className="wk-arrow" aria-label="Previous week"><ChevronLeft className="w-4 h-4" /></button>
          {offset !== 0 && <button type="button" onClick={() => { setOffset(0); setPicked(todayKey); }} className="wk-today">Today</button>}
          <button type="button" onClick={() => setOffset((o) => o + 1)} className="wk-arrow" aria-label="Next week"><ChevronRight className="w-4 h-4" /></button>
        </div>
      </div>

      <div className="wk-grid">
        {days.map((d) => {
          const k = ymd(d);
          const weekend = d.getDay() === 0 || d.getDay() === 6;
          const hol = holidayName(k);
          const running = tasks.filter((t) => runsOn(t, k));
          const nDue = dueOn(k).length;
          const nCalls = callsOn(k)?.calls ?? 0;
          return (
            <button
              key={k}
              type="button"
              onClick={() => setPicked(k)}
              className={`wk-day ${k === todayKey ? 'is-today' : ''} ${k === picked ? 'is-picked' : ''} ${weekend ? 'is-weekend' : ''} ${hol ? 'is-holiday' : ''}`}
              title={hol ?? undefined}
            >
              <small>{d.toLocaleDateString(undefined, { weekday: 'short' })}</small>
              <span className="wk-num">{d.getDate()}</span>
              <span className="wk-dots">
                {running.slice(0, 3).map((t) => <i key={t.id} className={`bg-tone-${toneOf(t, k)}`} />)}
                {running.length > 3 && <em>+{running.length - 3}</em>}
              </span>
              <small className="wk-foot">{hol ? 'Holiday' : nDue > 0 ? `${nDue} due` : weekend ? 'Off' : running.length ? `${running.length} on` : '·'}{nCalls > 0 ? ` · ${nCalls} call${nCalls === 1 ? '' : 's'}` : ''}</small>
            </button>
          );
        })}
      </div>

      {/* the day you picked */}
      <div className="wk-detail">
        <p className="text-xs font-extrabold uppercase tracking-[0.08em]" style={{ color: 'var(--ink-3)' }}>
          {picked === todayKey ? 'Today' : pickedDate.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}
        </p>
        {pickedHoliday && <p className="mt-1.5 chip chip-rose"><PartyPopper className="w-3.5 h-3.5" /> {pickedHoliday}</p>}
        {callsOn(picked) && (
          <Link to="/tasks?view=calls" title="Open the calls" className="mt-1.5 flex hover:underline items-center gap-1.5 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
            <Phone className="w-3.5 h-3.5" style={{ color: 'var(--t-blue)' }} />
            {callsOn(picked)!.calls} call{callsOn(picked)!.calls === 1 ? '' : 's'} · {Math.floor(callsOn(picked)!.minutes / 60)}h {callsOn(picked)!.minutes % 60}m
            <span className="break-words font-medium" style={{ color: 'var(--ink-3)' }}>{callsOn(picked)!.customers.join(', ')}</span>
          </Link>
        )}
        {pickedRunning.length === 0 && pickedDone.length === 0 && !pickedHoliday && !callsOn(picked) && (
          <p className="mt-1.5 text-sm" style={{ color: 'var(--ink-3)' }}>Nothing planned for this day.</p>
        )}
        <ul className="mt-1.5 space-y-1">
          {[...pickedDue, ...pickedRunning.filter((t) => !pickedDue.includes(t))].slice(0, 4).map((t) => {
            const isDue = pickedDue.includes(t);
            return (
              <li key={t.id}>
                <Link to={taskPath(t)} state={taskState(t)} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-[var(--surface-2)]">
                  <i className={`wk-dot bg-tone-${toneOf(t, picked)}`} />
                  <span className="break-words text-[13px] font-semibold flex-1" style={{ color: 'var(--ink)' }}>{t.title}</span>
                  <span className={`chip !text-[10px] !py-0 ${isDue ? 'chip-violet' : ''}`}>{isDue ? 'Due' : 'Running'}</span>
                </Link>
              </li>
            );
          })}
          {pickedDone.slice(0, 2).map((t) => (
            <li key={t.id}>
              <Link to={taskPath(t)} state={taskState(t)} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-[var(--surface-2)]">
                <i className="wk-dot bg-tone-green" />
                <span className="break-words text-[13px] font-semibold flex-1" style={{ color: 'var(--ink)' }}>{t.title}</span>
                <span className="chip chip-green !text-[10px] !py-0">Finished</span>
              </Link>
            </li>
          ))}
        </ul>
        {pickedRunning.length + pickedDue.length > 4 && (
          <Link to="/tasks/timeline" className="mt-1 inline-block text-xs font-bold hover:underline" style={{ color: 'var(--brand)' }}>See the hours behind them</Link>
        )}
      </div>
    </section>
  );
}
