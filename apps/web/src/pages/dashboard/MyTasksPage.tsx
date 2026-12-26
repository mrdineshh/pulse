import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { WORK_DAY_MINUTES } from '@taskapp/shared-types';
import { Link } from "react-router-dom";
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { CollaboratorInvitesBanner } from "../../components/ui/CollaboratorInvitesBanner";
import { CheckCircle2, Clock, Play, LogOut, AlertTriangle, Calendar, Zap } from "lucide-react";
import { usePersonalDashboard, useClockIn, useClockOut } from "../../features/tasks/hooks";
import { WorkSessionTimer } from "../../features/tasks/WorkSessionTimer";
import { useSessionStore } from "../../lib/auth/session-store";
import { ContentLoader } from '../../components/ui/ContentLoader';
import { WeekPlanner } from '../../features/tasks/WeekPlanner';
import { PhoneTaskRow } from '../../components/ui/PhoneTaskRow';
import { Fab } from '../../components/ui/Fab';
import { useIsMobile } from '../../lib/useIsMobile';
import { usePermission } from '../../lib/permissions/usePermission';
import { HomeDesk, useHomeData } from '../../features/tasks/HomeDawn';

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
  const { doing, team, sheet } = useHomeData(myId ?? '', currentUser?.primary_department_id);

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
  const today = new Date();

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
    <HomeDesk data={d} myId={myId ?? ''} firstName={firstName} canCreate={canCreate} doing={doing} team={team} sheet={sheet}>
      <CollaboratorInvitesBanner />
      {pausedNote}
    </HomeDesk>
  );
}
