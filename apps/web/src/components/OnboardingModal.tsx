import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  BellRing,
  CalendarRange,
  CheckCircle2,
  ClipboardCheck,
  ListTodo,
  ListTree,
  PhoneCall,
  Rocket,
  Sparkles,
  Trophy,
  UserRound,
} from 'lucide-react';
import { MANDATORY_ALERT_TYPES, notificationTypes } from '@taskapp/shared-types';
import { apiClient } from '../lib/api-client/client';
import { useSessionStore } from '../lib/auth/session-store';
import { subscribeWebPush } from '../lib/notifications/webPush';
import { Portal } from '../components/ui/Portal';

/** What Pulse is for, in the words a new colleague needs. */
const USE_CASES = [
  { icon: ListTodo, title: 'My Tasks', body: 'Your tasks, what is due and what you finished.' },
  { icon: CalendarRange, title: 'All Tasks, Board, Timeline, Timesheet', body: 'List, board and hours per person.' },
  { icon: CheckCircle2, title: 'Days or hours', body: 'Plan in days or hours a day. Hours tasks have a timer.' },
  { icon: ListTree, title: 'Subtasks', body: 'Split a task into steps with just a start and end date.' },
  { icon: PhoneCall, title: 'Calls', body: 'Log customer calls. They count in your score.' },
  { icon: Trophy, title: 'Scorecard', body: 'Tasks and calls give a score out of 100.' },
  { icon: ClipboardCheck, title: 'Reviews and approvals', body: 'Send finished work for review.' },
  { icon: Bell, title: 'Alerts', body: 'The bell, desktop alerts and email keep you informed.' },
  { icon: BarChart3, title: 'Reports', body: 'Reports on workload, delivery and time.' },
];

type StepKind = 'overview' | 'details' | 'alerts' | 'done';
const STEP_LABEL: Record<StepKind, { icon: typeof Sparkles; title: string; cta: string }> = {
  overview: { icon: Sparkles, title: 'Welcome to Pulse. Here is what it does', cta: 'Next' },
  details: { icon: UserRound, title: 'Your details', cta: 'Next' },
  alerts: { icon: BellRing, title: 'Your alerts', cta: 'Next' },
  done: { icon: Rocket, title: 'You\'re all set', cta: 'Start using Pulse' },
};

/** The first-sign-in set-up is shown only to people who have not finished it (the server remembers, not this browser). */
export function needsFirstTimeSetup(user: { onboarded?: boolean } | null | undefined): boolean {
  return !!user && user.onboarded === false;
}

/**
 * First sign-in only. A brand new person goes through everything (overview, their details, alerts); someone who already
 * used Pulse before this set-up existed only sees the overview and chooses their alerts. Finishing or skipping it is
 * saved on the server, so it never comes back, on any browser or after signing out.
 */
export function OnboardingModal() {
  const navigate = useNavigate();
  const currentUser = useSessionStore((s) => s.currentUser);
  const setCurrentUser = useSessionStore((s) => s.setCurrentUser);
  const existing = (currentUser as { onboarding_kind?: string } | null)?.onboarding_kind === 'existing';
  const steps: StepKind[] = existing ? ['overview', 'alerts', 'done'] : ['overview', 'details', 'alerts', 'done'];

  const [name, setName] = useState(currentUser?.full_name ?? '');
  const [emailOn, setEmailOn] = useState(true);
  const [desktopState, setDesktopState] = useState<'idle' | 'on' | 'blocked'>(() => (typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'on' : 'idle'));
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const kind = steps[step];
  const meta = STEP_LABEL[kind];
  const isLast = step === steps.length - 1;
  const progress = ((step + 1) / steps.length) * 100;

  async function finish() {
    setSaving(true);
    try {
      const trimmed = name.trim();
      if (!existing && currentUser && trimmed && trimmed !== currentUser.full_name) await apiClient.me.update({ full_name: trimmed });
      if (!emailOn) {
        // Reminders that are always sent are left on, whatever is chosen here.
        await apiClient.me.updateNotificationPreferences(
          notificationTypes.filter((t) => !(MANDATORY_ALERT_TYPES as string[]).includes(t)).map((type) => ({ type, channel: 'email' as const, enabled: false })),
        );
      }
      await apiClient.me.markOnboarded();
    } catch {
      /* the set-up must never trap someone: carry on even if saving failed */
    }
    if (currentUser) setCurrentUser({ ...currentUser, full_name: name.trim() || currentUser.full_name, onboarded: true } as never);
    setSaving(false);
    navigate('/');
  }

  async function turnOnDesktop() {
    try {
      const p = await Notification.requestPermission();
      if (p === 'granted') { await subscribeWebPush(); setDesktopState('on'); } else setDesktopState('blocked');
    } catch {
      setDesktopState('blocked');
    }
  }

  function next() {
    if (isLast) void finish();
    else setStep((s) => s + 1);
  }

  const Icon = meta.icon;
  return (
    <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className={`relative w-full ${kind === 'overview' ? 'max-w-2xl' : 'max-w-md'} max-h-[92vh] flex flex-col overflow-hidden rounded-2xl neu-card !p-0 shadow-2xl`}>
        <div className="h-1 shrink-0 bg-[var(--surface-3)]">
          <div className="h-full bg-brand-500 transition-all duration-500" style={{ width: `${progress}%` }} />
        </div>

        <div className="p-8 overflow-y-auto">
          <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl text-blue-600 border-2 border-blue-600 bg-[var(--surface)] ">
            <Icon className="h-7 w-7" />
          </div>
          <p className="mb-1 text-xs font-medium text-[color:var(--ink-3)]">Step {step + 1} of {steps.length}</p>
          <h2 className="mb-3 text-xl font-semibold text-[color:var(--ink)]">{meta.title}</h2>

          {kind === 'overview' && (
            <>
              <p className="text-sm leading-relaxed text-[color:var(--ink-3)]">
                Plan work, track time and log calls in one place.
              </p>
              <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
                {USE_CASES.map((u) => (
                  <li key={u.title} className="rounded-xl p-3" style={{ background: 'var(--neu-card)' }}>
                    <p className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--text-primary)' }}><u.icon className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} />{u.title}</p>
                    <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>{u.body}</p>
                  </li>
                ))}
              </ul>
            </>
          )}

          {kind === 'details' && (
            <>
              <p className="text-sm leading-relaxed text-[color:var(--ink-3)]">Check that your name is right. It is what your teammates see on tasks and comments.</p>
              <div className="mt-4">
                <label className="section-label">Your name</label>
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="neu-input" placeholder="Full name" />
                <p className="mt-1.5 text-[11px]" style={{ color: 'var(--text-faint)' }}>{currentUser?.email}</p>
              </div>
            </>
          )}

          {kind === 'alerts' && (
            <>
              <p className="text-sm leading-relaxed text-[color:var(--ink-3)]">The bell always tells you what is new.</p>
              <div className="mt-4 space-y-3">
                <div className="rounded-xl p-3" style={{ background: 'var(--neu-card)' }}>
                  <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>In-app notifications</p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Always on. Everything new shows in the bell.</p>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-xl p-3" style={{ background: 'var(--neu-card)' }}>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Desktop alerts</p>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{desktopState === 'on' ? 'On for this browser.' : desktopState === 'blocked' ? 'Blocked in your browser settings.' : 'A pop-up even when Pulse is in the background.'}</p>
                  </div>
                  {desktopState === 'idle' && typeof Notification !== 'undefined' && <button type="button" onClick={turnOnDesktop} className="btn-primary !py-1.5 !px-3 !text-xs shrink-0">Turn on</button>}
                </div>
                <label className="flex items-center justify-between gap-3 rounded-xl p-3 cursor-pointer" style={{ background: 'var(--neu-card)' }}>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Email me too</span>
                    <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>Tasks, approvals and messages also arrive by email.</span>
                  </span>
                  <input type="checkbox" checked={emailOn} onChange={(e) => setEmailOn(e.target.checked)} className="h-4 w-4 accent-brand-500 shrink-0" />
                </label>
                <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-faint)' }}>A few important reminders are always sent.</p>
              </div>
            </>
          )}

          {kind === 'done' && (
            <p className="text-sm leading-relaxed text-[color:var(--ink-3)]">
              {existing
                ? 'Your work and scores are where you left them.'
                : 'Add your first task from All Tasks.'}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-[color:var(--line)] px-8 py-4">
          <button onClick={() => void finish()} disabled={saving} className="text-sm text-[color:var(--ink-3)] hover:text-slate-700 dark:hover:text-slate-200 hover:underline disabled:opacity-50">
            Skip
          </button>
          <div className="flex items-center gap-3">
            <div className="flex gap-1.5">
              {steps.map((_, i) => (
                <button key={i} onClick={() => setStep(i)} className={`h-1.5 rounded-full transition-all ${i === step ? 'w-4 bg-brand-500' : 'w-1.5 bg-slate-300 hover:bg-slate-400 dark:hover:bg-slate-500'}`} aria-label={`Go to step ${i + 1}`} />
              ))}
            </div>
            <button onClick={next} disabled={saving} className="rounded-lg bg-brand-600 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-700 transition-colors disabled:opacity-60">
              {saving ? 'Saving…' : meta.cta}
            </button>
          </div>
        </div>
      </div>
    </div></Portal>
  );
}
