import { prefetchTask } from '../../features/tasks/hooks';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { endOf } from '../../lib/utils/overdue';
import { WORK_DAY_MINUTES } from '@taskapp/shared-types';
import { Link } from "react-router-dom";
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { CollaboratorInvitesBanner } from "../../components/ui/CollaboratorInvitesBanner";
import { CheckCircle2, Clock, Play, LogOut, AlertTriangle, TrendingUp, Calendar, Zap, ChevronRight, PlayCircle, PauseCircle, Circle, ListTree } from "lucide-react";
import { usePersonalDashboard, useClockIn, useClockOut } from "../../features/tasks/hooks";
import { EmptyState } from "../../components/EmptyState";
import { WorkSessionTimer } from "../../features/tasks/WorkSessionTimer";
import { useSessionStore } from "../../lib/auth/session-store";
import { fmtDate } from "../../lib/utils/dates";
import { ContentLoader } from '../../components/ui/ContentLoader';
import { WeekPlanner } from '../../features/tasks/WeekPlanner';
import { CountUp } from '../../components/ui/CountUp';
import { HoldNote } from "../../components/ui/HoldNote";
import { FirstName } from '../../components/ui/FirstName';
import { PhoneTaskRow } from '../../components/ui/PhoneTaskRow';
import { Fab } from '../../components/ui/Fab';
import { useIsMobile } from '../../lib/useIsMobile';
import { usePermission } from '../../lib/permissions/usePermission';

function TaskTimerActionButton({ taskId, isRunning }: { taskId: string; isRunning: boolean }) {
  const clockIn  = useClockIn(taskId);
  const clockOut = useClockOut(taskId);
  const pending  = clockIn.isPending || clockOut.isPending;

  return isRunning ? (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); clockOut.mutate(); }}
      disabled={pending}
      className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs disabled:opacity-50"
    >
      <LogOut className="w-3 h-3" />
      {clockOut.isPending ? "…" : "Clock Out"}
    </button>
  ) : (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); clockIn.mutate(); }}
      disabled={pending}
      className="btn-primary !min-h-0 !py-1.5 !px-3 !text-xs disabled:opacity-50"
    >
      <Play className="w-3 h-3 fill-current" />
      {clockIn.isPending ? "…" : "Clock In"}
    </button>
  );
}

/** My Tasks — personal dashboard with neumorphic stat cards and task list. */
export function MyTasksPage() {
  // Home is a person's own work: a Viewer has none, and starts on All Tasks
  return useViewOnly() ? <Navigate to="/tasks" replace /> : <MyTasksBody />;
}

function MyTasksBody() {
  const { data, isLoading, isError } = usePersonalDashboard();
  const currentUser = useSessionStore((s) => s.currentUser);
  const myId = currentUser?.id;
  const [allDone, setAllDone] = useState(false);
  const isMobile = useIsMobile();
  const canCreate = usePermission('task.create');
  const navigate = useNavigate();

  if (isLoading) return <ContentLoader />;

  if (isError) return (
    <div
      className="rounded-2xl px-6 py-8 text-center"
      style={{ background: "color-mix(in srgb, rgb(239,68,68) 14%, var(--surface))", border: "1px solid rgba(239,68,68,0.15)" }}
    >
      <AlertTriangle className="w-8 h-8 text-red-400 mx-auto mb-3" />
      <p className="font-semibold text-red-600">Failed to load tasks</p>
      <p className="mt-1 text-sm" style={{ color: "var(--text-muted)" }}>Check your connection and try refreshing.</p>
    </div>
  );

  const d = (data ?? {}) as any;
  const openTasks         = Array.isArray(d.open_tasks)         ? d.open_tasks         : [];
  const recentlyCompleted = Array.isArray(d.recently_completed) ? d.recently_completed : [];
  const toReview = Array.isArray(d.to_review) ? d.to_review : [];


  const stats = [
    { label: "Overdue",      value: d.overdue_count       ?? 0, icon: AlertTriangle, color: "var(--t-coral)", bg: "color-mix(in srgb, rgb(239,68,68) 17%, var(--surface))",   href: `/tasks?assignee_id=${myId}&overdue=true` },
    { label: "Due This Week",value: d.due_this_week_count ?? 0, icon: Calendar,      color: "var(--t-violet)", bg: "color-mix(in srgb, rgb(139,92,246) 17%, var(--surface))",  href: `/tasks?assignee_id=${myId}&due_this_week=true` },
    { label: "Open Tasks",   value: openTasks.length,           icon: Zap,           color: "var(--t-blue)", bg: "color-mix(in srgb, rgb(37,99,235) 17%, var(--surface))",   href: `/tasks?assignee_id=${myId}` },
  ];

  // Expose user ID for push registration from banner
  if (currentUser?.id) (window as any).__pulseUserId = currentUser.id;

  const firstName = currentUser?.full_name?.split(" ")[0] ?? "there";
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  // counted by the server in pieces of work (subtasks included) against what was finished this month
  const doneCount = d.progress?.done_pieces ?? recentlyCompleted.length;
  const progressPct = d.progress?.percent ?? (openTasks.length + doneCount > 0 ? Math.round((doneCount / (openTasks.length + doneCount)) * 100) : 0);
  // what the percentage is out of: what is still open plus what was finished this month
  const pieceCount = doneCount + (d.progress?.open_pieces ?? openTasks.length);
  const inProgressCount = (openTasks as any[]).filter((t) => t.status?.category === "in_progress" && !t.status?.requires_hold_reason).length;
  const today = new Date();
  const tileTone = ["tile-coral", "tile-violet", "tile-blue"];

  const pausedNote = (() => {
        const paused = (openTasks as any[]).filter((t) =>
          t.status?.category === "in_progress" && !t.status?.requires_hold_reason && !t.status?.is_review_status &&
          (t.estimate_unit ?? t.estimateUnit) === 'hours' && !(t.timerStartedAt ?? t.timer_started_at));
        const now = new Date();
        const minutes = now.getHours() * 60 + now.getMinutes();
        const weekend = now.getDay() === 0 || now.getDay() === 6;
        if (paused.length === 0 || weekend || minutes < 9 * 60 + 30 || minutes >= 18 * 60 + 30) return null;
        return (
          <div className="neu-card !py-3 flex flex-wrap items-center gap-3">
            <span className="tile tile-amber"><Clock className="w-5 h-5" /></span>
            <p className="text-sm flex-1 min-w-[12rem]" style={{ color: "var(--ink)" }}>
              <strong>Your work clock is not running.</strong> It stopped by itself (at 6:30 PM or when its planned time was reached). Clock in again to carry on with {paused.length === 1 ? <>“{paused[0].title}”</> : `your ${paused.length} tasks in progress`}.
            </p>
            {paused.length === 1 && <TaskTimerActionButton taskId={paused[0].id} isRunning={false} />}
          </div>
        );
      })();

  if (isMobile) {
    const finished = allDone ? recentlyCompleted : recentlyCompleted.slice(0, 3);
    return (
      <div className="m-home animate-fade-in">
        <div className="m-hello">
          <p>{today.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1>{hello}, {firstName}</h1>
        </div>
        <div className="m-figures">
          {stats.map((st) => (
            <Link key={st.label} to={st.href} style={{ color: st.value > 0 ? st.color : undefined }}>
              <b>{st.value}</b><span>{st.label}</span>
            </Link>
          ))}
        </div>
        <div className="m-progress" role="img" aria-label={`${progressPct}% of this month's work is finished`}>
          <div><i style={{ width: `${progressPct}%` }} /></div>
          <span>{doneCount} of {pieceCount} finished this month · {progressPct}%</span>
        </div>

        <CollaboratorInvitesBanner />
        {pausedNote}

        <h2 className="m-head">Open tasks <Link to="/tasks" state={{ myTasks: true }}>See all</Link></h2>
        <div className="m-list">
          {openTasks.map((t: any) => {
            const hasTimer = Boolean(t.timerStartedAt ?? t.timer_started_at);
            const loggedMins = t.totalLoggedMinutes ?? t.total_logged_minutes ?? 0;
            const isDayBased = !((t.estimate_unit ?? t.estimateUnit) === 'hours' && Number(t.estimate_value ?? t.estimateValue ?? 0) > 0);
            const working = t.status?.category === "in_progress" && !t.status?.requires_hold_reason && !t.status?.is_review_status;
            return (
              <PhoneTaskRow key={t.id} t={t} extra={isDayBased ? (
                <WorkSessionTimer timerStartedAt={null} totalLoggedMinutes={0} size="chip" estimateUnit="days" paused={!!t.status?.requires_hold_reason} estimateMinutes={t.estimate_value ? t.estimate_value * WORK_DAY_MINUTES : null} dueDate={t.effective_due_date ?? t.due_date ?? t.dueDate ?? null} startDate={t.start_date ?? t.startDate ?? null} halfDay={!!t.day_portion} overdueWaived={!!(t.overdue_waived ?? t.overdueWaived)} overdue={typeof t.is_overdue === 'boolean' ? t.is_overdue : null} />
              ) : (
                <>
                  {(hasTimer || loggedMins > 0) && <WorkSessionTimer timerStartedAt={t.timerStartedAt ?? t.timer_started_at ?? null} totalLoggedMinutes={loggedMins} size="chip" />}
                  {working && <TaskTimerActionButton taskId={t.id} isRunning={hasTimer} />}
                </>
              )} />
            );
          })}
          {openTasks.length === 0 && <p className="m-empty">All caught up. No open tasks.</p>}
        </div>

        {toReview.length > 0 && (
          <>
            <h2 className="m-head">Waiting for your review</h2>
            <div className="m-list">
              {toReview.map((t: any) => <PhoneTaskRow key={t.id} t={t} showOwner />)}
            </div>
          </>
        )}

        <h2 className="m-head">Your week</h2>
        <div className="m-week"><WeekPlanner tasks={openTasks} finished={recentlyCompleted} past={d.calendar_done ?? []} /></div>

        <h2 className="m-head">Recently finished</h2>
        <div className="m-list">
          {finished.map((t: any) => (
            <Link key={`${t.kind}-${t.id}`} to={t.kind === 'call' ? `/tasks?view=calls&call=${t.id}` : taskPath(t)} className="m-item tone-green">
              <span className="m-item-lead m-item-status"><CheckCircle2 className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="m-item-title">{t.title}</span>
                <span className="m-item-meta"><span>{t.kind === 'call' ? 'Call' : t.kind === 'subtask' ? `Subtask of ${t.parent_title ?? 'a task'}` : 'Task'}</span></span>
              </span>
            </Link>
          ))}
          {recentlyCompleted.length === 0 && <p className="m-empty">Nothing yet.</p>}
        </div>
        {recentlyCompleted.length > 3 && <button type="button" className="m-textbtn" onClick={() => setAllDone((v) => !v)}>{allDone ? 'Show fewer' : `Show all ${recentlyCompleted.length}`}</button>}

        {canCreate && <Fab actions={[{ label: 'New task', icon: Zap, onClick: () => navigate('/tasks?new=1') }]} />}
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Greeting */}
      <div className="page-head !mb-0">
        <div>
          <p className="text-sm font-semibold" style={{ color: "var(--ink-3)" }}>{today.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1>{hello}, <span style={{ color: "var(--brand)" }}>{firstName}</span></h1>
        </div>
      </div>

      <CollaboratorInvitesBanner />

      {pausedNote}

      {/* Progress hero + this week */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] items-stretch">
        {/* The card keeps the size it always had (the week planner beside it decides the height); its contents scale to that size */}
        <section className="hero-card min-h-[15rem] sm:min-h-[19rem] lg:min-h-0 [container-type:size] overflow-hidden">
          <div className="relative z-10 flex h-full flex-col justify-between gap-[3cqh]">
            <div className="flex items-start justify-between gap-3">
              <p className="font-extrabold opacity-95" style={{ fontSize: "clamp(1.05rem, 7.5cqh, 1.9rem)" }}>Your progress</p>
              <Link to="/tasks" state={{ myTasks: true }} className="inline-flex items-center gap-1.5 rounded-xl font-bold shrink-0" style={{ background: "rgba(255,255,255,0.2)", color: "#fff", fontSize: "clamp(0.85rem, 5cqh, 1.2rem)", padding: "1.6cqh 2.6cqh" }}>
                All my tasks <ChevronRight className="w-4 h-4" />
              </Link>
            </div>
            <div className="flex items-end gap-[2.5cqh]">
              <p className="font-extrabold leading-none tabular-nums" style={{ fontSize: "clamp(2.6rem, 21cqh, 6rem)" }}><CountUp value={openTasks.length} /></p>
              <p className="font-bold opacity-95 pb-[1cqh]" style={{ fontSize: "clamp(1.05rem, 8cqh, 2rem)" }}>open {openTasks.length === 1 ? "task" : "tasks"}</p>
            </div>
            <div className="grid grid-cols-2 gap-[2cqh]">
              <div className="rounded-2xl" style={{ background: "rgba(255,255,255,0.16)", padding: "2cqh 1.1rem" }}>
                <p className="font-extrabold leading-none tabular-nums" style={{ fontSize: "clamp(1.5rem, 11cqh, 3rem)" }}><CountUp value={inProgressCount} /></p>
                <p className="font-semibold opacity-90" style={{ marginTop: "1cqh", fontSize: "clamp(0.8rem, 5cqh, 1.15rem)" }}>in progress</p>
              </div>
              <div className="rounded-2xl" style={{ background: "rgba(255,255,255,0.16)", padding: "2cqh 1.1rem" }}>
                <p className="font-extrabold leading-none tabular-nums" style={{ fontSize: "clamp(1.5rem, 11cqh, 3rem)" }}><CountUp value={doneCount} /></p>
                <p className="font-semibold opacity-90" style={{ marginTop: "1cqh", fontSize: "clamp(0.8rem, 5cqh, 1.15rem)" }}>finished this month</p>
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between font-extrabold" style={{ fontSize: "clamp(0.9rem, 5.5cqh, 1.3rem)", marginBottom: "1.2cqh" }}><span>{doneCount} of {pieceCount} finished</span><span className="tabular-nums">{progressPct}%</span></div>
              <div className="rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.25)", height: "max(0.6rem, 3cqh)" }}>
                <div className="h-full rounded-full" style={{ width: `${progressPct}%`, background: "#ffffff" }} />
              </div>
            </div>
          </div>
        </section>

        <WeekPlanner tasks={openTasks} finished={recentlyCompleted} past={d.calendar_done ?? []} />
      </div>

      {/* Numbers: three across everywhere (on a phone, small tiles with the icon above the number instead of three full-width bars) */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
        {stats.map((s, i) => {
          const Icon = s.icon;
          return (
            <Link key={s.label} to={s.href} className={`group flex min-w-0 flex-col items-start gap-2 rounded-[18px] p-3 sm:flex-row sm:items-center sm:gap-3.5 sm:p-4 hover:-translate-y-0.5 transition-transform ${tileTone[i].replace("tile-", "tone-")}`} style={{ background: "var(--tone-soft)", border: "1px solid color-mix(in srgb, var(--tone) 28%, var(--surface))" }}>
              <span className="flex h-9 w-9 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full" style={{ background: "var(--surface)", color: "var(--tone)", border: "1px solid color-mix(in srgb, var(--tone) 30%, var(--surface))" }}><Icon className="w-4 h-4 sm:w-5 sm:h-5" /></span>
              <div className="min-w-0">
                <p className="text-2xl font-extrabold leading-none" style={{ color: "var(--ink)" }}><CountUp value={s.value} /></p>
                <p className="mt-1 text-xs font-semibold" style={{ color: "var(--ink-3)" }}>{s.label}</p>
              </div>
              <ChevronRight className="ml-auto hidden sm:block w-4 h-4 opacity-0 group-hover:opacity-100 transition-opacity" style={{ color: "var(--ink-3)" }} />
            </Link>
          );
        })}
      </div>

      <div className={`grid gap-4 items-start ${toReview.length > 0 ? 'xl:grid-cols-[minmax(0,1fr)_22rem]' : ''}`}>
        {/* Open work */}
        <section className="neu-card min-w-0">
          <div className="card-head">
            <h2>Open tasks <span className="chip chip-blue ml-1.5 align-middle">{openTasks.length}</span></h2>
            <Link to="/tasks" state={{ myTasks: true }} className="text-xs font-bold hover:underline" style={{ color: "var(--brand)" }}>See all</Link>
          </div>
          {openTasks.map((t: any) => {
            const hasTimer   = Boolean(t.timerStartedAt ?? t.timer_started_at);
            const loggedMins = t.totalLoggedMinutes ?? t.total_logged_minutes ?? 0;
            const dueDate    = endOf(t);
            const onHoldNow  = t.status?.category === "in_progress" && !!t.status?.requires_hold_reason;
            const isInProgress = t.status?.category === "in_progress" && !onHoldNow && !t.status?.is_review_status;
            const holdWhy    = [t.on_hold_reason?.label, t.on_hold_waiting_on].filter(Boolean).join(" · ");
            const isDayBased   = !((t.estimate_unit ?? t.estimateUnit) === 'hours' && Number(t.estimate_value ?? t.estimateValue ?? 0) > 0);
            const StatusIcon = onHoldNow ? PauseCircle : isInProgress || (t.running_subtask_count ?? 0) > 0 ? PlayCircle : Circle;
            const tone = onHoldNow ? "tile-amber" : isInProgress ? "tile-blue" : t.status?.is_review_status ? "tile-violet" : "tile-teal";
            return (
              <div key={t.id} className="list-row flex-wrap">
                <span className={`tile tile-solid ${tone}`}><StatusIcon className="w-5 h-5" /></span>
                <div className="min-w-0 flex-1 basis-56">
                  <Link to={taskPath(t)} state={taskState(t)} onMouseEnter={() => prefetchTask(t.id)} className="font-bold hover:underline break-words leading-snug block w-fit max-w-full" style={{ color: "var(--ink)" }}>{t.title}</Link>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs" style={{ color: "var(--ink-3)" }}>
                    {t.status && <span className={`chip ${tone.replace('tile-', 'chip-')}`}>{t.status.label}</span>}
                    {(t.subtask_count ?? 0) > 0 && (
                      <Link to={taskPath(t) + '#subtasks'} state={taskState(t)} className="chip chip-violet hover:underline"><ListTree className="w-3 h-3" /> {t.subtask_done_count}/{t.subtask_count} subtasks</Link>
                    )}
                    {dueDate && <span className="inline-flex items-center gap-1 font-semibold"><Calendar className="w-3 h-3" /> {(t.start_date ?? t.startDate) && String(t.start_date ?? t.startDate).slice(0, 10) !== String(dueDate).slice(0, 10) ? `${fmtDate(t.start_date ?? t.startDate)} to ` : ''}{fmtDate(dueDate)}</span>}
                  </div>
                  {onHoldNow && holdWhy && <HoldNote text={holdWhy} />}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isInProgress && !isDayBased && <TaskTimerActionButton taskId={t.id} isRunning={hasTimer} />}
                  {isDayBased ? (
                    <WorkSessionTimer timerStartedAt={null} totalLoggedMinutes={0} size="chip" estimateUnit="days" paused={!!t.status?.requires_hold_reason} estimateMinutes={t.estimate_value ? t.estimate_value * WORK_DAY_MINUTES : null} dueDate={t.effective_due_date ?? t.due_date ?? t.dueDate ?? null} startDate={t.start_date ?? t.startDate ?? null} halfDay={!!t.day_portion} overdueWaived={!!(t.overdue_waived ?? t.overdueWaived)} overdue={typeof t.is_overdue === 'boolean' ? t.is_overdue : null} />
                  ) : (hasTimer || loggedMins > 0) ? (
                    <WorkSessionTimer timerStartedAt={t.timerStartedAt ?? t.timer_started_at ?? null} totalLoggedMinutes={loggedMins} size="chip" />
                  ) : null}
                  <ChevronRight className="w-4 h-4" style={{ color: "var(--ink-3)" }} />
                </div>
              </div>
            );
          })}
          {openTasks.length === 0 && data !== undefined && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl px-3.5 py-3" style={{ background: "var(--surface-2)" }}>
              <span className="tile tile-green !w-9 !h-9 !rounded-xl"><CheckCircle2 className="w-[1.1rem] h-[1.1rem]" /></span>
              <span className="flex-1 min-w-[10rem]">
                <span className="block text-sm font-bold" style={{ color: "var(--ink)" }}>All caught up!</span>
                <span className="block text-xs" style={{ color: "var(--ink-3)" }}>No open tasks right now.</span>
              </span>
              <Link to="/tasks" className="btn-neu !min-h-[2rem] !text-xs">Browse all tasks</Link>
            </div>
          )}
        </section>

        {toReview.length > 0 && <aside className="space-y-4 min-w-0">
          {toReview.length > 0 && (
            <section className="neu-card">
              <div className="card-head"><h2>Waiting for your review</h2><span className="chip chip-violet">{toReview.length}</span></div>
              <ul className="space-y-1">
                {toReview.map((t: any) => (
                  <li key={t.id} className="list-row !px-1.5">
                    <span className="tile tile-violet !w-8 !h-8"><Clock className="w-4 h-4" /></span>
                    <div className="min-w-0 flex-1">
                      <Link to={taskPath(t)} state={taskState(t)} className="text-sm font-bold break-words leading-snug block w-fit max-w-full hover:underline" style={{ color: "var(--ink)" }}>{t.title}</Link>
                      <span className="text-[11px]" style={{ color: "var(--ink-3)" }}>Finished by <FirstName name={t.assignee?.full_name} fallback="the assignee" /></span>
                    </div>
                    <Link to={taskPath(t)} state={taskState(t)} className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs shrink-0">Review</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

        </aside>}
      </div>

          <section className="neu-card">
            {/* the count of what is listed here (it showed the month's finished count, which leaves out calls and last month's work) */}
            <div className="card-head"><h2>Recently finished</h2><span className="chip chip-green">{recentlyCompleted.length}</span></div>
            <ul className="grid gap-x-6 gap-y-0.5 sm:grid-cols-2 xl:grid-cols-3">
              {recentlyCompleted.map((t: any) => {
                const kind: 'task' | 'subtask' | 'call' = t.kind === 'call' ? 'call' : t.kind === 'subtask' ? 'subtask' : 'task';
                                return (
                  <li key={`${kind}-${t.id}`}>
                    <div className="list-row !px-1.5 text-sm">
                      <span className="tile tile-green !w-8 !h-8"><CheckCircle2 className="w-4 h-4" /></span>
                      <span className="min-w-0 flex-1">
                        <Link to={kind === 'call' ? `/tasks?view=calls&call=${t.id}` : taskPath(t)} className="block w-fit max-w-full font-semibold break-words leading-snug hover:underline" style={{ color: "var(--ink)" }}>{kind === 'subtask' && t.parent_title ? t.parent_title : t.title}</Link>
                        {kind === 'subtask' && t.parent_title && <span className="block text-[11px] break-words" style={{ color: "var(--ink-3)" }}>↳ {t.title}</span>}
                      </span>
                      <span className={`chip ${kind === 'call' ? 'chip-teal' : 'chip-blue'}`}>{kind === 'call' ? 'Call' : kind === 'subtask' ? 'Subtask' : 'Task'}</span>
                    </div>
                  </li>
                );
              })}
              {recentlyCompleted.length === 0 && <li className="text-sm px-1.5 sm:col-span-2 xl:col-span-3" style={{ color: "var(--ink-3)" }}>Nothing yet.</li>}
            </ul>
          </section>
    </div>
  );
}
