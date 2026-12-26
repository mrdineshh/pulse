import { fmtMinutes } from '../../lib/utils/duration';
import { useEffect, useRef, useState } from 'react';
import { Timer, Play, Pause, AlertTriangle, Clock, PlusCircle, Send, CalendarDays, CheckCircle2, AlertCircle } from 'lucide-react';
import { serverNow } from '@taskapp/api-client';
import { countPlannedDays, countWorkingDays, MAX_PLANNED_HOURS_PER_DAY, timeLeftMinutes, WORK_DAY_MINUTES } from '@taskapp/shared-types';
import { fmtYmd, todayLocalISO } from '../../lib/utils/dates';

function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * What a finished task shows instead of a timer or "overdue": the working days it took, plus the hours
 * logged when there are any — the same for every task, however its effort was estimated.
 */
const hoursText = (days: number) => `${Math.round(days * WORK_DAY_MINUTES) / 60} hour${Math.round(days * WORK_DAY_MINUTES) / 60 === 1 ? '' : 's'}`;

export function CompletedTimeChip({
  startDate,
  completedAt,
  loggedMinutes = 0,
  fallbackDays,
  dueDate,
  capToDue,
  halfDay,
  usedNone,
}: {
  /** The count is known and it is nothing (all of the work fell outside start to end). */
  usedNone?: boolean;
  halfDay?: boolean;
  startDate?: string | null;
  completedAt?: string | null;
  loggedMinutes?: number;
  fallbackDays?: number | null;
  /** With `capToDue`, a task finished after its end date is counted only up to that end date (a subtask is its planned start-to-end span). */
  dueDate?: string | null;
  capToDue?: boolean;
}) {
  const doneKey = completedAt ? localDayKey(new Date(completedAt)) : null;
  const endKey = doneKey && capToDue && dueDate && dueDate.slice(0, 10) < doneKey ? dueDate.slice(0, 10) : doneKey;
  const days = startDate && endKey
    ? countPlannedDays(startDate.slice(0, 10), endKey)
    : fallbackDays ?? null;
  const hours = loggedMinutes > 0 ? fmtMinutes(loggedMinutes) : null;
  // only the time actually used: the logged hours when there are any, otherwise the planned days at 8 hours a day (never both)
  const label = usedNone ? '0h' : hours ?? (days ? hoursText(halfDay ? days / 2 : days) : 'Completed');
  return (
    <span
      className="time-pill"
      title="Time used (a working day is 8 hours)"
    >
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
      <span>{label} used</span>
    </span>
  );
}

/* ─── Day-Count widget (used when estimateUnit === 'days') ───────────────── */

function DayCountWidget({
  estimateDays,
  startDate,
  dueDate,
  completedAt,
  capToDue,
  size = 'full',
  overdueWaived = false,
  overdue,
  halfDay = false,
  paused = false,
}: {
  /** On Hold: the clock is not running, so no hours left are shown. */
  paused?: boolean;
  /** A half-day task has 4 hours a day, not 8. */
  halfDay?: boolean;
  /** The server's verdict on overdue: when given, this chip shows exactly it. */
  overdue?: boolean | null;
  estimateDays: number;
  capToDue?: boolean;
  /** Work recorded afterwards for dates that were already over: never shown as overdue. */
  overdueWaived?: boolean;
  startDate?: string | null;
  dueDate?: string | null;
  /** Set for finished tasks: lateness no longer matters, only the time actually used. */
  completedAt?: string | null;
  size?: 'full' | 'chip';
}) {
  if (completedAt) {
    // Working days only: weekends and holidays are not counted as time used.
    const doneKey = localDayKey(new Date(completedAt));
    const endKey = capToDue && dueDate && dueDate.slice(0, 10) < doneKey ? dueDate.slice(0, 10) : doneKey;
    const used = startDate
      ? countPlannedDays(startDate.slice(0, 10), endKey)
      : estimateDays;
    const label = `${hoursText(used)} used`;
    if (size === 'chip') {
      return (
        <span className="time-pill">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          <span>{label}</span>
        </span>
      );
    }
    return (
      <div className="neu-card rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-xl p-2 bg-[var(--surface)] border-2 border-emerald-600 text-emerald-600 ">
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-bold text-[color:var(--ink)]">Completed</p>
            <p className="text-[11px] text-[color:var(--ink-3)]">Finished {fmtYmd(localDayKey(new Date(completedAt)))}</p>
          </div>
        </div>
        <span className="text-2xl font-black tabular-nums text-[color:var(--ink)]">{label}</span>
      </div>
    );
  }
  // Working-day maths: Saturdays, Sundays and organisation holidays never count.
  const todayKey = todayLocalISO();
  const startKey = startDate ? startDate.slice(0, 10) : null;
  const dueKey = dueDate ? dueDate.slice(0, 10) : null;
  const due = dueKey ? new Date(`${dueKey}T00:00:00`) : null;

  let daysElapsed: number;
  let totalDays: number;

  if (dueKey) {
    const effectiveStart = startKey ?? dueKey;
    totalDays = countPlannedDays(effectiveStart, dueKey);
    // Working days reached so far, today included.
    // (work planned only on a weekend or holiday reaches its days as they come)
    const reached = countWorkingDays(effectiveStart, dueKey) > 0 ? countWorkingDays(effectiveStart, todayKey) : countPlannedDays(effectiveStart, todayKey);
    daysElapsed = todayKey < effectiveStart ? 0 : Math.min(totalDays, reached);
  } else {
    // No due date: use the estimate as the total window
    totalDays = estimateDays;
    daysElapsed = 0;
  }

  // Time LEFT goes by the clock: what remains of today until 6:30 PM (without lunch) and a full share for each working day after it.
  const perDay = halfDay ? WORK_DAY_MINUTES / 2 : WORK_DAY_MINUTES;
  const hoursLeft = (dueKey ? timeLeftMinutes({ startKey, endKey: dueKey, perDayMinutes: perDay }) : estimateDays * WORK_DAY_MINUTES) / 60;
  const pastEnd = !!dueKey && todayKey > dueKey;
  const isOverdue = typeof overdue === 'boolean' ? overdue : !overdueWaived && pastEnd;
  const progressPct = totalDays > 0 ? Math.min(100, (daysElapsed / totalDays) * 100) : 0;
  const isNearEnd = progressPct >= 75 && !isOverdue;

  // ── Chip size ────────────────────────────────────────────────────────────
  if (size === 'chip') {
    return (
      <span
        className={`time-pill ${isOverdue ? 'time-pill-danger' : isNearEnd ? 'time-pill-warn' : ''}`}
      >
        <CalendarDays className="h-3.5 w-3.5 opacity-80" />
        {isOverdue
          ? <span className="font-bold">Overdue</span>
          : <span>{paused ? 'Paused' : pastEnd ? 'End date passed' : `${hoursLeft}h left`}</span>
        }
      </span>
    );
  }

  // ── Full size ────────────────────────────────────────────────────────────
  return (
    <div className="space-y-3">
      <div className={`neu-card p-5 sm:p-6 shadow-sm rounded-2xl ${isOverdue ? 'border-2 border-red-600' : isNearEnd ? 'border-2 border-amber-500' : ''}`}>
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className={`rounded-xl p-2.5 shrink-0 bg-[var(--surface)] border-2  ${isOverdue ? 'border-red-600 text-red-600' : isNearEnd ? 'border-amber-500 text-amber-500' : 'border-blue-500 text-blue-500'}`}>
              <CalendarDays className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[color:var(--ink)]">Day Progress</span>
                {isOverdue && (
                  <span className="flex items-center gap-1 rounded-full bg-[var(--surface)] border-2 border-red-600 px-2.5 py-0.5 text-[10px] font-bold text-[color:var(--ink)] ">
                    <AlertCircle className="h-3 w-3 text-red-600" />
                    OVERDUE
                  </span>
                )}
                {isNearEnd && !isOverdue && (
                  <span className="flex items-center gap-1 rounded-full bg-[var(--surface)] border-2 border-amber-500 px-2.5 py-0.5 text-[10px] font-bold text-[color:var(--ink)] ">
                    <AlertTriangle className="h-3 w-3 text-amber-500" />
                    NEARING DUE
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[color:var(--ink-3)] mt-0.5">
                {due
                  ? `Due ${due.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
                  : `Estimated ${hoursText(estimateDays)} total`}
              </p>
            </div>
          </div>

          {/* Big day number */}
          <div className="text-right">
            <span className={`text-2xl sm:text-3xl font-black tabular-nums tracking-tight ${isOverdue ? 'text-red-600 dark:text-red-400' : isNearEnd ? 'text-amber-600 dark:text-amber-400' : 'text-blue-600 dark:text-blue-400'}`}>
              {isOverdue ? '0' : String(hoursLeft)}
            </span>
            <div className="text-[11px] text-[color:var(--ink-3)] mt-0.5 font-semibold">
              {isOverdue ? 'hours overdue' : 'hours remaining'}
            </div>
            {due && (
              <div className="text-[10px] text-[color:var(--ink-3)] mt-0.5 tabular-nums font-medium">
                of {hoursText(totalDays)} total
              </div>
            )}
          </div>
        </div>

        {/* Progress bar */}
        <div className="my-3">
          <div className="flex justify-between mb-1 text-[10px] font-semibold text-[color:var(--ink-2)]">
            <span>Timeline Progress</span>
            <span className={isNearEnd || isOverdue ? (isOverdue ? 'text-red-600 font-bold' : 'text-amber-600 font-bold') : ''}>
              {Math.round(progressPct)}%
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200/80 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${isOverdue ? 'bg-red-500' : isNearEnd ? 'bg-amber-500' : 'bg-blue-500'}`}
              style={{ width: `${Math.min(100, progressPct)}%` }}
            />
          </div>
        </div>

        {/* KPI row */}
        <div className="mt-3 pt-3 border-t border-[color:var(--line)] grid grid-cols-3 gap-3">
          {[
            { label: 'Total Days', value: due ? String(totalDays) : `${estimateDays}d est.`, icon: CalendarDays },
            { label: 'Elapsed',    value: due ? `${daysElapsed}d` : '—',                  icon: Clock },
            { label: 'Remaining',  value: isOverdue ? 'Overdue' : `${hoursLeft}h`, icon: CheckCircle2 },
          ].map(({ label, value, icon: Icon }) => (
            <div key={label} className="text-center">
              <p className="text-[10px] text-[color:var(--ink-3)] font-medium">{label}</p>
              <p className="text-sm font-bold text-[color:var(--ink)] mt-0.5">{value}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface WorkSessionTimerProps {
  /** Work recorded afterwards for dates that were already over: never shown as overdue. */
  overdueWaived?: boolean;
  /** The server's verdict on overdue (see the task's is_overdue): when given, the chip shows exactly it. */
  overdue?: boolean | null;
  /** ISO timestamp — when the current in-progress session started. Null = timer stopped. */
  timerStartedAt: string | null;
  /** Minutes banked from all previous completed sessions. */
  totalLoggedMinutes: number;
  /** 'full' = My Tasks / Detail card. 'chip' = small inline row chip. */
  size?: 'full' | 'chip';
  /** Estimated effort in minutes — used to show progress + exceeded warning. */
  estimateMinutes?: number | null;
  /** Daily cap in hours (e.g. 5, or default 6 if not specified). */
  dailyHoursLimit?: number | null;
  /** How long this run may last before it pauses itself (the server works it out from the estimate). */
  sessionCapMinutes?: number | null;
  /** Minutes already logged for today across prior sessions */
  todayLoggedMinutes?: number;
  /** Start and due dates for multi-day context */
  startDate?: string | null;
  dueDate?: string | null;
  /**
   * 'hours' = hourly clock-in / clock-out timer (default).
   * 'days'  = suppress the timer entirely; show DayCountWidget instead.
   */
  estimateUnit?: 'hours' | 'days';
  /** Called when timer automatically pauses upon reaching the daily limit */
  onAutoPause?: () => void;
  /** Called when user submits an extended estimate (new hours value). */
  onExtendEstimate?: (hours: number) => Promise<void>;
  /** Admin only: change the estimate to any value (up or down), even after the task is done. */
  onAdminSetEstimate?: (hours: number) => Promise<void>;
  /** Called when user wants to submit task for review (estimate exceeded path). */
  onRequestReview?: () => void;
  /** When the task was completed (finished tasks never show "overdue", only the time used). */
  completedAt?: string | null;
  /** A subtask is judged by its planned start-to-end span: a late finish does not add days. */
  capToDue?: boolean;
  /** A half-day task (4 hours a day). */
  halfDay?: boolean;
  /** A day-based task that is On Hold shows "Paused". */
  paused?: boolean;
}

/** Format seconds into readable duration string (with optional seconds). */
function formatDuration(totalSecs: number, withSeconds: boolean): string {
  if (totalSecs <= 0) return withSeconds ? '0m 00s' : '0m';
  const h = Math.floor(totalSecs / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  const s = totalSecs % 60;

  if (withSeconds) {
    const sStr = String(s).padStart(2, '0');
    if (h > 0) {
      const mStr = String(m).padStart(2, '0');
      return `${h}h ${mStr}m ${sStr}s`;
    }
    return `${m}m ${sStr}s`;
  }

  // Minute precision
  const mins = Math.floor(totalSecs / 60);
  if (mins <= 0) return '0m';
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours === 0) return `${remMins}m`;
  if (remMins === 0) return `${hours}h`;
  return `${hours}h ${remMins}m`;
}

/**
 * Live work-session timer. Ticks every second when timerStartedAt is set.
 * Computes live elapsed time and enforces daily work caps (e.g. 5h or 6h default)
 * with automatic pause when today's limit is hit.
 */
export function WorkSessionTimer({
  timerStartedAt,
  totalLoggedMinutes,
  size = 'full',
  estimateMinutes,
  estimateUnit = 'hours',
  dailyHoursLimit,
  sessionCapMinutes,
  todayLoggedMinutes = 0,
  startDate,
  dueDate,
  onAutoPause,
  onExtendEstimate,
  onAdminSetEstimate,
  onRequestReview,
  completedAt,
  capToDue,
  overdueWaived,
  overdue,
  halfDay,
  paused,
}: WorkSessionTimerProps) {
  // ── Day-based tasks: delegate entirely to DayCountWidget ─────────────────
  if (estimateUnit === 'days') {
    // estimateMinutes was stored as days * WORK_DAY_MINUTES — convert back to days for display
    const estimateDays = estimateMinutes ? Math.round(estimateMinutes / WORK_DAY_MINUTES) : 1;
    return <DayCountWidget estimateDays={estimateDays} startDate={startDate} dueDate={dueDate} completedAt={completedAt} capToDue={capToDue} size={size} overdueWaived={overdueWaived} overdue={overdue} halfDay={halfDay} paused={paused} />;
  }

  // ── Hour-based tasks: original timer logic follows ────────────────────────
  const [now, setNow] = useState(serverNow());
  const [adminEdit, setAdminEdit] = useState(false);
  const [adminHours, setAdminHours] = useState('');
  const [adminSaving, setAdminSaving] = useState(false);
  const [showExtend, setShowExtend] = useState(false);
  const [extendHours, setExtendHours] = useState('');
  const [extending, setExtending] = useState(false);
  const isRunning = Boolean(timerStartedAt);
  // Guard: fire onAutoPause exactly once per cap-crossing (not on every re-render)
  const autoPausedRef = useRef(false);

  // Tick every second only while running AND below daily cap
  useEffect(() => {
    if (!isRunning) return;
    setNow(serverNow());
    const id = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(id);
  }, [isRunning, timerStartedAt]);

  const sessionMs = isRunning && timerStartedAt ? Math.max(0, now - new Date(timerStartedAt).getTime()) : 0;
  const sessionSeconds = Math.floor(sessionMs / 1000);
  const sessionMinutes = Math.floor(sessionSeconds / 60);
  const totalSeconds = totalLoggedMinutes * 60 + sessionSeconds;
  const totalMinutes = totalLoggedMinutes + sessionMinutes;

  // Daily budget calculations (5 hours or 6 hours default)
  const effectiveDailyHours = dailyHoursLimit && dailyHoursLimit > 0 ? dailyHoursLimit : 6;
  const dailyLimitMinutes = sessionCapMinutes && sessionCapMinutes > 0 ? sessionCapMinutes : Math.round(effectiveDailyHours * 60);
  const capHours = Math.round((dailyLimitMinutes / 60) * 10) / 10;
  // The estimate is a per-run checkpoint (not a daily allowance): auto-pause when this run reaches it.
  const todayActiveMinutes = sessionMinutes;
  const isDailyCapReached = isRunning && todayActiveMinutes >= dailyLimitMinutes;

  // Auto-pause: fire onAutoPause exactly once when the cap is first crossed.
  // Reset the guard when the timer is no longer in a capped state (e.g. after
  // clock-out + new session starts the next day).
  useEffect(() => {
    if (isDailyCapReached && !autoPausedRef.current) {
      autoPausedRef.current = true;
      onAutoPause?.();
    }
    if (!isDailyCapReached) {
      autoPausedRef.current = false;
    }
  }, [isDailyCapReached, onAutoPause]);

  // Overall estimate progress
  const hasEstimate = estimateMinutes != null && estimateMinutes > 0;
  const progressPct = hasEstimate ? Math.min(100, (totalMinutes / estimateMinutes!) * 100) : 0;
  const isNearLimit = hasEstimate && progressPct >= 80 && progressPct < 100;
  // A finished task is never "over": it just shows what it took.
  const isExceeded = !completedAt && hasEstimate && totalMinutes > estimateMinutes!;

  // Dynamic color based on budget state
  const timeColor = isExceeded
    ? 'text-red-600 dark:text-red-400'
    : isDailyCapReached
      ? 'text-amber-600 dark:text-amber-400'
      : isNearLimit
        ? 'text-amber-600 dark:text-amber-400'
        : isRunning
          ? 'text-emerald-600 dark:text-emerald-400'
          : totalLoggedMinutes > 0
            ? 'text-[color:var(--ink)]'
            : 'text-[color:var(--ink-3)]';

  async function handleExtend(e: React.FormEvent) {
    e.preventDefault();
    const h = parseFloat(extendHours);
    if (!h || h <= 0) return;
    setExtending(true);
    try {
      await onExtendEstimate?.(h);
      setShowExtend(false);
      setExtendHours('');
    } finally {
      setExtending(false);
    }
  }

  if (size === 'chip') {
    return (
      <span
        className={`time-pill ${isExceeded ? 'time-pill-danger' : ''}`}
      >
        {isExceeded ? (
          <AlertTriangle className="h-3.5 w-3.5" />
        ) : isRunning ? (
          <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-ping" />
        ) : (
          <Timer className="h-3.5 w-3.5 opacity-80" />
        )}
        <span className="tabular-nums font-semibold">{formatDuration(totalSeconds, isRunning)}</span>
        {isExceeded && <span className="font-bold">!</span>}
      </span>
    );
  }

  const statusText = completedAt
    ? `Completed — total time taken`
    : isExceeded
    ? 'Estimate exceeded — timer paused'
    : isDailyCapReached
      ? `${capHours}h of this run reached — paused. Clock in to keep working`
      : isRunning
        ? 'Running — keeps counting even if this tab is closed'
        : totalLoggedMinutes > 0
          ? 'Paused'
          : 'Not started';

  const accent = isExceeded
    ? 'border-red-600 text-red-600'
    : isDailyCapReached || isNearLimit
      ? 'border-amber-500 text-amber-500'
      : isRunning
        ? 'border-emerald-600 text-emerald-600'
        : 'border-slate-400 text-[color:var(--ink-3)]';

  return (
    <div className="space-y-2">
      <div className={`neu-card rounded-2xl px-4 py-3 flex items-center justify-between gap-3 ${isExceeded ? 'border-2 border-red-600' : isDailyCapReached ? 'border-2 border-amber-500' : ''}`}>
        <div className="flex items-center gap-3 min-w-0">
          <div className={`rounded-xl p-2 shrink-0 bg-[var(--surface)] border-2  ${accent}`}>
            {isExceeded ? (
              <AlertTriangle className="h-4 w-4" />
            ) : isRunning ? (
              <Play className="h-4 w-4 fill-current animate-pulse" />
            ) : totalLoggedMinutes > 0 ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Timer className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-[color:var(--ink)]">Work Timer</p>
            <p className="text-[11px] text-[color:var(--ink-3)] min-w-0 break-words">{statusText}</p>
          </div>
        </div>
        <div className="text-right shrink-0">
          <span className={`text-2xl font-black tabular-nums tracking-tight ${timeColor}`}>
            {formatDuration(totalSeconds, isRunning && !isExceeded && !isDailyCapReached)}
          </span>
          {hasEstimate && (
            <div className="text-[10px] text-[color:var(--ink-3)] tabular-nums font-medium">
              of {formatDuration(estimateMinutes! * 60, false)} est.
              {onAdminSetEstimate && !adminEdit && (
                <button type="button" onClick={() => { setAdminHours(String(Math.round((estimateMinutes! / 60) * 100) / 100)); setAdminEdit(true); }} className="ml-1.5 font-semibold text-blue-600 hover:underline">Edit</button>
              )}
            </div>
          )}
          {onAdminSetEstimate && adminEdit && (
            <form
              className="mt-1 flex items-center justify-end gap-1.5"
              onSubmit={async (e) => {
                e.preventDefault();
                const h = Number(adminHours);
                if (!h || h < 0.25 || h > MAX_PLANNED_HOURS_PER_DAY) return;
                setAdminSaving(true);
                try { await onAdminSetEstimate(h); setAdminEdit(false); } finally { setAdminSaving(false); }
              }}
            >
              <input type="number" step="any" min={0.25} max={MAX_PLANNED_HOURS_PER_DAY} value={adminHours} onChange={(e) => setAdminHours(e.target.value)} className="neu-input !w-20 !py-1 !text-xs" autoFocus aria-label="Estimate in hours" />
              <span className="text-[10px] text-[color:var(--ink-3)]">hours</span>
              <button type="submit" disabled={adminSaving} className="btn-primary !py-1 !px-2.5 !text-xs disabled:opacity-50">{adminSaving ? '…' : 'Save'}</button>
              <button type="button" onClick={() => setAdminEdit(false)} className="btn-neu !py-1 !px-2.5 !text-xs">Cancel</button>
            </form>
          )}
        </div>
      </div>

      {isExceeded && (onExtendEstimate || onRequestReview) && (
        <div className="rounded-xl border-2 border-red-600 bg-[var(--surface)] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[color:var(--ink-2)]">
              Logged <strong>{formatDuration(totalMinutes * 60, false)}</strong> of{' '}
              <strong>{formatDuration(estimateMinutes! * 60, false)}</strong>.
            </p>
            <div className="flex items-center gap-2">
              {onExtendEstimate && (
                <button
                  type="button"
                  onClick={() => setShowExtend((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface)] border-2 border-red-600 px-3 py-1 text-xs font-semibold text-[color:var(--ink)]"
                >
                  <PlusCircle className="h-3.5 w-3.5 text-red-600" />
                  Extend Estimate
                </button>
              )}
              {onRequestReview && (
                <button
                  type="button"
                  onClick={onRequestReview}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface)] border-2 border-blue-600 px-3 py-1 text-xs font-semibold text-[color:var(--ink)]"
                >
                  <Send className="h-3.5 w-3.5 text-blue-600" />
                  Submit for Review
                </button>
              )}
            </div>
          </div>
          {showExtend && onExtendEstimate && (
            <form onSubmit={handleExtend} className="mt-3 flex items-center gap-2 pt-3 border-t border-[color:var(--line)]">
              <span className="text-xs text-[color:var(--ink-2)] font-medium shrink-0">New daily limit:</span>
              <input
                type="number"
                min="0.25"
                step="0.25"
                value={extendHours}
                onChange={(e) => setExtendHours(e.target.value)}
                placeholder="e.g. 8"
                max={MAX_PLANNED_HOURS_PER_DAY}
                className="w-24 rounded-xl border-2 border-[color:var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs focus:outline-none focus:border-blue-600"
              />
              <span className="text-xs text-[color:var(--ink-2)]">hrs / day</span>
              <button
                type="submit"
                disabled={extending || !extendHours}
                className="rounded-xl bg-[var(--surface)] border-2 border-red-600 px-3 py-1 text-xs font-semibold disabled:opacity-50"
              >
                {extending ? 'Saving…' : 'Save & Resume'}
              </button>
              <button type="button" onClick={() => setShowExtend(false)} className="text-xs text-[color:var(--ink-3)] hover:underline">
                Cancel
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
