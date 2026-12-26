import { Flow, useFlow } from '../../components/ui/useFlow';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Check, Heart, ListChecks, PhoneCall, Play, Trophy } from 'lucide-react';
import type { Scorecard, ScorecardTaskItem } from '@taskapp/shared-types';
import { PageHeader } from '../../components/ui/PageHeader';
import { MonthStepper } from './MonthStepper';
import { NeuSelect } from '../../components/NeuSelect';
import { Avatar } from '../../components/ui/Avatar';
import { Tiles } from '../../components/ui/Tiles';
import { CountUp } from '../../components/ui/CountUp';
import { Popup } from '../../components/ui/Popup';
import { RemindButton } from '../../components/ui/RemindButton';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { useDepartments, useLeaderboard, useMyScorecard, useUserScorecard } from '../../features/tasks/hooks';
import { useSessionStore } from '../../lib/auth/session-store';
import { usePermission } from '../../lib/permissions/usePermission';
import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { useUserPaths } from '../../features/tasks/useRefs';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { istRangeIso, localYmd, fmtYmd } from '../../lib/utils/dates';
import { resolvePreset } from '../../components/DateRangePicker';
import { RecognitionCard } from './RecognitionCard';
import { AppreciateDialog, BADGE_GUIDE } from './BadgesAndThanks';

const one = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number | null | undefined) => (typeof n !== 'number' || !Number.isFinite(n) ? '0' : String(one(n)));
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

const STATUS: Record<string, string> = { finished: 'Finished', not_started: 'Not started', in_progress: 'Still open', recorded_earlier: 'Done earlier', overdue: 'Overdue', waiting_approval: 'Waiting for approval', refused: 'No marks given', cancelled: 'Cancelled, work kept' };

type Col = 'title' | 'status' | 'days_worked' | 'from_days' | 'from_finishing' | 'marks';
const COLS: [Col, string][] = [['title', 'Task'], ['status', 'Status'], ['days_worked', 'Hours'], ['from_days', 'For the days'], ['from_finishing', 'For finishing'], ['marks', 'Marks']];

/** Where the marks came from: a main task and its subtasks sit together, and every column can be sorted. */
function MarkTable({ items, own }: { items: ScorecardTaskItem[]; own: boolean }) {
  const [sort, setSort] = useState<{ col: Col; dir: 1 | -1 } | null>(null);
  const cycle = (col: Col) => setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));
  const by = <T,>(rows: T[], value: (r: T) => string | number) => (!sort ? rows : [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir;
  }));

  const groups = new Map<string, { title: string; rows: ScorecardTaskItem[] }>();
  for (const it of items) {
    const key = it.kind === 'subtask' ? it.parent_id ?? `p:${it.parent_title}` : it.task_id ?? `t:${it.title}`;
    const g = groups.get(key) ?? { title: it.kind === 'subtask' ? it.parent_title ?? 'Main task' : it.title, rows: [] };
    g.rows.push(it);
    groups.set(key, g);
  }
  const list = by([...groups.values()].map((g) => ({ ...g, rows: by(g.rows, (r) => (sort ? r[sort.col] ?? 0 : 0)) })), (g) => {
    if (!sort || sort.col === 'title') return g.title;
    if (sort.col === 'status') return g.rows[0].status;
    return g.rows.reduce((t, r) => t + (Number(r[sort.col]) || 0), 0);
  });
  const flow = useFlow(list, 8, JSON.stringify(sort));

  const line = (it: ScorecardTaskItem, part: boolean, key: string) => {
    // work that ends in this period reads Finished, even when it was marked Completed after it
    const st = it.counted_finished && it.status === 'in_progress' ? 'finished' : it.status;
    const tone = st === 'finished' || st === 'recorded_earlier' ? 'green' : st === 'overdue' || st === 'refused' ? 'warn' : '';
    return (
      <div key={key} className={`tr ${part ? 'part' : ''}`}>
        <div data-label="Task">
          <span className="name">{it.title}</span>
          {!!it.adjustments?.length && (
            <ul className="adj">{it.adjustments.map((a, i) => <li key={i}><b className={a.marks >= 0 ? 'up' : 'down'}>{a.marks >= 0 ? '+' : '−'}{fmt(Math.abs(a.marks))}</b> {a.label}</li>)}</ul>
          )}
          {it.bonus_limit_reached && <div className="small muted">Monthly limit for parts reached.</div>}
        </div>
        <div data-label="Status">
          <span className={`chip ${tone}`}>{STATUS[st] ?? st}</span>
          {st === 'waiting_approval' && own && it.task_id && it.remind_at && <RemindButton kind="marks" id={it.task_id} remindAt={it.remind_at} lastRemindedAt={it.last_reminded_at} compact />}
        </div>
        <span data-label="Hours" className="n" title={it.hours_total != null ? `${fmt(it.hours_total)} hours used on this task in all` : undefined}>{Math.round(it.days_worked * 8 + (it.overtime_hours ?? 0))}h</span>
        <span data-label="For the days" className="n">{fmt(it.from_days)}</span>
        <span data-label="For finishing" className="n">{fmt(it.from_finishing)}</span>
        <span data-label="Marks" className="n"><b><CountUp value={fmt(it.marks)} /></b></span>
      </div>
    );
  };

  return (
    <>
    <div className="marks" ref={flow.box}>
      <div className="tr th">
        {COLS.map(([col, label]) => (
          <span key={col}><button type="button" data-th="marks" aria-pressed={sort?.col === col} title={`Sort by ${label}`} onClick={() => cycle(col)}>{label}<i>{sort?.col !== col ? '↕' : sort.dir === 1 ? '↑' : '↓'}</i></button></span>
        ))}
      </div>
      {flow.shown.map((g, i) => (g.rows.length === 1 && g.rows[0].kind !== 'subtask' ? line(g.rows[0], false, `g${i}`) : (
        <div key={`g${i}`}>
          <div className="grouphead"><b>{g.title}</b><span className="num">{fmt(g.rows.reduce((t, r) => t + r.marks, 0))} marks</span></div>
          {g.rows.map((r, k) => line(r, true, `r${k}`))}
        </div>
      )))}
    </div>
    {flow.bar}
    </>
  );
}

/** How far the person is from a score of 100. */
function toFull(m: NonNullable<Scorecard['marks']>) {
  const v = m.variable;
  if (!v) return null;
  const needed = one(v.full_marks / Math.max(1, v.lift));
  const have = v.mode === 'bonus' ? m.tasks : v.mode === 'balanced' ? one(m.tasks + (v.call_rate ?? 0) * m.calls) : m.total;
  const left = v.your_marks >= v.full_marks - 0.05 ? 0 : Math.ceil(Math.max(0, needed - have) * 10 - 1e-6) / 10;
  return { needed, have, left, unit: v.mode === 'bonus' ? 'task marks' : 'marks' };
}

/** The wide Scorecard: one person's score beside their department, then where every mark came from. */
export function ScoreDesk({ userId, userName }: { userId?: string; userName?: string }) {
  const paths = useUserPaths();
  const navigate = useNavigate();
  const me = useSessionStore((s) => s.currentUser);
  const viewOnly = useViewOnly();
  const canViewOthers = usePermission('report.view');
  const { data: departments } = useDepartments();
  const [departmentId, setDepartmentId] = usePersistedState('scorecard.department', me?.primary_department_id ?? '');
  const [saved, setRange] = usePersistedState<{ preset: any; start: string; end: string }>('scorecard.range', { preset: 'this_month', start: localYmd(new Date()), end: localYmd(new Date()) });

  // the wide page reads by whole month, chosen with the arrows
  const from = saved.preset ? localYmd(resolvePreset(saved.preset).start) : saved.start;
  const month = /^\d{4}-\d{2}/.test(from) ? from.slice(0, 7) : localYmd(new Date()).slice(0, 7);
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
  const range = { preset: null, start: `${month}-01`, end: `${month}-${last}` };
  const { start, end } = istRangeIso(range.start, range.end);
  const dept = departmentId || departments?.[0]?.id;

  const mine = useMyScorecard(start, end);
  const theirs = useUserScorecard(userId, start, end);
  const { data, isLoading } = userId ? theirs : mine;
  const { data: board } = useLeaderboard(dept || undefined, start, end);

  const [thanking, setThanking] = useState(false);
  const [guide, setGuide] = useState(false);
  const [extraOpen, setExtraOpen] = useState<'up' | 'down' | null>(null);

  const person = userId ?? me?.id ?? '';
  const own = person === me?.id;
  const name = userId ? userName ?? 'Scorecard' : me?.full_name ?? '';
  const first = (n: string) => n.split(' ')[0];
  const m = data?.marks;
  const scored = !!m && !(viewOnly && own);
  const score = m ? one(data!.overall_score) : 0;
  const need = m ? toFull(m) : null;
  const who = own ? 'You' : 'They';

  const ranked = (board ?? []).filter((e) => (e.assessed_count ?? 0) > 0);
  const placeOf = (e: (typeof ranked)[number]) => new Set(ranked.filter((x) => (x.overall_score ?? 0) > (e.overall_score ?? 0)).map((x) => x.overall_score)).size + 1;
  const steps = [2, 1, 3].map((place) => ({ place, people: ranked.filter((e) => placeOf(e) === place) })).filter((s) => s.people.length);
  const at = ranked.findIndex((e) => e.user_id === person);
  const gap = (a: number | null | undefined, b: number | null | undefined) => fmt((a ?? 0) - (b ?? 0));
  const standing = at < 0 || ranked.length < 2 ? '' : at === 0
    ? `1st of ${ranked.length}, ${gap(ranked[0].overall_score, ranked[1].overall_score)} ahead of ${first(ranked[1].full_name)}`
    : `${at + 1} of ${ranked.length}, ${gap(ranked[at - 1].overall_score, ranked[at].overall_score)} behind ${first(ranked[at - 1].full_name)}`;
  const tier = data?.reward?.tier ?? ranked[at]?.reward_tier;

  const parts = m ? ([['Daily work', m.progress_marks ?? 0, '#2fa35a'], ['Finishing', m.completion_marks ?? 0, '#c5860a'], ['Calls', m.calls, '#7c4dcc'], ['Extra marks', one(m.tasks - (m.progress_marks ?? 0) - (m.completion_marks ?? 0)), '#1d5bd8']] as const).filter((p) => p[1] > 0) : [];
  const all = parts.reduce((t, p) => t + p[1], 0) || 1;
  const adj = (m?.task_items ?? []).flatMap((t) => (t.adjustments ?? []).map((a) => ({ ...a, title: t.title })));
  const extra = (up: boolean) => adj.filter((a) => (a.marks >= 0) === up);
  const open = (id: string, full: string) => { if (id === me?.id) navigate('/scorecard'); else navigate(paths.scorecardOf(id), { state: { name: full } }); };

  return (
    <div className="stack">
      <PageHeader
        icon={<Trophy className="w-5 h-5" />}
        title={own ? (viewOnly || (!isLoading && !data) ? 'Scorecards' : 'My scorecard') : `${first(name)}'s scorecard`}
        subtitle="Your score out of 100 and your department"
        actions={<>
          {!own && <button type="button" className="btn" onClick={() => navigate('/scorecard')}><ArrowLeft className="i" />Back to my scorecard</button>}
          <MonthStepper value={range} onChange={setRange} />
          <NeuSelect compact value={dept ?? ''} onChange={setDepartmentId} options={(departments ?? []).map((d) => ({ value: d.id, label: d.name }))} style={{ minWidth: '10rem' }} />
        </>}
      />

      <div className="split scoretop">
        <div className="stack">
          {isLoading ? <ContentLoader /> : scored ? (
            <section className="card scorehero">
              <div className="ring" style={{ ['--p' as string]: score }} role="img" aria-label={`Score ${score} out of 100`}><div><b><CountUp value={String(score)} /></b><span className="muted small">out of 100</span></div></div>
              <div style={{ flex: 1, minWidth: 230 }}>
                <div className="row">
                  <Avatar name={name} userId={person} size={36} className="av l" />
                  <div>
                    <h2>{name}</h2>
                    <div className="row">
                      {standing && <span className="chip"><Trophy className="i" />{standing}</span>}
                      {tier && <span className={`pill medal m-${tier.key}`}>{tier.label}</span>}
                      {m.period?.provisional && <span className="chip">Month still running</span>}
                    </div>
                  </div>
                </div>
                <p style={{ margin: '14px 0 4px', fontSize: 22, fontWeight: 800 }}><CountUp value={fmt(m.total)} /> <span className="muted" style={{ fontSize: 14 }}>marks earned</span></p>
                {need ? (
                  <>
                    <p className="small muted">100 on 100 needs <b>{fmt(need.needed)} {need.unit}</b>. {who} have <b>{fmt(need.have)}</b>. {need.left > 0 ? `${who} need ${fmt(need.left)} more.` : 'That is full marks.'}{m.stats.waiting > 0 ? ` About ${fmt(m.waiting_marks)} still to earn from ${m.stats.waiting} late ${m.stats.waiting === 1 ? 'task' : 'tasks'}.` : ''}</p>
                    <div style={{ marginTop: 10 }}><div className="meter" role="img" aria-label="Towards full marks"><i style={{ width: `${Math.min(100, (need.have / Math.max(1, need.needed)) * 100)}%` }} /></div></div>
                  </>
                ) : <p className="small muted">{fmt(m.top_marks)} marks is a score of 100.</p>}
                {parts.length > 0 && (
                  <>
                    <div className="mix" role="img" aria-label={parts.map((p) => `${p[0]} ${p[1]}`).join(', ')}>{parts.map(([label, v, c]) => <i key={label} style={{ flex: v / all, background: c }} />)}</div>
                    <div className="row small legend">{parts.map(([label, v, c]) => <span className="row" key={label}><i style={{ background: c }} />{label} <b>{fmt(v)}</b></span>)}</div>
                  </>
                )}
              </div>
            </section>
          ) : (
            <section className="card"><h2>No scorecard for this month</h2><p className="small muted">Only employees are scored. Pick a name from the leaderboard.</p></section>
          )}

          {scored && <RecognitionCard desk userId={person} data={data!} viewingOther={!own} range={{ start, end }} />}
          {scored && (
            <Tiles figures={[
              { label: 'From tasks', value: fmt(m.tasks), note: 'days worked and finishing', color: 'brand', icon: ListChecks },
              { label: 'From calls', value: fmt(m.calls), note: `${m.stats.calls} ${m.stats.calls === 1 ? 'call' : 'calls'}, paid for length`, color: 'violet', icon: PhoneCall },
              { label: 'Daily work', value: fmt(m.progress_marks ?? 0), note: 'while in progress', color: 'green', icon: Play },
              { label: 'Finishing', value: fmt(m.completion_marks ?? 0), note: 'on completion', color: 'amber', icon: Check },
            ]} />
          )}
          {scored && !!m.flags?.length && (
            <section className="card">
              <header><h2 className="row"><span className="hicon hi-alert"><AlertTriangle className="i" /></span>Worth knowing</h2></header>
              {m.flags.map((f) => <p key={f.key} className="chip warn" style={{ whiteSpace: 'normal' }}><AlertTriangle className="i" />{f.text}</p>)}
            </section>
          )}
        </div>

        <section className="card reveal leader">
          <header>
            <h2 className="row"><span className="hicon hi-trophy"><Trophy className="i" /></span>Leaderboard</h2>
            <button type="button" className="btn small" onClick={() => setGuide(true)}>What do the badges mean?</button>
          </header>
          {!board ? <ContentLoader compact /> : board.length === 0 ? <p className="small muted">Nobody in this department is scored in this month. Pick another department above.</p> : (
            <>
              <div className="podium">
                {steps.map((s) => (
                  <div key={s.place} className={`p p${s.place}`}>
                    {s.place === 1 && <span className="crown"><Trophy className="i" /></span>}
                    <span className="row" style={{ gap: 0 }}>{s.people.slice(0, 3).map((e) => <Avatar key={e.user_id} name={e.full_name} userId={e.user_id} size={36} className="av l" />)}</span>
                    <b>{s.people.map((e) => first(e.full_name)).join(' & ')}</b>
                    <div className="block"><strong>{s.place}</strong><span className="num">{fmt(s.people[0].overall_score)}</span></div>
                  </div>
                ))}
              </div>
              <Flow items={board} size={6} className="list board-list" resetKey={month}>
                {(b) => {
                  const none = (b.assessed_count ?? 0) === 0;
                  return (
                    <div key={b.user_id} className={`item ${b.user_id === me?.id ? 'me-row' : ''}`} style={{ ['--cols' as string]: '22px auto minmax(0,1fr) auto' }}>
                      <b className="muted num">{none ? '–' : placeOf(b)}</b>
                      <Avatar name={b.full_name} userId={b.user_id} size={24} className="av" />
                      <div>
                        {b.user_id === me?.id || canViewOthers
                          ? <button type="button" className="name" onClick={() => open(b.user_id, b.full_name)}>{first(b.full_name)}</button>
                          : <span className="name">{first(b.full_name)}</span>}
                        <div className="row">
                          {b.reward_tier && <span className={`pill medal m-${b.reward_tier.key}`}>{b.reward_tier.label}</span>}
                          {b.deactivated && <span className="chip">Deactivated</span>}
                          {b.badges?.map((x) => <span key={x.key} className="chip green" title={x.detail}>{x.label}</span>)}
                          {(b.appreciation ?? 0) > 0 && <span className="chip"><Heart className="i" />{b.appreciation}</span>}
                          {none && <span className="small muted">Nothing recorded yet</span>}
                        </div>
                      </div>
                      <b className="num">{none ? '–' : <CountUp value={fmt(b.overall_score)} />}</b>
                    </div>
                  );
                }}
              </Flow>
            </>
          )}
          {!viewOnly && !!board?.length && <button type="button" className="btn small" style={{ marginTop: 10 }} onClick={() => setThanking(true)}><Heart className="i" />Appreciate a colleague</button>}
        </section>
      </div>

      {scored && (
        <section className="card reveal">
          <header><h2 className="row"><span className="hicon hi-tasks"><ListChecks className="i" /></span>Where the marks came from in {monthLabel(month)}</h2><span className="small muted">{fmtYmd(range.start)} to {fmtYmd(range.end)}</span></header>
          <div className="extras">
            {([['up', 'Extra marks', true], ['down', 'Marks taken off', false]] as const).map(([k, label, up]) => {
              const rows = extra(up);
              const sum = one(rows.reduce((t, a) => t + a.marks, 0));
              return (
                <button key={k} type="button" className={`xtra ${k}`} disabled={!rows.length} onClick={() => setExtraOpen(k)}>
                  <span className="orb">{up ? <Check className="i" /> : <AlertTriangle className="i" />}</span>
                  <span><b>{label}</b><small>{rows.length ? `${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}, click to see them all` : 'None in this month'}</small></span>
                  <strong className="num">{up && rows.length ? '+' : ''}{sum}</strong>
                </button>
              );
            })}
          </div>
          {m.task_items?.length ? <MarkTable items={m.task_items} own={own} /> : <p className="small muted">No task marks this month.</p>}
          {!!m.task_items?.length && <p className="small muted" style={{ marginTop: 10 }}>Hours are for this month only. A working day is 8 hours, shared between the tasks worked on that day, and today counts only the hours since 9:30.</p>}
        </section>
      )}

      {extraOpen && (
        <Popup title={extraOpen === 'up' ? 'Extra marks' : 'Marks taken off'} onClose={() => setExtraOpen(null)}>
          {extra(extraOpen === 'up').map((a, i) => (
            <div className="note" key={i}><b className="num">{a.marks >= 0 ? '+' : '−'}{fmt(Math.abs(a.marks))}</b><div><b>{a.title}</b><div className="small muted">{a.label}</div></div></div>
          ))}
        </Popup>
      )}
      {guide && (
        <Popup title="What the badges mean" subtitle="Badges never change marks." onClose={() => setGuide(false)}>
          {BADGE_GUIDE.map((b) => <p key={b.name} className="small"><b>{b.name}</b><br /><span className="muted">{b.meaning}</span></p>)}
        </Popup>
      )}
      {thanking && (
        <AppreciateDialog people={(board ?? []).filter((e) => e.user_id !== me?.id && !e.deactivated).map((e) => ({ id: e.user_id, name: e.full_name }))} onClose={() => setThanking(false)} />
      )}
    </div>
  );
}
