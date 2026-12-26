import { Flow } from '../../components/ui/useFlow';
import { QuickChips } from '../../components/ui/FilterBar';
import { endOf } from '../../lib/utils/overdue';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Avatar } from '../../components/ui/Avatar';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Tiles } from '../../components/ui/Tiles';
import { useIsMobile } from '../../lib/useIsMobile';
import { useSessionStore } from '../../lib/auth/session-store';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { NeuSelect } from '../../components/NeuSelect';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock,
  ListChecks,
  Pencil,
  PhoneCall,
  Plus,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { ENTRY_MAX_MINUTES } from '@taskapp/shared-types';
import type { TimesheetDayTask, TimesheetOverview } from '@taskapp/api-client';
import { useUserTimesheet } from '../../features/tasks/hooks';
import { useUserPaths, useUserRef } from '../../features/tasks/useRefs';
import { userTimesheetPath } from '../../lib/utils/refs';
import { EmptyState } from '../../components/EmptyState';
import { appConfirm } from '../../components/ConfirmHost';
import { toast } from '../../lib/toast/toast-store';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { fmtYmd } from '../../lib/utils/dates';
import { DATE_PRESET_LABEL, presetRange, type DatePreset } from '../../lib/utils/datePresets';
import { useSort } from '../../lib/utils/useSort';
import { SortBar } from '../../components/ui/SortBar';
import { ContentLoader } from '../../components/ui/ContentLoader';

/* ─── Helpers ────────────────────────────────────────────────────────────── */

const PRESETS: Exclude<DatePreset, 'all'>[] = ['week', 'month', 'lastMonth', 'last30', 'quarter'];

function isPreset(v: string | null): v is Exclude<DatePreset, 'all'> {
  return !!v && (PRESETS as string[]).includes(v);
}

function fmt(mins: number): string {
  if (mins <= 0) return '0h';
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m === 0 ? `${h}h` : h === 0 ? `${m}m` : `${h}h ${m}m`;
}

/** "Mon, 3 Nov" for a YYYY-MM-DD key (a calendar date, so no timezone shifting). */
function dayLabel(key: string, weekday: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return `${weekday}, ${new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })}`;
}

function shortDate(d: string | null): string {
  return d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
}

function timeOfDay(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}


const STATUS_STYLE: Record<string, string> = {
  done: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  in_progress: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900',
  todo: 'bg-[var(--surface-3)] text-[color:var(--ink-2)] border-[color:var(--line)]',
  cancelled: 'bg-[var(--surface-3)] text-[color:var(--ink-3)] border-[color:var(--line)]',
};

function StatusChip({ label, category }: { label: string; category: string }) {
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold shrink-0 ${STATUS_STYLE[category] ?? STATUS_STYLE.todo}`}>{label}</span>;
}

function Kpi({ icon, label, value, sub, tone }: { icon: React.ReactNode; label: string; value: string; sub?: string; tone: 'blue' | 'emerald' | 'violet' | 'amber' | 'slate' }) {
  const tones: Record<string, string> = {
    blue: 'text-blue-600 bg-blue-50 dark:bg-blue-950/40 dark:text-blue-400',
    emerald: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-400',
    violet: 'text-violet-600 bg-violet-50 dark:bg-violet-950/40 dark:text-violet-400',
    amber: 'text-amber-600 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-400',
    slate: 'text-[color:var(--ink-3)] bg-[var(--surface-3)]',
  };
  return (
    <div className="neu-card p-4 shadow-sm flex items-center gap-3 rounded-2xl">
      <div className={`rounded-xl p-2.5 shrink-0 ${tones[tone]}`}>{icon}</div>
      <div className="min-w-0">
        <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{label}</p>
        <p className="text-xl font-black tabular-nums leading-tight" style={{ color: 'var(--text-primary)' }}>{value}</p>
        {sub && <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>{sub}</p>}
      </div>
    </div>
  );
}

/* ─── Editing a time entry (managers and admins) ─────────────────────────── */

function useTimeEdits(onDone: () => void) {
  const qc = useQueryClient();
  const refresh = () => {
    for (const k of [['tasks'], ['dashboards']]) qc.invalidateQueries({ queryKey: k });
    onDone();
  };
  const update = useMutation({
    mutationFn: (v: { taskId: string; logId: string; minutes: number; note?: string }) => apiClient.tasks.updateTimeLog(v.taskId, v.logId, { minutes: v.minutes, note: v.note }),
    onSuccess: () => { refresh(); toast.success('Time entry updated'); },
  });
  const remove = useMutation({
    mutationFn: (v: { taskId: string; logId: string }) => apiClient.tasks.deleteTimeLog(v.taskId, v.logId),
    onSuccess: () => { refresh(); toast.success('Time entry deleted'); },
  });
  const add = useMutation({
    mutationFn: (v: { taskId: string; minutes: number; note?: string; date: string; userId: string }) => apiClient.tasks.addTimeLog(v.taskId, v.minutes, v.note, v.date, v.userId),
    onSuccess: () => { refresh(); toast.success('Time added'); },
  });
  return { update, remove, add };
}

function MinutesInput({ value, onChange }: { value: number; onChange: (m: number) => void }) {
  const h = Math.floor(value / 60);
  const m = value % 60;
  const box = 'neu-input !py-1 !px-2 w-16 text-sm text-center';
  return (
    <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
      <input type="number" min={0} max={ENTRY_MAX_MINUTES / 60} className={box} value={h} onChange={(e) => onChange(Math.min(ENTRY_MAX_MINUTES / 60, Math.max(0, Number(e.target.value) || 0)) * 60 + m)} aria-label="Hours" /> h
      <input type="number" min={0} max={59} className={box} value={m} onChange={(e) => onChange(h * 60 + Math.min(59, Math.max(0, Number(e.target.value) || 0)))} aria-label="Minutes" /> m
    </span>
  );
}

function SessionRow({ taskId, s, canEdit, isAdmin, edits }: { taskId: string; s: TimesheetDayTask['sessions'][number]; canEdit: boolean; isAdmin: boolean; edits: ReturnType<typeof useTimeEdits> }) {
  const [editing, setEditing] = useState(false);
  const [minutes, setMinutes] = useState(s.minutes);
  const [note, setNote] = useState(s.note ?? '');
  if (editing) {
    return (
      <li className="ts-session is-editing">
        <MinutesInput value={minutes} onChange={setMinutes} />
        <input className="neu-input !py-1 !px-2 text-sm flex-1 min-w-[10rem]" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note" />
        <button type="button" className="btn-primary !px-3 !py-1 text-xs" disabled={minutes < 1 || edits.update.isPending} onClick={() => edits.update.mutate({ taskId, logId: s.id, minutes, note }, { onSuccess: () => setEditing(false) })}>Save</button>
        <button type="button" className="text-xs underline" style={{ color: 'var(--text-muted)' }} onClick={() => { setEditing(false); setMinutes(s.minutes); setNote(s.note ?? ''); }}>Cancel</button>
      </li>
    );
  }
  return (
    <li className="ts-session">
      <span className="ts-session-at">{timeOfDay(s.logged_at)}</span>
      <b>{fmt(s.minutes)}</b>
      <span className="ts-session-note">{s.note}</span>
      <span className="inline-flex items-center gap-1">
        {canEdit && <button type="button" title="Edit this entry" aria-label="Edit this entry" className="ts-act" onClick={() => setEditing(true)}><Pencil className="w-3 h-3" /></button>}
        {canEdit && isAdmin && (
          <button
            type="button"
            title="Delete this entry"
            aria-label="Delete this entry"
            className="ts-act is-danger"
            onClick={async () => { if (await appConfirm({ title: 'Delete this time entry?', message: 'The task total is recalculated. This is recorded in the activity log.', confirmLabel: 'Delete', variant: 'danger' })) edits.remove.mutate({ taskId, logId: s.id }); }}
          ><Trash2 className="w-3 h-3" /></button>
        )}
      </span>
    </li>
  );
}

function AddTimeForm({ date, userId, tasks, edits, onClose }: { date: string; userId: string; tasks: TimesheetOverview['tasks']; edits: ReturnType<typeof useTimeEdits>; onClose: () => void }) {
  const choices = tasks.filter((t) => t.unit === 'hours');
  const [taskId, setTaskId] = useState(choices[0]?.task_id ?? '');
  const [minutes, setMinutes] = useState(60);
  const [note, setNote] = useState('');
  if (choices.length === 0) return <p className="text-xs italic py-2" style={{ color: 'var(--text-muted)' }}>No hours-per-day task in this period to add time to.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <NeuSelect compact value={taskId} onChange={setTaskId} style={{ width: '16rem', maxWidth: '100%' }} options={choices.map((t) => ({ value: t.task_id, label: t.title }))} />
      <MinutesInput value={minutes} onChange={setMinutes} />
      <input className="neu-input !py-1 !px-2 text-sm flex-1 min-w-[10rem]" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" />
      <button type="button" className="btn-primary !px-3 !py-1 text-xs" disabled={!taskId || minutes < 1 || edits.add.isPending} onClick={() => edits.add.mutate({ taskId, minutes, note: note || undefined, date, userId }, { onSuccess: onClose })}>Add</button>
      <button type="button" aria-label="Close" className="p-1" onClick={onClose}><X className="w-4 h-4" /></button>
    </div>
  );
}

/* ─── Day card ───────────────────────────────────────────────────────────── */

function TaskLine({ t, data, canOpen, edits }: { t: TimesheetDayTask; data: TimesheetOverview; canOpen: boolean; edits: ReturnType<typeof useTimeEdits> }) {
  const look = t.status_category === 'done' ? { tone: 'green', Icon: CheckCircle2 } : t.status_category === 'in_progress' ? { tone: 'blue', Icon: Clock } : { tone: 'amber', Icon: ListChecks };
  const kind = t.unit === 'hours' ? 'Hours per day' : t.unit === 'days' ? 'Planned in days' : 'No estimate';
  return (
    <li className="ts-row">
      <span className={`ts-row-ico tone-${look.tone}`}><look.Icon className="w-4 h-4" /></span>
      <div className="min-w-0">
        <p className="ts-row-name">
          {canOpen ? <Link to={taskPath({ id: t.task_id, title: t.title })} state={taskState({ id: t.task_id, title: t.title })} className="hover:underline">{t.title}</Link> : t.title}
        </p>
        <p className="ts-row-sub">{t.parent_title ? `Part of ${t.parent_title} · ${kind}` : kind}</p>
        {t.sessions.length === 0 && t.note && <p className="ts-row-sub">{t.note}</p>}
        {t.sessions.length > 0 && (
          <ul className="ts-sessions">
            {t.sessions.map((s) => <SessionRow key={s.id} taskId={t.task_id} s={s} canEdit={data.can_edit} isAdmin={data.is_admin} edits={edits} />)}
          </ul>
        )}
      </div>
      <span className="ts-row-state"><StatusChip label={t.status_label} category={t.status_category} /></span>
      <span className="ts-row-time">{t.minutes > 0 ? fmt(t.minutes) : '—'}</span>
    </li>
  );
}

function CallLine({ c }: { c: TimesheetOverview['days'][number]['calls'][number] }) {
  return (
    <li className="ts-row">
      <span className="ts-row-ico tone-violet"><PhoneCall className="w-4 h-4" /></span>
      <div className="min-w-0">
        <p className="ts-row-name">{c.customer_name}</p>
        {c.description && <p className="ts-row-sub">{c.description}</p>}
      </div>
      <span className="ts-row-state"><span className={`chip ${c.details_pending ? 'chip-amber' : 'chip-violet'}`}>{c.details_pending ? 'Details to add' : 'Customer call'}</span></span>
      <span className="ts-row-time is-quiet">{c.details_pending ? '—' : fmt(c.duration_minutes)}</span>
    </li>
  );
}

function DayCard({ day, data, canOpen, edits }: { day: TimesheetOverview['days'][number]; data: TimesheetOverview; canOpen: boolean; edits: ReturnType<typeof useTimeEdits> }) {
  const [adding, setAdding] = useState(false);
  const empty = day.tasks.length === 0 && day.calls.length === 0;
  const off = !day.is_working_day;
  const [y, m, d] = day.date.split('-').map(Number);
  const part = (o: Intl.DateTimeFormatOptions) => new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { ...o, timeZone: 'UTC' });
  const summary = [
    day.tasks.length > 0 ? `${day.tasks.length} task${day.tasks.length === 1 ? '' : 's'}` : '',
    day.calls.length > 0 ? `${day.calls.length} call${day.calls.length === 1 ? '' : 's'}${day.call_minutes > 0 ? ` (${fmt(day.call_minutes)})` : ''}` : '',
  ].filter(Boolean).join(' · ');
  const missing = empty && !off && !day.is_future;
  return (
    <article className={`ts-day ${off ? 'is-off' : ''}`} aria-label={dayLabel(day.date, day.weekday)}>
      <header className="ts-day-head">
        <span className="ts-date"><b>{d}</b><span>{part({ month: 'short' })}</span></span>
        <div className="ts-day-title">
          <h3>
            {part({ weekday: 'long' })}
            {off && <span className="chip">{day.is_holiday ? 'Holiday' : 'Weekend'}</span>}
          </h3>
          <p className={missing ? 'is-missing' : ''}>{summary || (missing ? 'Nothing recorded this working day' : 'Nothing recorded')}</p>
        </div>
        {data.can_edit && !day.is_future && (
          <button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs gap-1" aria-expanded={adding} onClick={() => setAdding((a) => !a)}><Plus className="w-3 h-3" />Add time</button>
        )}
        <div className="ts-total"><b>{day.logged_minutes > 0 ? fmt(day.logged_minutes) : '—'}</b><span>worked</span></div>
      </header>
      {adding && <div className="ts-add"><AddTimeForm date={day.date} userId={data.user.id} tasks={data.tasks} edits={edits} onClose={() => setAdding(false)} /></div>}
      {!empty && (
        <ul className="ts-rows">
          {day.tasks.map((t) => <TaskLine key={t.task_id} t={t} data={data} canOpen={canOpen} edits={edits} />)}
          {day.calls.map((c) => <CallLine key={c.id} c={c} />)}
        </ul>
      )}
    </article>
  );
}

/* ─── Chart and score ────────────────────────────────────────────────────── */

/** Hours worked per working day, in the app's own blue, against the 8-hour day. */
function HoursChart({ days }: { days: TimesheetOverview['days'] }) {
  const items = days.filter((d) => (d.is_working_day || d.logged_minutes > 0) && !d.is_future).slice(-62);
  const peak = Math.max(480, ...items.map((d) => d.logged_minutes));
  const top = Math.ceil(peak / 120) * 2; // the axis tops out at a whole, even number of hours
  // the days share the width of the card; a long period keeps a readable width and scrolls sideways
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setRoom(el.clientWidth);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const left = 34;
  const slot = Math.max(30, items.length ? (room - left - 8) / items.length : 30);
  const bar = Math.min(34, Math.max(18, Math.round(slot * 0.5)));
  const height = 168 + 10;
  const base = height - 40;
  const plot = base - 12;
  const width = left + items.length * slot + 8;
  const y = (mins: number) => base - (mins / 60 / top) * plot;
  const ticks = [0, top / 2, top];
  return (
    <div ref={box} className="overflow-x-auto overflow-y-hidden">
      <svg role="img" aria-label="Hours worked, day by day" viewBox={`0 0 ${width} ${height}`} style={{ display: 'block', width, height }}>
        <defs>
          <linearGradient id="hoursBar" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#3d5bff" />
            <stop offset="100%" stopColor="#3d5bff" />
          </linearGradient>
        </defs>
        {ticks.map((h) => (
          <g key={h}>
            <line x1={left} x2={width - 4} y1={y(h * 60)} y2={y(h * 60)} stroke="var(--line)" strokeWidth="1" />
            <text x={left - 6} y={y(h * 60) + 3.5} textAnchor="end" fontSize="10" fill="var(--text-faint)">{h}h</text>
          </g>
        ))}
        <line x1={left} x2={width - 4} y1={y(480)} y2={y(480)} stroke="#3d5bff" strokeWidth="1" strokeDasharray="4 4" opacity="0.55" />
        {items.map((d, i) => {
          const cx = left + i * slot + slot / 2;
          const h = d.logged_minutes > 0 ? Math.max(3, base - y(d.logged_minutes)) : 0;
          const dd = d.date.split('-')[2];
          return (
            <g key={d.date}>
              <title>{`${dayLabel(d.date, d.weekday)}: ${d.logged_minutes > 0 ? fmt(d.logged_minutes) : 'no hours'}${d.calls.length > 0 ? ` · ${d.calls.length} call${d.calls.length === 1 ? '' : 's'}, ${fmt(d.call_minutes)} (not in the hours)` : ''}`}</title>
              {h > 0 ? <rect x={cx - bar / 2} y={base - h} width={bar} height={h} rx={5} fill="url(#hoursBar)" /> : <rect x={cx - bar / 2} y={base - 2} width={bar} height={2} rx={1} fill="var(--line)" />}
              <text x={cx} y={base + 13} textAnchor="middle" fontSize="10" fontWeight={dd === '01' ? 700 : 500} fill="var(--text-muted)">{Number(dd)}</text>
              {d.calls.length > 0 && <circle cx={cx} cy={base + 34} r={2.6} fill="var(--t-blue)" />}
              <text x={cx} y={base + 25} textAnchor="middle" fontSize="8.5" fill="var(--text-faint)">{d.weekday.slice(0, 1)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** The wide layout's bars: hours on each working day against the 8-hour day. */
function DayBars({ days }: { days: TimesheetOverview['days'] }) {
  const items = days.filter((d) => (d.is_working_day || d.logged_minutes > 0) && !d.is_future).slice(-62);
  if (!items.some((d) => d.logged_minutes)) return <p className="muted small" style={{ padding: '24px 0', textAlign: 'center' }}>No hours in this period.</p>;
  const top = Math.ceil(Math.max(480, ...items.map((d) => d.logged_minutes)) / 120) * 2;
  const at = (mins: number) => (mins / 60 / top) * 100;
  return (
    <div className="chart" role="img" aria-label="Hours worked, day by day">
      <div className="axis">{[top, top / 2, 0].map((h) => <span key={h}>{h}h</span>)}</div>
      <div className="plot">
        <i className="eight" style={{ bottom: `${at(480)}%` }} />
        <div className="bars">{items.map((d) => <span key={d.date} title={`${dayLabel(d.date, d.weekday)}: ${fmt(d.logged_minutes)}`}><i style={{ height: `${at(d.logged_minutes)}%` }} /></span>)}</div>
      </div>
      <div className="dates_">{items.map((d) => <span key={d.date}><b>{Number(d.date.slice(8))}</b>{d.weekday.slice(0, 1)}</span>)}</div>
    </div>
  );
}

function ScoreRing({ score }: { score: number }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score));
  const color = pct >= 75 ? '#10b981' : pct >= 50 ? '#3d5bff' : pct >= 25 ? '#3d5bff' : '#ef4444';
  return (
    <div className="relative h-20 w-20 shrink-0">
      <svg viewBox="0 0 72 72" className="absolute inset-0 -rotate-90">
        <circle cx="36" cy="36" r={r} fill="none" stroke="var(--line)" strokeWidth="7" />
        <circle cx="36" cy="36" r={r} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-xl font-black tabular-nums" style={{ color }}>{Math.round(score)}</span>
    </div>
  );
}

function ScoreFigure({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="ts-figure">
      <span>{label}</span>
      <b>{value}</b>
      {sub && <small>{sub}</small>}
    </div>
  );
}

function ScoreBand({ data, scorecardHref }: { data: TimesheetOverview; scorecardHref: string }) {
  const score = data.score;
  const notes = (score?.flags ?? []).filter((f) => f.key !== 'provisional');
  return (
    <section className="neu-card p-5 rounded-2xl shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}><Trophy className="w-4 h-4" style={{ color: 'var(--brand)' }} />Score for this period</h3>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--text-faint)' }}>{fmtYmd(data.range.from)} to {fmtYmd(data.range.to)}{score?.provisional ? ' · early in the period, so it can still change' : ''}</p>
        </div>
        {score && <Link to={scorecardHref} className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs">See how this score was worked out</Link>}
      </div>
      {score ? (
        <>
          <div className="ts-score">
            <div className="ts-ring">
              <ScoreRing score={score.overall_score} />
              <span>Score out of 100</span>
            </div>
            <ScoreFigure label="Marks earned" value={score.marks_total} />
            <ScoreFigure label="From tasks" value={score.task_marks} sub={score.progress_marks != null ? `${score.progress_marks} for working on them, ${score.completion_marks ?? 0} for finishing` : undefined} />
            <ScoreFigure label="From customer calls" value={score.call_marks} />
            {score.waiting_marks > 0 && <ScoreFigure label="Still to earn" value={`about ${score.waiting_marks}`} sub="From late tasks not finished yet" />}
          </div>
          {notes.length > 0 && (
            <div className="ts-checks">
              <h4>Things to check</h4>
              <ul>
                {notes.map((f) => <li key={f.key}>{f.text}</li>)}
              </ul>
            </div>
          )}
        </>
      ) : (
        <p className="mt-3 text-sm" style={{ color: 'var(--text-muted)' }}>Nothing has been scored in this period yet.</p>
      )}
    </section>
  );
}

/* ─── Page ───────────────────────────────────────────────────────────────── */

type View = 'days' | 'tasks';
type TaskSortKey = 'title' | 'status' | 'type' | 'days' | 'hours' | 'estimate' | 'total' | 'due';

export function EmployeeDetailPage() {
  const { userId: ref } = useParams<{ userId: string }>();
  const [params, setParams] = useSearchParams();
  const { id: userId, loading: resolving } = useUserRef(ref, userTimesheetPath, typeof window !== 'undefined' ? window.location.search : '');
  const paths = useUserPaths();
  const backDeptId = params.get('dept') ?? '';

  // The period travels with the link from the list, so "Last Month" there is still "Last Month" here.
  const urlPreset = params.get('period');
  const preset: Exclude<DatePreset, 'all'> | 'custom' = isPreset(urlPreset) ? urlPreset : params.get('from') && params.get('to') ? 'custom' : 'month';
  const range = useMemo(() => {
    if (preset === 'custom') return { from: params.get('from')!, to: params.get('to')! };
    return presetRange(preset)!;
  }, [preset, params]);
  const setPreset = (p: Exclude<DatePreset, 'all'>) => {
    const next = new URLSearchParams(params);
    next.set('period', p);
    next.delete('from');
    next.delete('to');
    setParams(next, { replace: true });
  };
  const setCustom = (from: string, to: string) => {
    const next = new URLSearchParams(params);
    next.delete('period');
    next.set('from', from);
    next.set('to', to);
    setParams(next, { replace: true });
  };

  const { data, isLoading, isError, error, refetch } = useUserTimesheet(userId, range);
  const edits = useTimeEdits(() => { void refetch(); });
  const [view, setView] = usePersistedState<View>('timesheet.person.view', 'days');
  const [showOff, setShowOff] = usePersistedState('timesheet.person.showOff', false);

  const taskSort = useSort<TimesheetOverview['tasks'][number], TaskSortKey>(
    data?.tasks ?? [],
    {
      title: (t) => t.title,
      status: (t) => t.status_label,
      type: (t) => t.unit,
      days: (t) => t.days_worked * 8,
      hours: (t) => t.minutes,
      estimate: (t) => t.estimate_minutes,
      total: (t) => t.logged_total_minutes,
      due: (t) => (endOf(t) ? new Date(endOf(t)!) : null),
    },
    { key: 'days', dir: 'desc' },
  );

  const days = useMemo(() => {
    const list = (data?.days ?? []).filter((d) => !d.is_future && (showOff || d.is_working_day || d.tasks.length > 0 || d.calls.length > 0));
    return [...list].reverse(); // newest day first
  }, [data, showOff]);

  const isMobile = useIsMobile();
  // only the signed-in person's leave dates are known here
  const myId = useSessionStore((s) => s.currentUser?.id);
  const { data: leave } = useQuery({ queryKey: ['leave-mine'], queryFn: () => apiClient.leave.mine(), enabled: !!userId && userId === myId });
  const onLeave = (d: string) => userId === myId && !!leave?.some((l) => d >= l.from_date.slice(0, 10) && d <= l.to_date.slice(0, 10));
  const [adding, setAdding] = useState<string | null>(null);
  const awayDays = (data?.days ?? []).filter((d) => d.is_working_day && !d.is_future && onLeave(d.date)).length;

  if (isLoading || resolving) {
    return (
      <ContentLoader />
    );
  }
  if (isError || !data) {
    return <EmptyState icon={<AlertTriangle className="w-8 h-8" />} title="Could not open this timesheet" subtitle={(error as Error | null)?.message ?? 'Try again in a moment.'} />;
  }

  const { totals } = data;
  const canOpen = true;

  const backTo = `/tasks/timesheet/employees${backDeptId ? `?dept=${backDeptId}` : ''}${params.get('period') ? `${backDeptId ? '&' : '?'}period=${params.get('period')}` : ''}`;
  const sortHead = (key: TaskSortKey, label: string) => (
    <span key={key}><button type="button" data-th="bytask" aria-pressed={taskSort.sortKey === key} title={`Sort by ${label}`} onClick={() => taskSort.toggle(key)}>{label}<i>{taskSort.sortKey !== key ? '↕' : taskSort.sortDir === 'asc' ? '↑' : '↓'}</i></button></span>
  );
  const taskName = (t: { task_id: string; title: string; parent_title?: string | null }) => (
    <>
      <Link className="name" to={taskPath({ id: t.task_id, title: t.title, parent_title: t.parent_title })} state={taskState({ id: t.task_id })}>{t.title}</Link>
      {t.parent_title && <span className="subof"> (subtask of {t.parent_title})</span>}
    </>
  );
  const score = data.score;

  if (!isMobile) return (
    <div className="stack">
      <div className="head card banner">
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <Avatar name={data.user.name} userId={data.user.id} size={36} className="av l" />
          <div><h1>{data.user.name}</h1><p className="muted">{[data.user.email, data.user.department_name].filter(Boolean).join(' · ')}</p></div>
        </div>
        <div className="row"><Link className="btn small" to={backTo}><ArrowLeft className="i" />All employees</Link></div>
      </div>

      <div className="card filterbox">
        <div className="filterline">
          <div className="seg" role="group" aria-label="Period">
            {PRESETS.map((p) => <button key={p} type="button" aria-pressed={preset === p} onClick={() => setPreset(p)}>{DATE_PRESET_LABEL[p]}</button>)}
          </div>
          <span className="dates">
            <span className="range">From<NeuDatePicker clearable={false} value={range.from} max={range.to} onChange={(v) => v && setCustom(v, range.to)} placeholder="From" /></span>
            <span className="range">To<NeuDatePicker clearable={false} value={range.to} min={range.from} onChange={(v) => v && setCustom(range.from, v)} placeholder="To" /></span>
          </span>
        </div>
      </div>

      {data.running_timer && <p className="card small"><i className="livedot" /> On the clock now: <b>{data.running_timer.title}</b> since {timeOfDay(data.running_timer.started_at)}</p>}

      <Tiles figures={[
        { label: 'Hours worked', value: fmt(totals.logged_minutes), note: `${totals.hours_tasks} hours-per-day ${totals.hours_tasks === 1 ? 'task' : 'tasks'}`, color: 'brand', icon: Clock },
        { label: 'Tasks worked on', value: totals.tasks_worked, note: `${totals.day_tasks} planned as full days (8 hours each)`, color: 'violet', icon: ListChecks },
        { label: 'Customer calls', value: totals.calls, note: totals.call_minutes > 0 ? `${fmt(totals.call_minutes)} on calls` : 'none in this period', color: 'green', icon: PhoneCall },
        { label: 'Days with work', value: totals.days_with_work, note: `of ${totals.working_days} working days${totals.days_without_work > 0 ? ` · ${totals.days_without_work} empty` : ''}${awayDays ? ` · ${awayDays} on leave` : ''}`, color: 'amber', icon: CheckCircle2 },
      ]} />

      <section className="card scoreband">
        <header>
          <div>
            <h2 className="row"><Trophy className="i" />Score for this period</h2>
            <p className="small muted">{fmtYmd(data.range.from)} to {fmtYmd(data.range.to)}{score?.provisional ? ' · early in the period, so it can still change' : ''}</p>
          </div>
          {score && <Link className="btn small" to={paths.scorecardOf(data.user.id)}>See how this score was worked out</Link>}
        </header>
        {score ? (
          <>
            <div className="scorerow">
              <div className="scorering">
                <div className="ring" style={{ ['--p' as string]: score.overall_score }}><div><b>{Math.round(score.overall_score)}</b></div></div>
                <span className="small muted">Score out of 100</span>
              </div>
              <div className="figure"><span>Marks earned</span><b>{score.marks_total}</b><small /></div>
              <div className="figure"><span>From tasks</span><b>{score.task_marks}</b><small>{score.progress_marks != null ? `${score.progress_marks} for working on them, ${score.completion_marks ?? 0} for finishing` : ''}</small></div>
              <div className="figure"><span>From customer calls</span><b>{score.call_marks}</b><small /></div>
              {score.waiting_marks > 0 && <div className="figure"><span>Still to earn</span><b>about {score.waiting_marks}</b><small>From late tasks not finished yet</small></div>}
            </div>
            {score.flags.filter((f) => f.key !== 'provisional').map((f) => <p key={f.key} className="chip warn" style={{ whiteSpace: 'normal' }}><AlertTriangle className="i" />{f.text}</p>)}
          </>
        ) : (
          <p className="muted small">Nothing has been scored in this period yet.</p>
        )}
      </section>

      <section className="card reveal">
        <header>
          <h2 className="row"><span className="hicon hi-board"><CalendarDays className="i" /></span>Hours worked, day by day</h2>
          <span className="row small muted"><i className="key" style={{ background: 'var(--brand)' }} />Hours worked<i className="dash" />8-hour day</span>
        </header>
        <DayBars days={data.days} />
        <p className="small muted" style={{ marginTop: 12 }}>Office hours are {data.working_hours}. Hours tasks run their own clock; a task planned in days counts on each working day it was in progress.</p>
      </section>

      <div className="row">
        <div className="seg" role="group" aria-label="View">
          {(['days', 'tasks'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{v === 'days' ? 'By day' : 'By task'}</button>)}
        </div>
        {view === 'days' && <label className="check small"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show weekends and holidays</label>}
      </div>

      {view === 'days' ? (
        days.length === 0 ? (
          <section className="card"><EmptyState icon={<CalendarDays className="w-8 h-8" />} title="Nothing in this period" subtitle="No tasks, hours or calls were recorded. Try a longer period." /></section>
        ) : days.map((d) => {
          const away = d.is_working_day && onLeave(d.date);
          const summary = [
            d.tasks.length > 0 && `${d.tasks.length} ${d.tasks.length === 1 ? 'task' : 'tasks'}`,
            d.calls.length > 0 && `${d.calls.length} ${d.calls.length === 1 ? 'call' : 'calls'}${d.call_minutes ? ` (${fmt(d.call_minutes)})` : ''}`,
          ].filter(Boolean).join(' · ') || (away ? 'On leave' : d.is_working_day ? 'Nothing recorded this working day' : d.is_holiday ? 'Holiday' : 'Weekend');
          const at = new Date(`${d.date}T00:00:00`);
          return (
            <section key={d.date} className={`card reveal dayrow ${d.is_working_day ? '' : 'rest'}`}>
              <header>
                <div className="row">
                  <span className="datebadge"><b>{at.getDate()}</b>{at.toLocaleDateString('en-GB', { month: 'short' })}</span>
                  <div><h2>{at.toLocaleDateString('en-GB', { weekday: 'long' })}</h2><span className="small muted">{summary}</span></div>
                </div>
                <div className="row">
                  {away && <span className="chip leave">On leave</span>}
                  {data.can_edit && !d.is_future && <button type="button" className="btn small" aria-expanded={adding === d.date} onClick={() => setAdding((a) => (a === d.date ? null : d.date))}><Plus className="i" />Add time</button>}
                  <span className="daytotal"><b>{d.logged_minutes ? fmt(d.logged_minutes) : '–'}</b><small>worked</small></span>
                </div>
              </header>
              {adding === d.date && <AddTimeForm date={d.date} userId={data.user.id} tasks={data.tasks} edits={edits} onClose={() => setAdding(null)} />}
              <Flow items={[...d.tasks.map((t) => (
                <div className="note" key={t.task_id}>
                  <span className={`sbadge s-${t.status_category}`}>{t.status_category === 'done' ? <CheckCircle2 className="i" /> : <Clock className="i" />}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {taskName(t)}
                    <div className="small muted">{[t.unit === 'hours' ? 'Hours per day' : t.unit === 'days' ? 'Planned in days' : 'No estimate', t.sessions.length === 0 && t.note].filter(Boolean).join(' · ')}</div>
                    {t.sessions.length > 0 && <ul className="ts-sessions">{t.sessions.map((s) => <SessionRow key={s.id} taskId={t.task_id} s={s} canEdit={data.can_edit} isAdmin={data.is_admin} edits={edits} />)}</ul>}
                  </div>
                  <span className="chip">{t.status_label}</span>
                  <b className="num">{t.minutes ? fmt(t.minutes) : '–'}</b>
                </div>
              )),
              ...d.calls.map((c) => (
                <div className="note" key={c.id}>
                  <span className="sbadge s-in_review"><PhoneCall className="i" /></span>
                  <div style={{ flex: 1 }}><span className="name">{c.customer_name}</span><div className="small muted">{c.details_pending ? 'Details to add' : c.description || 'Customer call'}</div></div>
                  <b className="num">{c.details_pending ? '–' : fmt(c.duration_minutes)}</b>
                </div>
              ))]} size={4} className="notelist">{(x) => x}</Flow>
            </section>
          );
        })
      ) : taskSort.sorted.length === 0 ? (
        <section className="card"><EmptyState icon={<ListChecks className="w-8 h-8" />} title="No tasks in this period" subtitle="Try a longer period." /></section>
      ) : (
        <div className="tbl" style={{ ['--n' as string]: 7 }}>
          <div className="tr th">
            {sortHead('title', 'Task')}{sortHead('status', 'Status')}{sortHead('type', 'Type')}{sortHead('days', 'Hours worked')}{sortHead('hours', 'Hours in period')}{sortHead('estimate', 'Estimate')}{sortHead('total', 'Total logged')}{sortHead('due', 'Due')}
          </div>
          {taskSort.sorted.map((t) => (
            <div className="tr" key={t.task_id}>
              <div data-label="Task">{taskName(t)}</div>
              <div data-label="Status"><span className="chip">{t.status_label}</span></div>
              <div data-label="Type">{t.unit === 'hours' ? 'Hours per day' : t.unit === 'days' ? 'Days of 8 hours' : '–'}</div>
              <div data-label="Hours worked"><b>{Math.round(t.days_worked * 8)}</b></div>
              <div data-label="Hours in period">{t.unit === 'days' ? <span className="small muted">no clock</span> : fmt(t.minutes)}</div>
              <div data-label="Estimate">{t.estimate_minutes ? fmt(t.estimate_minutes) : '–'}</div>
              <div data-label="Total logged">{t.unit === 'days' ? '–' : fmt(t.logged_total_minutes)}</div>
              <div data-label="Due">{shortDate(endOf(t))}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Who, and which period */}
      <div className="page-banner !items-center">
        <div className="flex items-center gap-4 min-w-0">
          <Link to={backTo} className="nav-icon-btn shrink-0 max-md:!hidden" aria-label="Back to the timesheet" title="Back to the timesheet">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <Avatar name={data.user.name} size={48} />
          <div className="min-w-0">
            <h1 className="break-words">{data.user.name}</h1>
            <p className="text-xs break-words" style={{ color: 'var(--text-muted)' }}>{[data.user.email, data.user.department_name].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <div className="flex flex-col gap-2 lg:items-end">
          <QuickChips label="Period" allowOff={false} offLabel="Chosen days" options={PRESETS.map((p) => ({ key: p, label: DATE_PRESET_LABEL[p] }))} value={preset === 'custom' ? '' : preset} onChange={(p) => p && setPreset(p)} />
          <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <NeuDatePicker compact value={range.from} max={range.to} onChange={(v) => v && setCustom(v, range.to)} placeholder="From" style={{ width: '9.5rem' }} />
            to
            <NeuDatePicker compact value={range.to} min={range.from} onChange={(v) => v && setCustom(range.from, v)} placeholder="To" style={{ width: '9.5rem' }} />
          </div>
        </div>
      </div>

      {data.running_timer && (
        <div className="rounded-2xl px-4 py-3 text-sm flex items-center gap-2" style={{ background: 'color-mix(in srgb, #3d5bff 10%, var(--surface))', border: '1px solid color-mix(in srgb, #3d5bff 35%, var(--surface))' }}>
          <span className="w-2 h-2 rounded-full bg-green-600 animate-pulse" />
          <span style={{ color: 'var(--text-primary)' }}>On the clock now: <strong>{data.running_timer.title}</strong> since {timeOfDay(data.running_timer.started_at)}</span>
        </div>
      )}

      {/* The numbers */}
      <div className="m-kpis grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Kpi icon={<Clock className="w-4 h-4" />} label="Hours worked" value={fmt(totals.logged_minutes)} sub={`${totals.hours_tasks} hours-per-day task${totals.hours_tasks === 1 ? '' : 's'}`} tone="blue" />
        <Kpi icon={<ListChecks className="w-4 h-4" />} label="Tasks worked on" value={String(totals.tasks_worked)} sub={`${totals.day_tasks} planned as full days (8 hours each)`} tone="violet" />
        <Kpi icon={<PhoneCall className="w-4 h-4" />} label="Customer calls" value={String(totals.calls)} sub={totals.call_minutes > 0 ? `${fmt(totals.call_minutes)} on calls` : 'none in this period'} tone="emerald" />
        <Kpi icon={<CheckCircle2 className="w-4 h-4" />} label="Days with work" value={`${totals.days_with_work}`} sub={`of ${totals.working_days} working days${totals.days_without_work > 0 ? ` · ${totals.days_without_work} empty` : ''}`} tone={totals.days_without_work > 0 ? 'amber' : 'slate'} />
      </div>

      <ScoreBand data={data} scorecardHref={paths.scorecardOf(data.user.id)} />

      {/* Hours per day */}
      <section className="neu-card p-5 rounded-2xl shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Hours worked, day by day</h3>
          <span className="flex items-center gap-4 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded" style={{ background: '#3d5bff' }} />Hours worked</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t border-dashed" style={{ borderColor: '#3d5bff' }} />8-hour day</span>
          </span>
        </div>
        {data.days.some((d) => d.logged_minutes > 0) ? (
          <HoursChart days={data.days} />
        ) : (
          <p className="py-6 text-center text-sm" style={{ color: 'var(--text-muted)' }}>No hours in this period.</p>
        )}
        <p className="mt-3 text-xs leading-relaxed" style={{ color: 'var(--text-faint)' }}>Office hours are {data.working_hours}. Hours tasks run their own clock; a task planned in days counts on each working day it was in progress.</p>
      </section>

      {/* The days and the tasks */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="seg">
          {(['days', 'tasks'] as const).map((v) => (
            <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} className="seg-btn">
              {v === 'days' ? 'By day' : 'By task'}
            </button>
          ))}
        </div>
        {view === 'days' && (
          <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--text-muted)' }}>
            <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show weekends and holidays
          </label>
        )}
        {view === 'tasks' && (
          <SortBar
            sortKey={taskSort.sortKey}
            sortDir={taskSort.sortDir}
            onSort={taskSort.toggle}
            options={[
              { key: 'title', label: 'Task' },
              { key: 'status', label: 'Status' },
              { key: 'type', label: 'Type' },
              { key: 'days', label: 'Hours worked', firstDir: 'desc' },
              { key: 'hours', label: 'Hours', firstDir: 'desc' },
              { key: 'estimate', label: 'Estimate', firstDir: 'desc' },
              { key: 'due', label: 'Due date' },
            ]}
          />
        )}
      </div>

      {view === 'days' ? (
        days.length === 0 ? (
          <div className="neu-card p-8 rounded-2xl"><EmptyState icon={<CalendarDays className="w-8 h-8" />} title="Nothing in this period" subtitle="No tasks, hours or calls were recorded. Try a longer period." /></div>
        ) : (
          <div className="space-y-3">{days.map((d) => <DayCard key={d.date} day={d} data={data} canOpen={canOpen} edits={edits} />)}</div>
        )
      ) : taskSort.sorted.length === 0 ? (
        <div className="neu-card p-8 rounded-2xl"><EmptyState icon={<ListChecks className="w-8 h-8" />} title="No tasks in this period" subtitle="Try a longer period." /></div>
      ) : (
        <div className="neu-card !p-0 overflow-x-auto rounded-2xl shadow-sm">
          <table className="m-grid neu-table">
            <thead>
              <tr>
                <th className="pl-5 text-left">Task</th>
                <th className="text-left">Status</th>
                <th className="text-left">Type</th>
                <th className="text-right">Hours worked</th>
                <th className="text-right">Hours in period</th>
                <th className="text-right">Estimate</th>
                <th className="text-right">Total logged</th>
                <th className="text-left pr-5">Due</th>
              </tr>
            </thead>
            <tbody>
              {taskSort.sorted.map((t) => (
                <tr key={t.task_id}>
                  <td className="pl-5">
                    <Link to={taskPath({ id: t.task_id, title: t.title })} state={taskState({ id: t.task_id, title: t.title })} className="font-semibold hover:underline break-words" style={{ color: 'var(--text-primary)' }}>{t.title}</Link>
                    {t.parent_title && <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Part of {t.parent_title}</p>}
                  </td>
                  <td><StatusChip label={t.status_label} category={t.status_category} /></td>
                  <td className="text-xs">{t.unit === 'hours' ? 'Hours per day' : t.unit === 'days' ? 'Planned as days of 8 hours' : '—'}</td>
                  <td className="text-right tabular-nums font-bold">{Math.round(t.days_worked * 8)}</td>
                  <td className="text-right tabular-nums">{t.unit === 'days' ? <span className="text-xs" style={{ color: 'var(--text-faint)' }}>no clock</span> : fmt(t.minutes)}</td>
                  <td className="text-right tabular-nums">{t.estimate_minutes ? fmt(t.estimate_minutes) : '—'}</td>
                  <td className="text-right tabular-nums">{t.unit === 'days' ? '—' : fmt(t.logged_total_minutes)}</td>
                  <td className="pr-5 text-xs">{shortDate(endOf(t))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
