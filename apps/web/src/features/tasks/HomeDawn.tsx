import { Flow } from '../../components/ui/useFlow';
import { useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Calendar, Check, ChevronLeft, ChevronRight, CircleDashed, Eye, Pause, Phone, Play, Plus, Users, X, XCircle, Zap } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { endOf } from '../../lib/utils/overdue';
import { isDoing } from '../../lib/utils/isDoing';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { shortDay, shortHours, stageLabel, stageOf, type Stage } from '../../lib/utils/stage';
import { useRoleScope } from '../../lib/permissions/useRoleScope';
import { calm } from '../../lib/motion/pulse';
import { Avatar } from '../../components/ui/Avatar';
import { CountUp } from '../../components/ui/CountUp';
import { Deck } from '../../components/ui/Deck';
import { ClockButton, Steps } from './Steps';
import { Named, WorkCard } from './WorkCard';
import { useTasks } from './hooks';

const dayKey = (d: Date) => d.toLocaleDateString('en-CA');

/** What I am working on now (subtasks included), my team's work, and my recorded month. */
export function useHomeData(myId: string, departmentId?: string | null) {
  const now = new Date();
  const from = dayKey(new Date(now.getFullYear(), now.getMonth(), 1));
  const to = dayKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  const { data: running } = useTasks({ stage: 'in_progress', include_subtasks: 'true', limit: '100' });
  const sheet = useQuery({ queryKey: ['timesheet', 'month', myId, from], queryFn: () => apiClient.timesheet.forUser(myId, from, to), enabled: !!myId }).data;
  const items: any[] = (running as any)?.items ?? [];
  // a main task is left out where its own subtask is listed
  const dropParents = (list: any[]) => { const parents = new Set(list.map((t) => t.parent_task_id ?? t.parent_task?.id).filter(Boolean)); return list.filter((t) => !parents.has(t.id)); };
  const doing = dropParents(items.filter((t) => isDoing(t, myId) && !t.status?.requires_hold_reason && !t.status?.is_review_status));
  const others = items.filter((t) => t.assignee?.id && t.assignee.id !== myId);
  // my team is my own department, whatever role is being viewed
  const people = useQuery({ queryKey: ['users', 'department', departmentId], queryFn: () => apiClient.users.list({ department_id: departmentId! }), enabled: !!departmentId && others.length > 0, retry: false }).data as any[] | undefined;
  const mates = new Set((people ?? []).map((p) => p.id));
  const byPerson = new Map<string, { id: string; name: string; list: any[] }>();
  for (const t of others) {
    if (!mates.has(t.assignee.id)) continue;
    const row: { id: string; name: string; list: any[] } = byPerson.get(t.assignee.id) ?? { id: t.assignee.id, name: t.assignee.full_name, list: [] };
    row.list.push(t);
    byPerson.set(row.id, row);
  }
  const team = [...byPerson.values()].map((p) => ({ ...p, list: dropParents(p.list) }));
  return { doing, team, sheet };
}

const DAY = 86_400_000;
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd) + n * DAY).toISOString().slice(0, 10);
const longDay = (ymd: string, o: Intl.DateTimeFormatOptions) => new Date(ymd).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const nameOf = (full: string) => full.split(' ')[0];

function Card({ title, icon: Icon, name, extra, span, children }: { title: ReactNode; icon: typeof Check; name: string; extra?: ReactNode; span: string; children: ReactNode }) {
  return (
    <section className={`card reveal ${span}`}>
      <header><h2 className="row"><span className={`hicon hi-${name}`}><Icon className="i" /></span>{title}</h2>{extra}</header>
      {children}
    </section>
  );
}

/** The working day as the sun's path: the sun moves 9:30 to 6:30, the inner arc is the hours recorded today. */
function SunPath({ worked, working }: { worked: number; working: boolean }) {
  const now = new Date();
  const through = Math.max(0, Math.min(1, (now.getHours() * 60 + now.getMinutes() - 570) / 540));
  const t = working ? through : 0;
  const x = 200 - 180 * Math.cos(Math.PI * t), y = 190 - 180 * Math.sin(Math.PI * t);
  const arc = (r: number) => `M${200 - r} 190 A${r} ${r} 0 0 1 ${200 + r} 190`;
  const note = !working ? 'Today is not a working day.' : through >= 1 ? 'The working day is over.' : through <= 0 ? 'The working day starts at 9:30.' : `${Math.round(through * 100)}% of the day has passed.`;
  return (
    <div className="sunpath" role="img" aria-label={`${shortHours(worked)} of 8 hours recorded today. ${note}`}>
      <svg viewBox="0 0 400 232" aria-hidden="true">
        <path className="sky" d={arc(180)} />
        {t > 0 && <path className="gone" d={arc(180)} pathLength={100} strokeDasharray={`${t * 100} 100`} />}
        <path className="base" d={arc(140)} />
        {worked > 0 && <path className="done" d={arc(140)} pathLength={100} strokeDasharray={`${Math.min(100, worked / 4.8)} 100`} />}
        <path className="ground" d="M4 190H396" />
        <circle className="glow" cx={x} cy={y} r={20} /><circle className="sun" cx={x} cy={y} r={11} />
        <text x={20} y={227}>9:30</text><text x={380} y={227}>6:30</text>
      </svg>
      <b><CountUp value={Math.round(worked / 6) / 10} /></b><p className="small muted">of 8 hours</p><p className="small when">{note}</p>
    </div>
  );
}

const DESK: [string, number, string, number][] = [['d1', 12, '#7aa7ff', 86], ['d2', 74, '#5cc79a', 70], ['d3', 136, '#b79cf0', 92]];
const DeskArt = () => (
  <svg className="deskart" viewBox="0 0 200 210" aria-hidden="true">
    {DESK.map(([cls, y, c, w]) => (
      <g key={cls} className={cls}>
        <rect x="20" y={y} width="150" height="46" rx="12" fill="#fff" />
        <circle cx="42" cy={y + 23} r="9" fill={c} /><path d={`M38 ${y + 23}l3 3 5-6`} fill="none" stroke="#fff" strokeWidth="2" />
        <rect x="60" y={y + 13} width={w} height="7" rx="3.5" fill="#c7d5f2" /><rect x="60" y={y + 27} width={w * 0.6} height="6" rx="3" fill="#e2e9f8" />
      </g>
    ))}
  </svg>
);

/** The tasks being worked on, one card at a time, turned like a deck. */
function NowDeck({ list, running, myId, manager, todayOn }: { list: any[]; running: boolean; myId: string; manager: boolean; todayOn: Map<string, number> }) {
  const [at, setAt] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const i = Math.min(at, list.length - 1);
  const t = list[i];
  const turn = (by: number) => {
    const el = card.current, page = document.documentElement;
    if (!el || calm() || !document.startViewTransition) { setAt(i + by); return; }
    page.dataset.turn = by > 0 ? 'next' : 'back';
    el.style.viewTransitionName = 'deck';
    el.classList.add('flying');
    void document.startViewTransition(() => flushSync(() => setAt(i + by))).finished.finally(() => { el.classList.remove('flying'); el.style.viewTransitionName = ''; delete page.dataset.turn; });
  };
  const today = dayKey(new Date());
  const due = endOf(t);
  const mine = isDoing(t, myId);
  return (
    <div className="focus now" ref={card}>
      <span className="small muted row">{running ? <><i className="livedot" />You are working on {list.length} {list.length === 1 ? 'task' : 'tasks'}</> : 'Next up'}</span>
      <div className={list.length > 1 ? 'doing paged' : 'doing'}>
        <div className="doingrow" key={t.id}>
          <div className="what">
            <h2><Named t={t} /></h2>
            <p className="muted small">{todayOn.get(t.id) ? `${shortHours(todayOn.get(t.id)!)} today · ` : ''}{due ? `${due.slice(0, 10) < today ? 'ended' : 'ends'} ${shortDay(due)}` : 'no end date'}</p>
          </div>
          <div className="row acts"><ClockButton t={t} /><Steps t={t} mine={mine} manager={manager} /></div>
        </div>
      </div>
      {list.length > 1 && (
        <div className="flow">
          <button type="button" className="flowgo" disabled={i === 0} onClick={() => turn(-1)} aria-label="Previous">‹</button>
          <span className="small muted" aria-live="polite">{i + 1} of {list.length}</span>
          <button type="button" className="flowgo" disabled={i === list.length - 1} onClick={() => turn(1)} aria-label="Next">›</button>
        </div>
      )}
    </div>
  );
}

/** A week of bars; pressing a day lists what was done (or is planned) on it. */
function WeekCard({ myId, open, span }: { myId: string; open: any[]; span: string }) {
  const [week, setWeek] = useState(0);
  const [day, setDay] = useState<string | undefined>();
  const now = dayKey(new Date());
  const from = addDays(now, -((new Date(now).getUTCDay() + 6) % 7) + 7 * week);
  const days: any[] = useQuery({ queryKey: ['timesheet', 'week', myId, from], queryFn: () => apiClient.timesheet.forUser(myId, from, addDays(from, 6)), enabled: !!myId, placeholderData: (old) => old }).data?.days ?? [];
  const picked = days.find((x) => x.date === (day ?? now)) ?? days[0];
  const covers = (t: any) => t.start_date && t.start_date.slice(0, 10) <= picked.date && (endOf(t) ?? '').slice(0, 10) >= picked.date;
  const go = (by: number) => { setDay(undefined); setWeek(by ? week + by : 0); };
  const agenda: ReactNode[] = !picked ? [] : picked.date <= now
    ? [...(picked.tasks ?? []).map((t: any) => <div className="agenda" key={t.task_id}><i className={`dot s-${t.status_category}`} /><Named t={t} /><span className="chip">{shortHours(t.minutes)}</span></div>),
      ...(picked.calls ?? []).map((c: any, i: number) => <div className="agenda" key={`c${i}`}><i className="dot s-in_review" /><span className="name">{c.customer_name}</span><span className="chip">{c.duration_minutes} min call</span></div>)]
    : (picked.is_working_day ? open.filter(covers) : []).map((t) => <div className="agenda" key={t.id}><i className={`dot s-${stageOf(t.status)}`} /><Named t={t} /><span className="chip">{stageLabel[stageOf(t.status)]}</span></div>);
  return (
    <Card title={week ? `Week of ${shortDay(from)}` : 'This week'} icon={Calendar} name="calendar" span={span} extra={<Link className="btn small" to="/tasks/timesheet/employees">Timesheet</Link>}>
      <div className="row" style={{ marginBottom: 8 }}>
        <button type="button" className="btn small" onClick={() => go(-1)}><ChevronLeft className="i" />Previous week</button>
        {week !== 0 && <button type="button" className="btn small" onClick={() => go(0)}>This week</button>}
        <button type="button" className="btn small" onClick={() => go(1)}>Next week<ChevronRight className="i" /></button>
      </div>
      <div className="week">
        {days.map((x) => {
          const mins = x.logged_minutes + x.call_minutes;
          return (
            <button type="button" key={x.date} className={`day ${x.is_working_day ? '' : 'off'} ${x.is_holiday ? 'holiday' : ''} ${x.date === now ? 'today' : ''}`} aria-pressed={x.date === picked?.date} onClick={() => setDay(x.date)}>
              <span>{x.weekday ?? longDay(x.date, { weekday: 'short' })}</span><b>{Number(x.date.slice(8))}</b><span className="col"><i style={{ height: `${Math.min(100, mins / 4.8)}%` }} /></span>
              <small>{x.is_holiday ? 'Holiday' : !x.is_working_day ? 'Off' : mins ? shortHours(mins) : '·'}</small>
            </button>
          );
        })}
      </div>
      {picked && (
        <div className="agendabox">
          <p className="small muted">{picked.date === now ? 'Today' : longDay(picked.date, { weekday: 'long', day: 'numeric', month: 'long' })}{picked.date > now ? ' · planned' : ''}</p>
          {agenda.length ? <Flow items={agenda} size={5} className="agendalist" resetKey={picked.date}>{(x) => x}</Flow> : <p className="muted small" style={{ padding: '8px 0' }}>{picked.is_working_day ? 'Nothing here.' : 'A day off.'}</p>}
        </div>
      )}
    </Card>
  );
}

function MonthCard({ sheet, span }: { sheet: any; span: string }) {
  const from: string = sheet.range.from.slice(0, 10);
  const today = dayKey(new Date());
  return (
    <Card title={longDay(from, { month: 'long', year: 'numeric' })} icon={Calendar} name="calendar" span={span}>
      <div className="minical">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i}>{d}</span>)}
        {Array.from({ length: (new Date(from).getUTCDay() + 6) % 7 }, (_, i) => <span key={`b${i}`} />)}
        {sheet.days.map((x: any) => {
          const min = x.logged_minutes + x.call_minutes;
          const k = Math.min(1, min / 480);
          return <i key={x.date} className={`${x.is_working_day ? '' : 'off'} ${x.is_holiday ? 'holiday' : ''} ${x.date === today ? 'today' : ''} ${k >= 0.5 ? 'deep' : ''}`} style={{ ['--k' as string]: `${Math.round(k * 100)}%` }} title={`${shortDay(x.date)}: ${x.is_holiday ? 'Holiday' : min ? shortHours(min) : 'nothing recorded'}`}>{Number(x.date.slice(8))}</i>;
        })}
      </div>
      <div className="minifacts">
        <div><b>{shortHours(sheet.totals.logged_minutes + sheet.totals.call_minutes)}</b><span>recorded</span></div>
        <div><b>{sheet.totals.days_with_work}</b><span>days with work</span></div>
        <div><b>{sheet.totals.calls}</b><span>calls</span></div>
      </div>
    </Card>
  );
}

const TILES = [['Overdue', 'coral', AlertTriangle], ['Due this week', 'violet', Calendar], ['Open tasks', 'brand', Zap], ['Finished this month', 'green', Check]] as const;

/** Home on a computer: the day at the top, the figures, the week and month, then the work. */
export function HomeDesk({ data, myId, firstName, canCreate, doing, team, sheet, children }: { data: any; myId: string; firstName: string; canCreate: boolean; doing: any[]; team: { id: string; name: string; list: any[] }[]; sheet?: any; children?: ReactNode }) {
  const { isManagerOrAdmin } = useRoleScope();
  const now = new Date();
  const hour = now.getHours();
  const mineList: any[] = (useTasks({ assignee_id: myId, limit: '200' }).data as any)?.items ?? [];
  const full = new Map(mineList.map((t) => [t.id, t]));
  const open: any[] = (data.open_tasks ?? []).map((t: any) => ({ ...t, work_mode: t.work_mode ?? full.get(t.id)?.work_mode, collaborators: t.collaborators ?? full.get(t.id)?.collaborators }));
  const finished: any[] = data.recently_completed ?? [];
  const toReview: number = data.to_review?.length ?? 0;
  const todayRow = sheet?.days?.find((x: any) => x.date === dayKey(now));
  const todayOn = new Map<string, number>((todayRow?.tasks ?? []).map((t: any) => [t.task_id, t.minutes]));
  const list = doing.length ? doing : open.slice(0, 1);
  const figures = [
    [data.overdue_count ?? 0, data.overdue_count ? 'finish these first' : 'all on time', `/tasks?assignee_id=${myId}&overdue=true`],
    [data.due_this_week_count ?? 0, 'ending by Sunday', `/tasks?assignee_id=${myId}&due_this_week=true`],
    [open.length, 'assigned to you', `/tasks?assignee_id=${myId}`],
    [data.progress?.percent ?? 0, `${data.progress?.done_pieces ?? 0} done, ${data.progress?.open_pieces ?? open.length} open`, `/tasks?assignee_id=${myId}`],
  ] as const;

  return (
    <div className="bento">
      <section className="dawn">
        <DeskArt />
        <div>
          <p className="dateticket"><b>{now.toLocaleDateString('en-GB', { weekday: 'short' })} {now.getDate()}</b><span>{now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</span></p>
          <h1>Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, {firstName}</h1>
          {list.length
            ? <NowDeck list={list} running={doing.length > 0} myId={myId} manager={isManagerOrAdmin} todayOn={todayOn} />
            : <div className="focus"><h2>Nothing open right now</h2><p className="muted">Create a task to start earning days.</p></div>}
          <div className="row" style={{ marginTop: 14 }}>
            {canCreate && <Link className="btn primary" to="/tasks?new=1"><Plus className="i" />New task</Link>}
            {canCreate && <Link className="btn" to="/tasks?view=calls&newcall=1"><Phone className="i" />Log a call</Link>}
            {toReview > 0 && <Link className="btn" to="/requests"><Eye className="i" />Tasks to review ({toReview})</Link>}
          </div>
        </div>
        <SunPath worked={(todayRow?.logged_minutes ?? 0) + (todayRow?.call_minutes ?? 0)} working={!!todayRow?.is_working_day} />
      </section>

      {children && <div className="span12">{children}</div>}

      <div className="span12 tiles bright">
        {TILES.map(([label, color, Icon], i) => (
          <Link key={label} className="tile" style={{ ['--c' as string]: `var(--${color})` }} to={figures[i][2]}>
            <span className="orb"><Icon className="i" /></span>
            <span><b><CountUp value={figures[i][0]} />{i === 3 && '%'}</b><span className="t">{label}</span><span className="n">{figures[i][1]}</span></span>
          </Link>
        ))}
      </div>

      <WeekCard myId={myId} open={open} span={sheet ? 'span7' : 'span12'} />
      {sheet && <MonthCard sheet={sheet} span="span5" />}

      <Card title="Open work" icon={Zap} name="bolt" span="span12" extra={<Link className="btn small" to="/tasks" state={{ myTasks: true }}>All tasks</Link>}>
        {open.length ? <Flow items={open} size={4} className="cards">{(t) => <WorkCard key={t.id} t={t} />}</Flow> : <div className="empty greet"><b>All clear</b>Nothing is waiting for you.</div>}
      </Card>

      {team.length > 0 && (
        <Card title="My team" icon={Users} name="team" span="span12" extra={<span className="fan" tabIndex={0}>{team.slice(0, 7).map((p) => <Avatar key={p.id} name={p.name} userId={p.id} size={28} className="av" />)}</span>}>
          <Flow items={team} size={4} className="cards">
            {(p) => (
              <article key={p.id} className="wcard person">
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <span className="halo"><Avatar name={p.name} userId={p.id} size={38} /></span>
                  <div style={{ minWidth: 0 }}><b>{nameOf(p.name)}</b><div className="small muted">{p.list.length} {p.list.length === 1 ? 'task' : 'tasks'} in progress</div></div>
                </div>
                {p.list.slice(0, 3).map((t) => <div key={t.id} className="agenda"><i className="dot s-in_progress" /><span><Named t={t} /></span></div>)}
                {p.list.length > 3 && <span className="small muted">and {p.list.length - 3} more</span>}
              </article>
            )}
          </Flow>
        </Card>
      )}

      <Card title="Recently finished" icon={Check} name="check" span="span12">
        {finished.length ? (
          <Deck className="strip">
            {finished.slice(0, 6).map((t) => (
              <article key={`${t.kind}-${t.id}`} className="wcard done-card">
                <span className="sbadge s-done">{t.kind === 'call' ? <Phone className="i" /> : <Check className="i" />}</span>
                {t.kind === 'call'
                  ? <Link className="name" to={`/tasks?view=calls&call=${t.id}`}>{t.title}</Link>
                  : <Link className="name" to={taskPath(t)} state={taskState(t)}>{t.title}</Link>}
                <span className="small muted">{t.kind === 'call' ? (t.duration_minutes ? `Call, ${t.duration_minutes} min` : 'Call') : t.parent_title ? `subtask of ${t.parent_title}` : 'Task'}{t.finished_at ? ` · ${shortDay(t.finished_at)}` : ''}</span>
              </article>
            ))}
          </Deck>
        ) : <p className="muted small">Nothing yet.</p>}
      </Card>
    </div>
  );
}
