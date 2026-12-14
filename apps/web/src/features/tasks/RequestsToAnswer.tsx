import { useCanAnswerRequests } from '../../lib/permissions/useCanAnswerRequests';
import { taskPath, taskState } from '../../lib/utils/taskPath';
import { useEffect, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Inbox, CheckCircle2 } from 'lucide-react';
import { usePermission } from '../../lib/permissions/usePermission';
import { useSessionStore } from '../../lib/auth/session-store';
import { apiClient } from '../../lib/api-client/client';
import { DecisionBar } from '../../components/NotificationActions';
import { ChangeRequestRow } from './ChangeRequests';
import { RequestCard } from './RequestCard';
import { askRemoveTask } from '../../lib/askKeepMarks';
import { fmtYmd } from '../../lib/utils/dates';

const REFRESH = ['requests-inbox', 'time-requests', 'action-requests', 'marks-approvals', 'change-requests', 'calls', 'tasks', 'declined-requests', 'scorecard', 'scorecards', 'notifications', 'monitoring'];

/** What each kind of task request is called, what it asks for and what saying yes does. */
const ACTION_ASK = {
  archive: { kind: 'Archive', tone: 'amber', wants: 'To archive this task', effect: 'the task moves to the archive.' },
  delete: { kind: 'Delete', tone: 'coral', wants: 'To delete this task for ever', effect: 'the task is deleted.' },
  convert_to_call: { kind: 'Turn into a call', tone: 'violet', wants: 'To turn this task into a customer call', effect: 'the task becomes a customer call.' },
  finish_date: { kind: 'Finish date', tone: 'blue', wants: 'To count this task as finished on an earlier date', effect: 'the finish date is changed.' },
  other: { kind: 'Request', tone: 'blue', wants: 'A change to this task', effect: 'the change is made.' },
} as const;
const CALL_FIELD: Record<string, string> = { customer_name: 'Customer name', call_date: 'Call date', duration_minutes: 'Length', description: 'What was discussed' };

const hm = (m: number) => `${Math.floor(m / 60) ? `${Math.floor(m / 60)}h ` : ''}${m % 60 ? `${m % 60}m` : ''}`.trim() || '0m';

function useInbox<T>(key: string, fn: () => Promise<T[]>, enabled: boolean) {
  return useQuery({ queryKey: ['requests-inbox', key], queryFn: () => fn().catch(() => [] as T[]), refetchInterval: 60_000, enabled });
}

/** All the requests waiting for this person's answer. Shared by the list on the profile page and the badge in the top bar (same queries, fetched once). */
export function useRequestsInbox() {
  // only people who can decide requests ask for them
  const can = usePermission('task.review');
  const myId = useSessionStore((s) => s.currentUser?.id);
  const changes = useInbox('change', () => apiClient.tasks.pendingChangeRequests(), can);
  const times = useInbox('time', () => apiClient.tasks.pendingTimeRequests(), can);
  // that list also holds the person's OWN requests (so they can see them waiting): those are never theirs to answer
  const actions = useInbox('action', async () => (await apiClient.tasks.listPendingActionRequests()).filter((r) => r.requester_id !== myId), can);
  const marks = useInbox('marks', () => apiClient.tasks.pendingMarks(), can);
  const callChanges = useInbox('call', () => apiClient.calls.pendingChanges(), can);
  const taskOvertime = useInbox('overtime', () => apiClient.tasks.pendingOvertime(), can);
  const callOvertime = useInbox('call-overtime', () => apiClient.calls.pendingOvertime(), can);
  const all = [changes, times, actions, marks, callChanges, taskOvertime, callOvertime];
  const count =
    (changes.data?.length ?? 0) + (times.data?.length ?? 0) + (actions.data?.length ?? 0) + (marks.data?.length ?? 0) +
    (callChanges.data?.length ?? 0) + (taskOvertime.data?.length ?? 0) + (callOvertime.data?.length ?? 0);
  return { changes, times, actions, marks, callChanges, taskOvertime, callOvertime, loading: all.some((x) => x.isLoading), count, can };
}

/** In the top bar, beside the profile photo: shows how many requests wait for this person, and opens them. Nothing is shown when nothing waits. */
export function RequestsBadge() {
  return useCanAnswerRequests() ? <RequestsBadgeBody /> : null;
}

function RequestsBadgeBody() {
  const { count } = useRequestsInbox();
  const navigate = useNavigate();
  if (count === 0) return null;
  return (
    <button
      type="button"
      onClick={() => navigate('/settings#requests')}
      className="chip chip-coral relative inline-flex items-center gap-1.5 !px-3 !py-1.5 text-xs font-bold animate-pop-in hover:-translate-y-px"
      style={{ transition: 'transform 0.2s var(--ease), background-color 0.2s var(--ease)' }}
      title={`${count} request${count === 1 ? '' : 's'} waiting for your answer: open and approve`}
      aria-label={`${count} requests waiting for your answer`}
    >
      <Inbox className="h-3.5 w-3.5" />
      <span className="hidden md:inline">To answer</span>
      <span className="flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-extrabold" style={{ background: 'var(--solid-coral)', color: 'var(--on-solid)' }}>{count > 99 ? '99+' : count}</span>
    </button>
  );
}

/**
 * Every request a manager, head or admin has to answer, in one place: dates, time, archive/delete, marks,
 * overtime and call changes. Each one links to the task or call it came from and has its answer buttons right here.
 * It sits at the top of the profile page; the Monitor links to /settings#requests and the page scrolls straight to it.
 */
export function RequestsToAnswer({ showEmpty = false }: { showEmpty?: boolean } = {}) {
  const qc = useQueryClient();
  const location = useLocation();
  const { changes, times, actions, marks, callChanges, taskOvertime, callOvertime, loading } = useRequestsInbox();

  const done = () => { for (const k of REFRESH) qc.invalidateQueries({ queryKey: [k] }); };

  const items: { key: string; node: ReactNode }[] = [];
  const subjectOf = (id: string, title: string, parent?: string | null) => ({ title, parent, to: taskPath({ id, title, parent_title: parent ?? null }), state: taskState({ id }) });
  const callOf = (id: string, name: string) => ({ label: 'Customer', title: name, to: `/tasks?view=calls&call=${id}` });
  const day = (v: string | null | undefined) => (v ? fmtYmd(v) : 'none');
  const dayRange = (from: string, to?: string | null) => (to && to !== from ? `${fmtYmd(from)} to ${fmtYmd(to)}` : fmtYmd(from));

  (changes.data ?? []).forEach((r) => {
    const what = [r.proposed_start_date ? 'the start date' : '', r.proposed_due_date ? 'the end date' : '', r.proposed_owner ? 'the owner' : '', r.proposed_unit ? 'how it is measured' : ''].filter(Boolean);
    const unit = (u: string | null, hours: number | null) => (u === 'hours' ? `${hours ?? ''} hours a day` : u ? 'days' : 'none');
    const change = (label: string, from: string, to: string) => ({ label, value: <>{from} <span aria-hidden>→</span> <strong>{to}</strong></> });
    const changed = [
      ...(r.proposed_start_date ? [change('Start date', day(r.current_start_date), fmtYmd(r.proposed_start_date))] : []),
      ...(r.proposed_due_date ? [change('End date', day(r.current_due_date), fmtYmd(r.proposed_due_date))] : []),
      ...(r.proposed_owner ? [change('Owner', r.current_owner || 'none', r.proposed_owner)] : []),
      ...(r.proposed_unit ? [change('Measured in', unit(r.current_unit, r.current_hours), unit(r.proposed_unit, r.proposed_hours))] : []),
    ];
    items.push({ key: `c${r.id}`, node: (
      <RequestCard who={r.requester ?? 'Someone'} askedAt={r.created_at} kind="Dates or owner" tone="blue" wants={what.length ? `To change ${what.join(' and ')}` : 'A change to this task'}
        subject={subjectOf(r.task_id, r.task_title, r.parent_title)} lines={changed} why={r.note} effect="the change is made on the task.">
        <ChangeRequestRow r={r} showTask={false} bare onDone={done} />
      </RequestCard>
    ) });
  });
  (times.data ?? []).forEach((r) => items.push({ key: `t${r.id}`, node: (
    <RequestCard who={r.requester?.full_name ?? 'Someone'} askedAt={r.created_at} kind="More time" tone="violet" wants={`${hm(r.minutes)} more time`}
      subject={subjectOf(r.task_id, r.task?.title ?? 'Task')} why={r.note} effect="the time is added to the task.">
      <DecisionBar needsReason run={(d, reason) => apiClient.tasks.decideTimeRequest(r.id, d, reason)} onDone={done} />
    </RequestCard>
  ) }));
  (actions.data ?? []).forEach((r: any) => {
    const ask = ACTION_ASK[r.action_type as keyof typeof ACTION_ASK] ?? ACTION_ASK.other;
    // a finish date request keeps its day inside the reason: show the day on its own line, and the person's words as the reason
    const finish = /finished_on=(\d{4}-\d{2}-\d{2})(?:\s*:\s*([\s\S]*))?/.exec(String(r.reason ?? ''));
    const lines = [
      ...(finish ? [{ label: 'Really done on', value: fmtYmd(finish[1]) }] : []),
      ...(r.keep_marks ? [{ label: 'Marks', value: 'Also asks to keep the marks' }] : []),
    ];
    items.push({ key: `a${r.id}`, node: (
      <RequestCard who={r.requester?.full_name ?? 'Someone'} askedAt={r.created_at} kind={ask.kind} tone={ask.tone} wants={ask.wants}
        subject={subjectOf(r.task_id, r.task?.title ?? 'Task')} lines={lines} why={finish ? finish[2] : r.reason} effect={ask.effect}>
        <DecisionBar needsReason={false} run={async (d, reason) => {
          let keep: boolean | undefined;
          if (d === 'approved' && (r.action_type === 'archive' || r.action_type === 'delete')) {
            const choice = await askRemoveTask({ title: r.action_type === 'delete' ? 'Approve deleting this task?' : 'Approve archiving this task?', message: `The task is removed as asked. ${r.keep_marks ? 'The person asked to keep their marks.' : 'The person did not ask to keep the marks.'}`, deleting: r.action_type === 'delete' });
            if (!choice) return;
            keep = choice === 'keep';
          }
          return apiClient.tasks.decideActionRequest(r.id, d, reason, keep);
        }} onDone={done} />
      </RequestCard>
    ) });
  });
  (marks.data ?? []).forEach((r) => items.push({ key: `m${r.id}`, node: (
    <RequestCard who={r.assignee?.full_name ?? 'Someone'} askedAt={r.marks_requested_at} kind="Marks" tone="amber" wants="Marks for this task"
      subject={subjectOf(r.id, r.title, r.parent_task && !r.parent_task.is_group ? r.parent_task.title : null)}
      lines={r.start_date || r.due_date ? [{ label: 'Dates', value: `${day(r.start_date)} to ${day(r.due_date)}` }] : []}
      whyLabel="Why it waits" why={r.marks_pending_reason === 'past_dates' ? 'Added for dates that are already over' : r.marks_pending_reason === 'under_plan' ? 'Finished in much less time than planned' : 'Finished with no work recorded on it'}
      effect="they get the marks by the usual rules.">
      <DecisionBar needsReason approveLabel="Give marks" declineLabel="No marks" run={(d, reason) => apiClient.tasks.decideMarks(r.id, { decision: d, note: reason })} onDone={done} />
    </RequestCard>
  ) }));
  (taskOvertime.data ?? []).forEach((r) => items.push({ key: `o${r.id}`, node: (
    <RequestCard who={r.requester_name ?? 'Someone'} askedAt={r.created_at} kind="Overtime" tone="teal" wants={`Overtime of ${hm(r.minutes)} to be counted`}
      subject={subjectOf(r.task_id, r.task_title)} lines={[{ label: 'Worked on', value: dayRange(r.day, r.end_day) }]} whyLabel="What they did" why={r.note} effect="marks are added for these hours.">
      <DecisionBar needsReason run={(d, reason) => apiClient.tasks.decideOvertime(r.id, d, reason)} onDone={done} />
    </RequestCard>
  ) }));
  (callChanges.data ?? []).forEach((r) => {
    const show = (key: string, v: unknown) => (key === 'call_date' ? day(String(v ?? '')) : key === 'duration_minutes' ? hm(Number(v ?? 0)) : String(v ?? '') || 'empty');
    const lines = Object.entries(r.proposed ?? {}).map(([key, to]) => ({
      label: CALL_FIELD[key] ?? key,
      value: <>{show(key, (r.current as unknown as Record<string, unknown>)?.[key])} <span aria-hidden>→</span> <strong>{show(key, to)}</strong></>,
    }));
    items.push({ key: `cc${r.id}`, node: (
      <RequestCard who={r.requester?.full_name ?? 'Someone'} askedAt={r.created_at} kind="Call change" tone="blue" wants="To change a customer call"
        subject={callOf(r.call_id, r.customer_name)} lines={lines} why={r.reason} effect="the call is changed.">
        <DecisionBar needsReason={false} run={(d, reason) => apiClient.calls.decideChange(r.id, d, reason)} onDone={done} />
      </RequestCard>
    ) });
  });
  (callOvertime.data ?? []).forEach((r) => items.push({ key: `co${r.id}`, node: (
    <RequestCard who={r.requester_name ?? 'Someone'} askedAt={r.created_at} kind="Call overtime" tone="teal" wants="Overtime for a customer call to be counted"
      subject={callOf(r.call_id, r.customer_name)} whyLabel="What they wrote" why={r.note} effect="the extra marks are added for this call.">
      <DecisionBar needsReason run={(d, reason) => apiClient.calls.decideOvertime(r.id, d, reason)} onDone={done} />
    </RequestCard>
  ) }));

  // Coming from the Monitor (/settings#requests): bring the list into view once it is drawn.
  const wantsList = location.hash === '#requests';
  useEffect(() => {
    if (!wantsList || loading) return;
    document.getElementById('requests')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [wantsList, loading, items.length]);

  if (items.length === 0) {
    if (!showEmpty || loading) return null;
    return (
      <section id="requests" className="neu-card flex flex-col items-center gap-2 py-10 text-center">
        <span className="tile tile-green !w-12 !h-12 !rounded-2xl"><CheckCircle2 className="w-6 h-6" /></span>
        <p className="text-base font-extrabold" style={{ color: 'var(--ink)' }}>No pending requests</p>
        <p className="text-xs" style={{ color: 'var(--ink-2)' }}>Nothing is waiting for your answer.</p>
      </section>
    );
  }
  return (
    <section id="requests" className="neu-card scroll-mt-4" style={{ borderLeft: '4px solid var(--solid-coral)' }}>
      <div className="mb-1 flex items-center gap-3">
        <Inbox className="h-5 w-5" style={{ color: 'var(--t-coral)' }} />
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Waiting for your answer</h2>
        <span className="inline-flex items-center justify-center rounded-full border-2 border-red-500 bg-white px-2 py-0.5 text-xs font-bold">{items.length}</span>
      </div>
      <p className="mb-4 text-xs" style={{ color: 'var(--text-muted)' }}>Each card says who is asking, what they want, on which task and why.</p>
      <div className="grid gap-3 xl:grid-cols-2 items-start">
        {items.map((i) => <div key={i.key} className="min-w-0">{i.node}</div>)}
      </div>
    </section>
  );
}
