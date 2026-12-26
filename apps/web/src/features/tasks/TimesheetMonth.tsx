import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, Calendar, Check, Clock, Phone, Users, Zap } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { Avatar } from '../../components/ui/Avatar';
import { Tiles } from '../../components/ui/Tiles';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { shortHours } from '../../lib/utils/stage';
import { fmtDate } from '../../lib/utils/dates';
import { taskPath, taskState } from '../../lib/utils/taskPath';

const todayKey = () => new Date().toLocaleDateString('en-CA');
const hrs = (min: number) => shortHours(min);

/** The top of the Timesheet: pick a person, see their month on a calendar and what they worked on the chosen day. */
export function TimesheetMonth({ myId, people, from, to, detailTo }: { myId: string; people: { id: string; name: string }[]; from: string; to: string; detailTo: (id: string) => string }) {
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const others = people.filter((p) => p.id !== myId).sort((a, b) => a.name.localeCompare(b.name));
  const shown = picked?.id ?? myId;
  const name = picked && picked.id !== myId ? picked.name : undefined;

  const { data: sheet, error } = useQuery({ queryKey: ['timesheet-user', shown, from, to], queryFn: () => apiClient.timesheet.forUser(shown, from, to), staleTime: 30_000, placeholderData: (prev) => (prev?.user.id === shown ? prev : undefined) });
  // only the signed-in person's leave dates are known here
  const { data: leave } = useQuery({ queryKey: ['leave-mine'], queryFn: () => apiClient.leave.mine(), enabled: shown === myId });
  const onLeave = (d: string) => shown === myId && !!leave?.some((l) => d >= l.from_date.slice(0, 10) && d <= l.to_date.slice(0, 10));

  const days = sheet?.days ?? [];
  const total = (d: (typeof days)[number]) => d.logged_minutes + d.call_minutes;
  const date = days.find((d) => d.date === day) ?? [...days].reverse().find((d) => !d.is_future && total(d) > 0) ?? days[0];
  const bubbles = others.length > 0 ? [...others, { id: myId, name: 'Me' }] : [];
  const idle = sheet ? sheet.totals.days_without_work - days.filter((d) => d.is_working_day && !d.is_future && onLeave(d.date) && !total(d)).length : 0;
  const away = days.filter((d) => d.is_working_day && onLeave(d.date)).length;

  const blanks = days[0] ? (new Date(`${days[0].date}T00:00:00`).getDay() + 6) % 7 : 0;
  return (
    <div className="stack">
      {bubbles.length > 0 && (
        <div className="bubbles card">
          {bubbles.map((p) => (
            <button key={p.id} type="button" className="bubble-pick" aria-pressed={p.id === picked?.id} title={p.name} onClick={() => { setPicked((v) => (v?.id === p.id ? null : p)); setDay(null); }}>
              <Avatar name={p.name} userId={p.id} size={46} className="av l" />
              <span>{p.id === myId ? 'Me' : p.name.split(' ')[0]}</span>
            </button>
          ))}
        </div>
      )}
      <p className="small muted">{name ? <>Showing <b>{name}</b>. Click the same person again to close.</> : 'Showing your month.'}</p>

      {error ? (
        <section className="card"><p className="small">{(error as Error).message || 'This timesheet could not be opened.'}</p></section>
      ) : !sheet ? (
        <ContentLoader />
      ) : (
        <>
          <Tiles figures={[
            { label: 'Time logged', value: hrs(sheet.totals.logged_minutes), note: `on ${sheet.totals.tasks_worked} ${sheet.totals.tasks_worked === 1 ? 'task' : 'tasks'}`, color: 'brand', icon: Clock },
            { label: 'Calls', value: sheet.totals.calls, note: hrs(sheet.totals.call_minutes), color: 'violet', icon: Phone },
            { label: 'Days with work', value: sheet.totals.days_with_work, note: `of ${sheet.totals.working_days} working days`, color: 'green', icon: Check },
            { label: 'Days without work', value: idle, note: away ? `${away} ${away === 1 ? 'day' : 'days'} on leave this month` : 'nothing recorded', color: 'amber', icon: AlertTriangle },
          ]} />

          <div className="split">
            <section className="card">
              <header>
                <h2 className="row"><span className="hicon hi-calendar"><Calendar className="i" /></span>{name ? `${name.split(' ')[0]}'s month` : 'Your month'}</h2>
                <span className="small muted row">Less<i className="key" style={{ ['--k' as string]: 0.15 }} /><i className="key" style={{ ['--k' as string]: 0.5 }} /><i className="key" style={{ ['--k' as string]: 1 }} />More</span>
              </header>
              <div className="cal">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span className="dow" key={d}>{d}</span>)}
                {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
                {days.map((d) => {
                  const min = total(d);
                  const away = d.is_working_day && onLeave(d.date);
                  const label = d.is_holiday ? 'Holiday' : away ? (min ? `Leave · ${hrs(min)}` : 'On leave') : min ? hrs(min) : '';
                  const k = Math.min(1, min / 480);
                  return (
                    <button key={d.date} type="button" style={{ ['--k' as string]: k }} aria-pressed={!!picked && date?.date === d.date} title={`${fmtDate(d.date)}: ${label || 'nothing recorded'}`} onClick={() => { setDay(d.date); setPicked((v) => v ?? { id: myId, name: 'Me' }); }}
                      className={`cell ${d.is_working_day ? '' : 'off'} ${d.is_holiday ? 'holiday' : ''} ${away ? 'leave' : ''} ${d.date === todayKey() ? 'today' : ''} ${k >= 0.9 ? 'full' : ''}`}>
                      <b>{Number(d.date.slice(8))}</b><small>{label}</small>
                    </button>
                  );
                })}
              </div>
            </section>

            {picked || others.length === 0 ? (
              date && (
                <section className="card daypanel">
                  <header><h2 className="row"><span className="hicon hi-team"><Users className="i" /></span>{new Date(`${date.date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</h2></header>
                  <div className="dayof">
                    <div className="row between">
                      <span className="row"><Avatar name={name ?? 'Me'} userId={shown} size={36} className="av l" /><b>{name ?? 'Me'}</b></span>
                      <span className="row"><span className="fig">{hrs(total(date))}</span><Link className="btn small" to={detailTo(shown)}>Detailed timesheet</Link></span>
                    </div>
                    {onLeave(date.date) && <p className="chip leave">On leave</p>}
                    <div style={{ margin: '10px 0 12px' }}><div className="meter" role="img" aria-label="Hours out of 8"><i style={{ width: `${Math.min(100, total(date) / 4.8)}%` }} /></div></div>
                    {date.tasks.map((t) => (
                      <div className="note" key={t.task_id}>
                        <span className="sbadge s-in_progress"><Zap className="i" /></span>
                        <div style={{ flex: 1 }}><Link className="name" to={taskPath({ id: t.task_id, title: t.title, parent_title: t.parent_title })} state={taskState({ id: t.task_id })}>{t.title}</Link>{t.parent_title && <span className="subof"> (subtask of {t.parent_title})</span>}</div>
                        <b className="num">{hrs(t.minutes)}</b>
                      </div>
                    ))}
                    {date.calls.map((c) => (
                      <div className="note" key={c.id}>
                        <span className="sbadge s-in_review"><Phone className="i" /></span>
                        <div style={{ flex: 1 }}><span className="name">{c.customer_name}</span></div>
                        <b className="num">{hrs(c.duration_minutes)}</b>
                      </div>
                    ))}
                    {date.tasks.length + date.calls.length === 0 && <p className="muted small">{onLeave(date.date) ? 'On leave this day.' : date.is_future ? 'This day has not come yet.' : 'No work recorded.'}</p>}
                  </div>
                </section>
              )
            ) : (
              <section className="card daypanel prompt">
                <svg viewBox="0 0 120 80" aria-hidden="true"><circle cx="34" cy="34" r="13" /><circle cx="72" cy="28" r="16" /><path d="M12 72c3-16 13-22 22-22s17 5 21 16M50 68c3-14 12-20 22-20s21 7 25 22" /></svg>
                <h2>Who do you want to see?</h2>
                <p className="muted">Pick a person at the top. What they worked on, day by day, shows here.</p>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}
