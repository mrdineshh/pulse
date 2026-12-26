import { dayMonthYear } from '../../lib/locale';
import { useState, type ReactNode } from 'react';
import { Popup } from '../../components/ui/Popup';
import { Trophy, ArrowRight, Clock, PhoneCall, ListChecks, Users, RotateCcw, Hourglass, Gauge, CheckCircle2, AlertTriangle } from 'lucide-react';
import { fmtYmd } from '../../lib/utils/dates';
import { RemindButton } from '../../components/ui/RemindButton';
import { useSessionStore } from '../../lib/auth/session-store';
import { SCORECARD_STYLE_LABELS, type Scorecard, type ScorecardTaskItem } from '@taskapp/shared-types';
import { CountUp } from '../../components/ui/CountUp';

const fmt = (n: number | null | undefined) => (typeof n !== 'number' || !Number.isFinite(n) ? '0' : Number.isInteger(n) ? String(n) : n.toFixed(1));
const ringColor = (score: number) => (score >= 75 ? 'var(--ring-1)' : score >= 50 ? 'var(--ring-2)' : score >= 25 ? 'var(--ring-3)' : 'var(--ring-4)');

function Ring({ score, empty }: { score: number; empty: boolean }) {
  const r = 52;
  const circ = 2 * Math.PI * r;
  const pct = Math.min(100, Math.max(0, score));
  const color = ringColor(pct);
  return (
    <div className="relative flex h-40 w-40 shrink-0 items-center justify-center">
      <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r={r} fill="none" stroke="var(--neu-dark)" strokeWidth="9" />
        {!empty && <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(pct / 100) * circ} ${circ}`} style={{ transition: 'stroke-dasharray .6s ease' }} />}
      </svg>
      <div className="z-10 text-center">
        <p className="text-4xl font-extrabold tabular-nums leading-none" style={{ color: empty ? 'var(--ink-3)' : color }}>{empty ? '—' : <CountUp value={fmt(score)} />}</p>
        <p className="mt-1 text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>out of 100</p>
      </div>
    </div>
  );
}

/** Two short lines, for the person's own page ("you") or a colleague's ("they"): the marks that make 100, and where they stand. */
function FullScoreNote({ m, own }: { m: NonNullable<Scorecard['marks']>; own: boolean }) {
  const v = m.variable!;
  const running = !!m.period?.provisional || v.open_counted;
  const who = own ? 'you' : 'they';
  const Who = own ? 'You' : 'They';
  const unit = v.mode === 'bonus' ? 'task marks' : 'marks';
  const rate = v.mode === 'balanced' ? v.call_rate ?? 0 : 0;
  // time away lowers what is asked
  const needed = Math.round((v.full_marks / Math.max(1, v.lift)) * 10) / 10;
  const have = v.mode === 'bonus' ? m.tasks : v.mode === 'balanced' ? Math.round((m.tasks + rate * m.calls) * 10) / 10 : m.total;
  const left = v.your_marks >= v.full_marks - 0.05 ? 0 : Math.ceil(Math.max(0, needed - have) * 10 - 1e-6) / 10;
  return (
    <div className="mt-2 max-w-2xl text-sm font-semibold leading-relaxed" style={{ color: 'var(--ink-2)' }}>
      <p>100 on 100 needs <strong style={{ color: 'var(--ink)' }}>{fmt(needed)} {unit}</strong>. {v.mode === 'balanced' ? (own ? 'Yours count as' : 'Theirs count as') : `${Who} ${running ? 'have' : 'had'}`} <strong style={{ color: 'var(--ink)' }}>{fmt(have)}</strong>.</p>
      <p>
        {left > 0 ? `${Who} ${running ? 'need' : 'were short by'} ${fmt(left)} ${running ? 'more' : 'marks'}.` : `That is full marks.`}
        {v.mode === 'bonus' && left > 0 && v.call_bonus > 0 ? ` Calls added ${fmt(v.call_bonus)} to the score.` : ''}
        {v.mode === 'balanced' ? ` A call mark counts as ${Math.round(rate * 100) / 100} here, so tasks and calls weigh the same.` : ''}
        {v.floor_applied ? ` It was a quiet ${running ? 'period so far' : 'period'}, so the lowest full mark applies.` : ''}
      </p>
    </div>
  );
}

/** The score out of 100, the marks behind it, and where the marks came from. Used on the main page and the person's page. */
export function MarksSummary({ data }: { data: Scorecard }) {
  const m = data.marks;
  const empty = !m || (data.raw?.assessed_count ?? 0) === 0;
  const currentUserId = useSessionStore((st) => st.currentUser?.id);
  return (
    <div className="neu-card flex flex-col items-center gap-6 md:flex-row">
      <Ring score={m?.score ?? 0} empty={empty} />
      <div className="min-w-0 flex-1 w-full">
        {empty ? (
          <>
            <p className="text-xl font-extrabold" style={{ color: 'var(--ink)' }}>Nothing earned yet</p>
            <p className="mt-1 text-sm" style={{ color: 'var(--ink-2)' }}>Marks come from calls and days worked on tasks.</p>
          </>
        ) : (
          <>
            <p className="text-3xl md:text-4xl font-extrabold leading-tight tabular-nums" style={{ color: 'var(--ink)' }}><CountUp value={fmt(m!.total)} /> <span className="text-xl md:text-2xl font-bold" style={{ color: 'var(--ink-2)' }}>marks earned</span></p>
            {m!.variable ? (
              <FullScoreNote m={m!} own={!!currentUserId && currentUserId === data.user_id} />
            ) : (
              <p className="mt-1 text-sm font-semibold" style={{ color: 'var(--ink-2)' }}>
                {m!.split ? `Tasks ${m!.split.tasks_pct}% and calls ${m!.split.calls_pct}% of your score` : `${fmt(m!.top_marks)} marks is a score of 100`}
              </p>
            )}
            <div className="m-score mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                { label: 'From calls', value: fmt(m!.calls), sub: `${m!.stats.calls} call${m!.stats.calls === 1 ? '' : 's'}`, color: 'var(--t-blue)' },
                { label: 'From tasks', value: fmt(m!.tasks), sub: finishedText(m!.stats), color: 'var(--t-blue)' },
                { label: 'Still to earn', value: m!.stats.waiting > 0 ? `~${fmt(m!.waiting_marks)}` : '0', sub: m!.stats.waiting > 0 ? `${m!.stats.waiting} late task${m!.stats.waiting === 1 ? '' : 's'} not finished yet` : 'No late tasks', color: 'var(--t-blue)' },
              ].map((t) => (
                <div key={t.label} className="rounded-2xl px-3 py-3" style={{ background: 'var(--surface-2)' }}>
                  <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--ink-2)' }}><span className="h-2 w-2 rounded-full" style={{ background: t.color }} />{t.label}</p>
                  <p className="mt-1 text-4xl font-extrabold leading-none tabular-nums" style={{ color: 'var(--ink)' }}><CountUp value={t.value} /></p>
                  <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>{t.sub}</p>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** "1 Nov 2026 to 30 Nov 2026" (organisation time) for the period a scorecard covers. */
function periodText(startIso: string, endIso: string): string {
  const ymd = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);
  const f = (k: string) => dayMonthYear(new Date(k), true);
  const a = ymd(startIso);
  const e = ymd(endIso);
  return a === e ? f(a) : `${f(a)} to ${f(e)}`;
}

function Step({ n, title, hint, children }: { n: number; title: string; hint: string; children: ReactNode }) {
  return (
    <section className="neu-card space-y-4">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white" style={{ background: 'var(--hero)' }}>{n}</span>
        <div className="min-w-0">
          <h3 className="text-base font-extrabold" style={{ color: 'var(--ink)' }}>{title}</h3>
          <p className="text-xs" style={{ color: 'var(--ink-3)' }}>{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Box({ icon, label, value, sub, tone }: { icon: ReactNode; label: string; value: ReactNode; sub: string; tone: string }) {
  return (
    <div className={`rounded-2xl p-4 tone-${/coral|dc26|ef44|red/i.test(tone) ? 'coral' : /f59e|amber|d97/i.test(tone) ? 'amber' : /10b9|green|emer|059/i.test(tone) ? 'green' : /8b5c|violet|purp|7c3a/i.test(tone) ? 'violet' : 'blue'}`} style={{ background: 'var(--tone-soft)' }}>
      <div className="flex items-center gap-2">
        <span className="box-ico flex h-7 w-7 items-center justify-center rounded-lg">{icon}</span>
        <p className="text-xs font-bold">{label}</p>
      </div>
      <p className="mt-2 text-2xl font-extrabold tabular-nums">{typeof value === 'string' || typeof value === 'number' ? <CountUp value={value} /> : value}</p>
      <p className="mt-0.5 text-[11px] leading-snug opacity-80">{sub}</p>
    </div>
  );
}

/** "Finished: 3 tasks, 6 subtasks · 1 open · 2 not started" */
function finishedText(s: NonNullable<Scorecard['marks']>['stats']): string {
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const finished = s.finished_tasks === undefined ? `${s.tasks} finished` : `Finished: ${n(s.finished_tasks, 'task')}, ${n(s.finished_subtasks ?? 0, 'subtask')}`;
  return [finished, s.in_progress ? `${s.in_progress} open` : '', s.not_started ? `${s.not_started} not started` : ''].filter(Boolean).join(' · ');
}

const STATUS_LABEL: Record<ScorecardTaskItem['status'], { text: string; color: string }> = {
  finished: { text: 'Finished', color: 'var(--t-blue)' },
  not_started: { text: 'Not started', color: 'var(--t-blue)' },
  in_progress: { text: 'Still open', color: 'var(--t-blue)' },
  recorded_earlier: { text: 'Done earlier', color: 'var(--t-blue)' },
  overdue: { text: 'Overdue', color: 'var(--t-coral)' },
  waiting_approval: { text: 'Waiting for approval', color: 'var(--t-blue)' },
  refused: { text: 'No marks given', color: 'var(--t-coral)' },
  cancelled: { text: 'Cancelled, work kept', color: 'var(--t-blue)' },
};

const monthName = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
};

function StatusChip({ status, date, created, start, end }: { status: ScorecardTaskItem['status']; date: string | null; created?: string | null; start?: string | null; end?: string | null }) {
  const st = STATUS_LABEL[status];
  return (
    <>
      <span className="inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ background: `color-mix(in srgb, ${st.color} 14%, var(--surface))`, color: st.color }}>{st.text}</span>
      {created && <p className="mt-0.5 text-[10px]" style={{ color: 'var(--ink-3)' }}>Created {fmtYmd(created)}</p>}
      {start && <p className="text-[10px]" style={{ color: 'var(--ink-3)' }}>Starts {fmtYmd(start)}</p>}
      {end && <p className="text-[10px]" style={{ color: 'var(--ink-3)' }}>Ends {fmtYmd(end)}</p>}
      {date && <p className="text-[10px]" style={{ color: 'var(--ink-3)' }}>{status === 'finished' ? 'Finished' : 'Last worked'} {fmtYmd(date)}</p>}
    </>
  );
}

/** One line of a group: the main task itself, one of its subtasks, or a task with no subtasks. */
function PartRow({ it, label, isOwner }: { it: ScorecardTaskItem; label: string; isOwner: boolean }) {
  const waiting = it.status === 'waiting_approval';
  return (
    <tr style={{ borderTop: '1px solid var(--line)', background: waiting ? 'var(--surface-2)' : undefined }}>
      <td className="px-3 py-2 align-top">
        <p className={`font-semibold break-words ${it.kind === 'subtask' ? 'pl-4 relative' : ''}`} style={{ color: 'var(--ink)' }}>{it.kind === 'subtask' && <span className="absolute left-0 top-0" style={{ color: 'var(--ink-3)' }}>↳</span>}{it.title}{label === 'Overdue deduction' && <span className="chip chip-coral !text-[10px] !py-0 ml-1.5">Overdue</span>}</p>
        {it.adjustments && it.adjustments.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-[11px]">
            {it.adjustments.map((a, k) => (
              <li key={k} className="flex gap-1.5">
                <span className="shrink-0 font-extrabold tabular-nums" style={{ color: a.marks >= 0 ? 'var(--t-green)' : 'var(--t-coral)' }}>{a.marks >= 0 ? '+' : '−'}{fmt(Math.abs(a.marks))}</span>
                <span style={{ color: 'var(--ink-2)' }}>{a.label}</span>
              </li>
            ))}
          </ul>
        )}
        {waiting && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="text-[11px]" style={{ color: 'var(--ink-2)' }}>
              {'Waiting for your manager.'}
            </span>
            {isOwner && it.task_id && it.remind_at && <RemindButton kind="marks" id={it.task_id} remindAt={it.remind_at} lastRemindedAt={it.last_reminded_at} compact />}
          </div>
        )}
      </td>
      <td className="px-3 py-2 align-top"><StatusChip status={it.status} date={it.date} created={it.created_date} start={it.start_date} end={it.end_date} /></td>
      {it.bonus_limit_reached ? (
        <td colSpan={4} className="px-3 py-2 align-top text-[12px]" style={{ color: 'var(--ink-2)' }}>
          Monthly limit for parts reached.</td>
      ) : (<>
      <td className="px-3 py-2 text-right tabular-nums align-top">{fmt(Math.round(it.days_worked * 8 + (it.overtime_hours ?? 0)))}</td>
      <td className="px-3 py-2 text-right tabular-nums align-top">{fmt(it.from_days)}</td>
      <td className="px-3 py-2 text-right tabular-nums align-top">{fmt(it.from_finishing)}</td>
      <td className="px-3 py-2 text-right font-extrabold tabular-nums align-top" style={{ color: 'var(--ink)' }}>{fmt(it.marks)}</td>
      </>)}
    </tr>
  );
}

/** Every extra (+) and every deduction (−) behind the marks of the period, for every task, so anybody can see exactly what added to or took from them. Two buttons open the full lists in a pop-up, so a long list never stretches the page. */
function ExtrasAndDeductions({ items }: { items: ScorecardTaskItem[] }) {
  const [open, setOpen] = useState<'plus' | 'minus' | null>(null);
  const rows = items.flatMap((it) => (it.adjustments ?? []).map((a) => ({ title: it.title, ...a })));
  if (rows.length === 0) return null;
  const plus = rows.filter((r) => r.marks >= 0).sort((x, y) => y.marks - x.marks);
  const minus = rows.filter((r) => r.marks < 0).sort((x, y) => x.marks - y.marks);
  const sum = (l: typeof rows) => l.reduce((a, r) => a + r.marks, 0);
  const sets = {
    plus: { list: plus, sign: '+' as const, tone: 'green', title: 'Extra marks', total: plus.length === 0 ? '0' : `+${fmt(sum(plus))}`, hint: 'Extra marks.', icon: <CheckCircle2 className="h-5 w-5" /> },
    minus: { list: minus, sign: '−' as const, tone: 'coral', title: 'Marks taken off', total: minus.length === 0 ? '0' : `−${fmt(Math.abs(sum(minus)))}`, hint: 'Marks taken off.', icon: <AlertTriangle className="h-5 w-5" /> },
  };
  const shown = open ? sets[open] : null;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['plus', 'minus'] as const).map((k) => {
          const st = sets[k];
          const empty = st.list.length === 0;
          return (
            <button key={k} type="button" disabled={empty} onClick={() => setOpen(k)} aria-haspopup="dialog" className={`tone-${st.tone} flex w-full items-center gap-3 rounded-2xl p-3.5 text-left transition-shadow ${empty ? 'opacity-70' : 'hover:shadow-md cursor-pointer'}`} style={{ background: 'var(--tone-soft)', border: '1px solid color-mix(in srgb, var(--tone) 28%, var(--surface))' }}>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ background: 'var(--surface)', color: 'var(--tone)' }}>{st.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-extrabold uppercase tracking-wide" style={{ color: 'var(--ink)' }}>{st.title}</span>
                <span className="block text-[11px]" style={{ color: 'var(--ink-2)' }}>{empty ? 'None in this period' : `${st.list.length} ${st.list.length === 1 ? 'entry' : 'entries'}, tap to see them all`}</span>
              </span>
              <span className="shrink-0 text-xl font-extrabold tabular-nums" style={{ color: 'var(--tone)' }}>{st.total}</span>
              {!empty && <ArrowRight className="h-4 w-4 shrink-0" style={{ color: 'var(--ink-3)' }} />}
            </button>
          );
        })}
      </div>
      {shown && (
        <Popup title={`${shown.title} (${shown.total})`} subtitle={shown.hint} icon={shown.icon} onClose={() => setOpen(null)}>
          <ul className="m-0 list-none divide-y p-0" style={{ borderColor: 'var(--line)' }}>
            {shown.list.map((r, k) => (
              <li key={k} className="flex items-start gap-3 py-2.5 text-[13px]" style={{ borderColor: 'var(--line)' }}>
                <span className="w-14 shrink-0 text-right font-extrabold tabular-nums" style={{ color: shown.sign === '+' ? 'var(--t-green)' : 'var(--t-coral)' }}>{shown.sign}{fmt(Math.abs(r.marks))}</span>
                <span className="min-w-0 flex-1">
                  <strong className="block break-words" style={{ color: 'var(--ink)' }}>{r.title}</strong>
                  <span className="block break-words text-xs" style={{ color: 'var(--ink-2)' }}>{r.label}</span>
                </span>
              </li>
            ))}
          </ul>
        </Popup>
      )}
    </>
  );
}

interface Group { key: string; title: string; main: ScorecardTaskItem | null; subs: ScorecardTaskItem[]; total: number }

/** Every task behind the task marks of the chosen period. A main task and its subtasks sit together so it is clear what each part earned. */
function TaskRows({ items, isOwner }: { items: ScorecardTaskItem[]; isOwner: boolean }) {
  if (items.length === 0) return null;
  const groups = new Map<string, Group>();
  const order: string[] = [];
  for (const it of items) {
    const key = it.kind === 'subtask' ? (it.parent_id ?? `p:${it.parent_title}`) : (it.task_id ?? `t:${it.title}`);
    let g = groups.get(key);
    if (!g) {
      g = { key, title: it.kind === 'subtask' ? (it.parent_title ?? 'Main task') : it.title, main: null, subs: [], total: 0 };
      groups.set(key, g);
      order.push(key);
    }
    if (it.kind === 'subtask') g.subs.push(it);
    else if (!g.main || it.status !== 'overdue') g.main = g.main ?? it;
    else g.subs.push(it);
    g.total += it.marks;
  }
  // the hours worked in working time plus the hours of approved overtime (a weekend or holiday claimed on a day-based task counts as a whole 8 hours)
  const hours = (x: ScorecardTaskItem) => fmt(Math.round(x.days_worked * 8 + (x.overtime_hours ?? 0)));
  const dates = (x: ScorecardTaskItem) => {
    const from = x.start_date ? fmtYmd(x.start_date) : x.created_date ? fmtYmd(x.created_date) : null;
    const to = x.end_date ? fmtYmd(x.end_date) : null;
    const planned = from && to ? `${from} → ${to}` : from ?? to ?? '';
    return x.finished_date ? `${planned}${planned ? ' · ' : ''}finished ${fmtYmd(x.finished_date)}` : planned;
  };
  const Line = ({ it, part }: { it: ScorecardTaskItem; part: boolean }) => {
    // work that ends in this period reads Finished, even when it was marked Completed after it
    const shown = it.counted_finished && it.status === 'in_progress' ? 'finished' : it.status;
    const st = STATUS_LABEL[shown];
    const tone = shown === 'finished' || shown === 'recorded_earlier' ? 'chip-green' : it.status === 'overdue' || it.status === 'refused' ? 'chip-coral' : it.status === 'waiting_approval' ? 'chip-amber' : 'chip-blue';
    return (
      <div className={`sc-line ${part ? 'is-part' : ''}`}>
        <div className="min-w-0">
          <p className="text-sm font-semibold break-words" style={{ color: 'var(--ink)' }}>{part && <span style={{ color: 'var(--ink-3)' }}>↳ </span>}{it.title}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px]" style={{ color: 'var(--ink-2)' }}>
            <span className={`chip ${tone} !text-[10.5px] !py-0`}>{st.text}</span>
            <span>{dates(it)}</span>
          </p>
          {it.status === 'waiting_approval' && isOwner && it.task_id && it.remind_at && <div className="mt-1"><RemindButton kind="marks" id={it.task_id} remindAt={it.remind_at} lastRemindedAt={it.last_reminded_at} compact /></div>}
        </div>
        <span className="sc-num" title={it.hours_total != null ? `${fmt(it.hours_total)} hours used on this task in all, from its first day of work up to today (the same number as on the task page and the timesheet)` : undefined}>
          <b><CountUp value={hours(it)} /></b><small>hours</small>
          {it.hours_total != null && it.hours_total > Number(hours(it).replace(/,/g, '')) + 0.5 && <small className="normal-case" style={{ opacity: 0.9 }}>{fmt(it.hours_total)} h in all</small>}
        </span>
        <span className="sc-num"><b><CountUp value={fmt(it.marks)} /></b><small>marks</small></span>
      </div>
    );
  };
  return (
    <div className="space-y-3">
      {order.map((k) => {
        const g = groups.get(k)!;
        return (
          <div key={k} className="sc-group">
            {g.subs.length > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-1">
                <p className="text-[11px] font-extrabold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>{g.title}</p>
                <span className="chip chip-violet !text-[11px]">{fmt(Math.round(g.total * 10) / 10)} marks</span>
              </div>
            )}
            {g.main && <Line it={g.main} part={false} />}
            {g.subs.map((x, i) => <Line key={`${x.task_id ?? x.title}-${i}`} it={x} part />)}
          </div>
        );
      })}
    </div>
  );
}

/** Why the "full score" number is what it is, in plain words with the actual numbers. */
function FullScoreWhy({ m, taskPoints }: { m: NonNullable<Scorecard['marks']>; taskPoints: number }) {
  if (m.target_marks === undefined) {
    const best = m.split?.top_task_marks ?? m.top_marks;
    return (
      <div className="rounded-2xl p-4 text-xs leading-relaxed" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--ink-2)' }}>
        <p className="mb-1 text-sm font-bold" style={{ color: 'var(--ink)' }}>Why is a full score {fmt(best)} marks?</p>
        <p>The best in your team sets the full score: {fmt(best)} marks.</p>
      </div>
    );
  }
  const days = m.target_days ?? 0;
  const pct = m.target_utilization_pct ?? 70;
  const raw = days * taskPoints;
  return (
    <div className="rounded-2xl p-4 text-xs leading-relaxed" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--ink-2)' }}>
      <p className="mb-1 text-sm font-bold" style={{ color: 'var(--ink)' }}>Why is a full score {fmt(m.target_marks)} marks?</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong>{days} working day{days === 1 ? '' : 's'}</strong> have passed in this period (weekends and holidays are not counted).</li>
        <li>A day of work on a task is worth <strong>{fmt(taskPoints)} marks</strong>, so a person busy on tasks all day could earn {days} × {fmt(taskPoints)} = <strong>{fmt(raw)} marks</strong>.</li>
        <li>A full score is <strong>{pct}%</strong> of that: <strong>{fmt(Math.round(raw * pct) / 100)} marks</strong></li>
        <li>Earn that many marks or more and the task part of your score is 100.</li>
      </ul>
    </div>
  );
}

/** How this person's score is worked out, in plain steps, using their own numbers. */
export function ScoreBreakdown({ data, summary = true }: { data: Scorecard; /** false where the summary card is already on the page */ summary?: boolean }) {
  const currentUserId = useSessionStore((st) => st.currentUser?.id);
  const m = data.marks;
  if (!m) return summary ? <MarksSummary data={data} /> : null;
  const r = m.rates;
  const s = m.stats;
  const qualityEffect = Math.round((m.tasks - m.tasks_before_quality) * 10) / 10;
  const denominator = Math.max(m.top_marks, r.score_floor_marks, 1);
  const effect = (key: 'on_time' | 'late' | 'over_budget' | 'reopened' | 'overdue') => {
    const a = m.adjustments?.find((x) => x.key === key);
    return a ? ` This changed your marks by ${a.marks >= 0 ? '+' : '−'}${fmt(Math.abs(a.marks))}.` : '';
  };
  const REASON: Record<string, string> = {
    on_time: 'finished on time',
    late: 'finished after the due date, so each earned a part of its finishing marks',
    over_budget: 'took much more time than planned, so each earned a part of its marks',
    reopened: 'had to be opened again after it was finished, so each earned a part of its marks',
    overdue: 'ran past their end date, so a small share of what they are worth was taken off',
  };

  return (
    <div className="space-y-4">
      {summary && <MarksSummary data={data} />}
      <section className="neu-card space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-base font-extrabold" style={{ color: 'var(--ink)' }}>Where your marks came from</h3>
          <span className="text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>{periodText(data.range_start, data.range_end)}{m.period?.provisional ? ' · still running' : ''}</span>
        </div>
        {summary && <div className="grid gap-3 sm:grid-cols-3">
          <Box icon={<PhoneCall className="h-4 w-4" />} tone="#0e48a5" label="Calls" value={`${fmt(m.calls)}`} sub={`${s.calls} call${s.calls === 1 ? '' : 's'}`} />
          <Box icon={<ListChecks className="h-4 w-4" />} tone="#10b981" label="Tasks" value={`${fmt(m.tasks)}`} sub={finishedText(s)} />
          <Box icon={<Trophy className="h-4 w-4" />} tone="#8b5cf6" label="Score" value={`${fmt(data.overall_score)} / 100`} sub={m.variable ? 'What 100 needs is noted above' : `Full score is ${fmt(denominator)} marks`} />
        </div>}
        <ExtrasAndDeductions items={m.task_items ?? []} />
        {(m.task_items ?? []).length > 0 && <p className="m-0 text-xs" style={{ color: 'var(--ink-3)' }}>Hours are for this period only. A working day is 8 hours, shared between the tasks worked on that day, and today counts only the hours since 9:30. "In all" is the task's total so far.</p>}
        <TaskRows items={m.task_items ?? []} isOwner={!!currentUserId && currentUserId === data.user_id} />
      </section>
    </div>
  );
}
