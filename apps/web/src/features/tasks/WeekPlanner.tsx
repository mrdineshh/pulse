import { endOf } from '../../lib/utils/overdue';
import { heldOnDay } from '@taskapp/shared-types';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, PartyPopper, Phone } from 'lucide-react';
import { useCallsSummary } from '../calls/hooks';
import { useSessionStore } from '../../lib/auth/session-store';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { holidayName, useOrgHolidays } from '../../lib/holidays/useOrgHolidays';

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const keyOf = (v: unknown) => String(v ?? '').slice(0, 10);

// Was it On Hold on this day? Today and later go by the status now; an earlier day by its hold history.
function heldOn(t: any, dayKey: string) {
  if (dayKey >= ymd(new Date())) return !!t.status?.requires_hold_reason;
  return heldOnDay(t.held_spans ?? [], dayKey);
}
// review has no history here, so it colours today and later only
const inReviewOn = (t: any, dayKey: string) => !!t.status?.is_review_status && dayKey >= ymd(new Date());

/** The colour of a task on one day, the same as its status everywhere else. */
function toneOf(t: any, dayKey: string) {
  if (t.status?.category === 'done') return 'green';
  const due = keyOf(endOf(t));
  if (due && due === dayKey && due < ymd(new Date())) return 'coral'; // the end date that was missed
  if (heldOn(t, dayKey)) return 'amber';
  if (inReviewOn(t, dayKey)) return 'violet';
  return t.status?.category === 'in_progress' ? 'blue' : 'teal';
}

// nobody is working on it that day, so it is not counted as "on"
const waiting = (t: any, k: string) => heldOn(t, k) || inReviewOn(t, k);
const stateOf = (t: any, k: string) =>
  t.status?.category === 'done' ? 'Finished' : heldOn(t, k) ? 'On hold' : inReviewOn(t, k) ? 'In review' : t.status?.category === 'todo' && k >= ymd(new Date()) ? 'Not started' : 'Running';

/**
 * The week on the Home page: move week by week, see every task that runs on each day as a coloured bar, holidays and
 * weekends marked, and click a day to list what is due, what runs and what was finished on it.
 */
export function WeekPlanner({ tasks, finished, past = [] }: { tasks: any[]; finished: any[]; past?: any[] }) {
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
    // a finished task ran up to the day it was completed
    const e = (t.status?.category === 'done' ? keyOf(t.completed_at) : keyOf(endOf(t))) || s;
    // nobody works on a weekend or holiday, so only the day it ends or was finished shows there
    const day = new Date(`${k}T00:00:00`).getDay();
    if ((day === 0 || day === 6 || holidayName(k)) && k !== e) return false;
    return !!s && s <= k && k <= e;
  };
  const dueOn = (k: string) => tasks.filter((t) => keyOf(endOf(t)) === k);
  const doneOn = (k: string) => finished.filter((t) => keyOf(t.completed_at ?? t.completedAt ?? t.updated_at) === k);

  const label = offset === 0 ? 'This week' : offset === 1 ? 'Next week' : offset === -1 ? 'Last week'
    : `${days[0].toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${days[6].toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
  const weekDue = days.reduce((n, d) => n + dueOn(ymd(d)).length, 0);

  // a task finished on the picked day is listed once, under Finished
  const pickedRunning = [...tasks, ...past.filter((t) => keyOf(t.completed_at) !== picked)].filter((t) => runsOn(t, picked));
  // moving week keeps the same weekday picked, so the list under the days belongs to the week shown
  const move = (by: number) => {
    setOffset((o) => o + by);
    setPicked((p) => { const d = new Date(`${p}T00:00:00`); d.setDate(d.getDate() + by * 7); return ymd(d); });
  };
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
          <button type="button" onClick={() => move(-1)} className="wk-arrow" aria-label="Previous week"><ChevronLeft className="w-4 h-4" /></button>
          {offset !== 0 && <button type="button" onClick={() => { setOffset(0); setPicked(todayKey); }} className="wk-today">Today</button>}
          <button type="button" onClick={() => move(1)} className="wk-arrow" aria-label="Next week"><ChevronRight className="w-4 h-4" /></button>
        </div>
      </div>

      <div className="wk-grid">
        {days.map((d) => {
          const k = ymd(d);
          const weekend = d.getDay() === 0 || d.getDay() === 6;
          const hol = holidayName(k);
          const running = [...tasks, ...past].filter((t) => runsOn(t, k));
          const nOn = running.filter((t) => !waiting(t, k)).length;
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
                {nCalls > 0 && <Phone className="md:hidden h-2.5 w-2.5" aria-label={`${nCalls} call${nCalls === 1 ? '' : 's'}`} />}
              </span>
              <small className="wk-foot">{hol ? 'Holiday' : nDue > 0 ? `${nDue} due` : weekend ? 'Off' : nOn ? `${nOn} on` : '·'}{nCalls > 0 && <span className="max-md:hidden"> · {nCalls} call{nCalls === 1 ? '' : 's'}</span>}</small>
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
          <Link to="/tasks?view=calls" title="Open the calls" className="mt-1.5 flex hover:underline items-start gap-2 px-1.5 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
            <Phone className="mt-0.5 w-3.5 h-3.5 shrink-0" style={{ color: 'var(--t-blue)' }} />
            <span className="min-w-0">
              <span className="block">{callsOn(picked)!.calls} call{callsOn(picked)!.calls === 1 ? '' : 's'} · {Math.floor(callsOn(picked)!.minutes / 60)}h {callsOn(picked)!.minutes % 60}m</span>
              <span className="block break-words font-medium" style={{ color: 'var(--ink-3)' }}>{callsOn(picked)!.customers.join(', ')}</span>
            </span>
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
                  <span className={`chip !text-[10px] !py-0 ${isDue ? 'chip-violet' : ''}`}>{isDue ? 'Due' : stateOf(t, picked)}</span>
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
