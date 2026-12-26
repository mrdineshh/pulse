import { NeuDatePicker } from '../../components/NeuDatePicker';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { BannerActions, FilterBox, Find, Pager, Pick, Tbl } from '../../components/ui/AdminKit';
import type { ActivityItem } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { pageName, resultText, signInHow, whatHappened } from './accessLogText';

const LABELS: Record<string, string> = {
  role_assigned: 'Role added',
  role_removed: 'Role removed',
  department_added: 'Department added',
  department_removed: 'Department removed',
  primary_department_changed: 'Primary department changed',
  head_set: 'Made head of department',
  head_removed: 'Head of department removed',
  permission_override: 'Permission changed',
  permission_override_cleared: 'Permission reset',
  access_grant_added: 'Extra access given',
  access_grant_removed: 'Extra access removed',
  access_suspended: 'Access suspended',
  access_restored: 'Access restored',
  manager_changed: 'Manager changed',
  deactivated: 'Deactivated',
  reactivated: 'Reactivated',
};

/** The exact date and time, to the second, on the organisation's clock. */
const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });

type Kind = 'click' | 'page' | 'api' | 'auth' | 'history';
const KINDS: { key: Kind; label: string }[] = [
  { key: 'click', label: 'Clicks' },
  { key: 'page', label: 'Pages' },
  { key: 'api', label: 'Changes saved' },
  { key: 'auth', label: 'Sign-ins' },
  { key: 'history', label: 'Work records' },
];
const KIND_NAME: Record<Kind, string> = { click: 'Click', page: 'Page opened', api: 'Change saved', auth: 'Sign-in', history: 'Work record' };
const ALL_KINDS: Kind[] = ['click', 'page', 'api', 'auth', 'history'];

/** What a recorded event of the work itself means, in plain words (task events, requests, decisions, calls ...). */
const HISTORY_TEXT: Record<string, string> = {
  created: 'Created the task', status_changed: 'Changed the status', field_updated: 'Edited the task', commented: 'Added a comment', time_logged: 'Time was logged', time_log_updated: 'Changed a time entry',
  time_log_deleted: 'Deleted a time entry', clocked_in: 'Clocked in', clocked_out: 'Clocked out', auto_paused: 'The work clock was paused at the end of the day', estimate_submitted: 'Set the estimate',
  reassigned: 'Changed the owner', archived: 'Archived the task', unarchived: 'Brought the task back', attachment_added: 'Added an attachment', collaborators_invited: 'Invited a collaborator', group_members_added: 'Added people to a group project', group_member_removed: 'Took someone off a group project',
  outcome_adjusted: 'Adjusted the finish date', converted_to_call: 'Turned the task into a call', finish_date_claimed: 'Said when the work was really finished', time_requested: 'Asked for time to be added',
  time_request_decided: 'Decided a request for time', overtime_requested: 'Asked for overtime to be counted', overtime_decided: 'Decided an overtime request', reopened: 'Reopened the task', due_soon_notified: 'Due-soon reminder sent', due_today_nudged: 'Due-today reminder sent', overdue_escalated: 'Overdue reminder sent',
  overdue_reminded: 'Overdue reminder sent', clock_in_reminded: 'Clock-in reminder sent', clock_out_reminded: 'Clock-out reminder sent', call_logged: 'Logged a customer call', marks_requested: 'Marks were sent to the manager to decide',
  marks_decision: 'Decided the marks', review_decision: 'Decided on work sent for review', request_backdate: 'Asked to add work from before the allowed window', decision_backdate: 'Decided a back-dated request',
  request_time: 'Asked for time to be added', decision_time: 'Decided a request for time', request_archive: 'Asked to archive a task', decision_archive: 'Decided a request to archive', request_delete: 'Asked to delete a task',
  decision_delete: 'Decided a request to delete', request_convert_to_call: 'Asked to turn a task into a call', decision_convert_to_call: 'Decided a request to turn a task into a call',
  request_subtask_change: 'Asked for a change to a subtask', decision_subtask_change: 'Decided a change to a subtask', request_call_change: 'Asked to change a call', decision_call_change: 'Decided a change to a call',
};
function historyText(action: string, detail: Record<string, unknown> | null): string {
  if (action.startsWith('access_')) return `Access change: ${action.slice(7).replace(/_/g, ' ')}`;
  const base = HISTORY_TEXT[action] ?? action.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const d = detail ?? {};
  if (action === 'field_updated' && Array.isArray(d.fields)) return `${base} (${(d.fields as string[]).map((f) => f.replace(/_/g, ' ')).join(', ')})`;
  if (typeof d.decision === 'string') return `${base}: ${d.decision}`;
  return base;
}
type Preset = 'hour' | 'today' | '7d' | '30d' | 'all' | 'custom';
const PRESETS: { key: Preset; label: string }[] = [
  { key: 'hour', label: 'Last hour' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'all', label: 'All time' },
];
const PAGE_SIZE = 10;

function rangeOf(preset: Preset, from: string, to: string): { from?: string; to?: string } {
  const now = Date.now();
  if (preset === 'hour') return { from: new Date(now - 3_600_000).toISOString() };
  if (preset === 'today') {
    // midnight on the organisation's clock
    const ist = new Date(now + 330 * 60_000);
    return { from: new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000).toISOString() };
  }
  if (preset === '7d') return { from: new Date(now - 7 * 86_400_000).toISOString() };
  if (preset === '30d') return { from: new Date(now - 30 * 86_400_000).toISOString() };
  // whole days on the organisation's clock; an earlier saved value may still carry a time
  if (preset === 'custom') return { from: from ? new Date(`${from.slice(0, 10)}T00:00:00+05:30`).toISOString() : undefined, to: to ? new Date(`${to.slice(0, 10)}T23:59:59.999+05:30`).toISOString() : undefined };
  return {};
}

function csvCell(v: unknown) {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Admin: everything people did in Pulse with the exact time (clicks, pages, changes, sign-ins), and who changed whose access. */
export function AccessLogAdminPage() {
  const [tab, setTab] = useState<'activity' | 'access'>('activity');
  return (
    <div className="stack">
      <div className="seg" role="group" aria-label="View">
        <button type="button" aria-pressed={tab === 'activity'} onClick={() => setTab('activity')}>Activity</button>
        <button type="button" aria-pressed={tab === 'access'} onClick={() => setTab('access')}>Roles and access</button>
      </div>
      {tab === 'activity' ? <ActivityLog /> : <AccessChanges />}
    </div>
  );
}

function ActivityLog() {
  const [user, setUser] = usePersistedState('audit.user', '');
  const [kinds, setKinds] = usePersistedState<Kind[]>('audit.kinds', ALL_KINDS);
  const [preset, setPreset] = usePersistedState<Preset>('audit.preset', '7d');
  const [from, setFrom] = usePersistedState('audit.from', '');
  const [to, setTo] = usePersistedState('audit.to', '');
  const [q, setQ] = usePersistedState('audit.q', '');
  const [path, setPath] = usePersistedState('audit.path', '');
  const [errorsOnly, setErrorsOnly] = usePersistedState('audit.errorsOnly', false);
  const [page, setPage] = useState(1);

  const range = useMemo(() => rangeOf(preset, from, to), [preset, from, to]);
  const params = { user_id: user || undefined, kind: kinds.length < ALL_KINDS.length ? kinds.join(',') || 'none' : undefined, ...range, q: q || undefined, path: path || undefined, errors_only: errorsOnly, page, limit: PAGE_SIZE };
  const { data, isLoading, isFetching } = useQuery({ queryKey: ['audit-activity', params], queryFn: () => apiClient.audit.list(params), refetchInterval: preset === 'hour' || preset === 'today' ? 30_000 : false });
  const { data: people } = useQuery({ queryKey: ['audit-people'], queryFn: () => apiClient.audit.people() });

  const activeCount = (user ? 1 : 0) + (kinds.length < ALL_KINDS.length ? 1 : 0) + (preset !== '7d' ? 1 : 0) + (path ? 1 : 0) + (errorsOnly ? 1 : 0) + (q ? 1 : 0);
  const reset = () => { setUser(''); setKinds(ALL_KINDS); setPreset('7d'); setFrom(''); setTo(''); setQ(''); setPath(''); setErrorsOnly(false); setPage(1); };
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const toggleKind = (k: Kind) => { setKinds(kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k]); setPage(1); };

  async function exportCsv() {
    const rows: ActivityItem[] = [];
    for (let p = 1; p <= 10; p++) {
      const res = await apiClient.audit.list({ ...params, page: p, limit: 500 });
      rows.push(...res.items);
      if (rows.length >= res.total) break;
    }
    const head = ['Date and time (IST)', 'Person', 'Type', 'What happened', 'Page', 'Method', 'Result', 'Milliseconds', 'IP'];
    const lines = [head.join(','), ...rows.map((r) => [stamp(r.occurred_at), r.user_name ?? '', r.kind, r.kind === 'history' ? `${historyText(r.action, r.detail)}${r.target ? ' - ' + r.target : ''}` : whatHappened(r), r.kind === 'history' ? (r.path ?? '') : `${pageName(r.path)}${r.path ? ' (' + r.path + ')' : ''}`, r.method ?? '', r.status ?? '', r.duration_ms ?? '', r.ip ?? ''].map(csvCell).join(','))];
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `pulse-activity-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const what = (r: ActivityItem) => (r.kind === 'history' ? historyText(r.action, r.detail) : whatHappened(r));

  return (
    <>
      <BannerActions>
        <button type="button" className="btn" onClick={exportCsv}><Download className="i w-4 h-4" />Export CSV</button>
      </BannerActions>
      <div className="row">
        <div className="seg" role="group" aria-label="Period">
          {PRESETS.map((p) => <button key={p.key} type="button" aria-pressed={preset === p.key} onClick={() => { setPreset(p.key); setPage(1); }}>{p.label}</button>)}
        </div>
        <div className="seg" role="group" aria-label="What">
          {KINDS.map((k) => <button key={k.key} type="button" aria-pressed={kinds.includes(k.key)} onClick={() => toggleKind(k.key)}>{k.label}</button>)}
        </div>
      </div>

      <FilterBox>
        <Find value={q} onChange={change(setQ)} placeholder="Search the history" />
        <Pick value={user} onChange={change(setUser)} label="Everyone" options={(people ?? []).map((p) => [p.user_id, `${p.name} (${p.events})`])} />
        <label className="range">Page contains<input className="field" value={path} onChange={(e) => change(setPath)(e.target.value)} placeholder="/scorecard" /></label>
        <span className="dates">
          <span className="range">From<NeuDatePicker value={from.slice(0, 10)} max={to.slice(0, 10) || undefined} placeholder="Any day" onChange={(v) => { setFrom(v); setPreset(v || to ? 'custom' : '7d'); setPage(1); }} /></span>
          <span className="range">To<NeuDatePicker value={to.slice(0, 10)} min={from.slice(0, 10) || undefined} placeholder="Any day" onChange={(v) => { setTo(v); setPreset(v || from ? 'custom' : '7d'); setPage(1); }} /></span>
        </span>
        <Pick value={errorsOnly ? '1' : ''} onChange={(v) => change(setErrorsOnly)(v === '1')} label="Every result" options={[['1', 'Only things that failed']]} />
        {activeCount > 0 && <button type="button" className="btn" onClick={reset}>Clear all</button>}
      </FilterBox>

      <p className="small muted">{isFetching ? 'Updating…' : `${(data?.total ?? 0).toLocaleString('en-IN')} events match`}</p>
      {isLoading ? <ContentLoader compact /> : (
        <Tbl<ActivityItem>
          rows={data?.items ?? []}
          rowKey={(r) => String(r.id)}
          none="Nothing matches these filters. Activity is recorded from now on."
          cols={[
            { label: 'What happened', v: (r) => what(r), cell: (r) => <><b>{what(r)}</b>{r.kind === 'history' && r.target && <div className="small muted">{r.target}</div>}{r.kind === 'auth' && signInHow(r.detail) && <div className="small muted">{signInHow(r.detail)}</div>}</> },
            { label: 'Date and time', v: (r) => r.occurred_at, cell: (r) => stamp(r.occurred_at) },
            { label: 'Person', v: (r) => r.user_name, cell: (r) => r.user_name ?? (r.kind === 'history' ? 'Pulse (automatic)' : 'Not signed in') },
            { label: 'Kind', v: (r) => KIND_NAME[r.kind] ?? r.kind, cell: (r) => <span className="chip">{KIND_NAME[r.kind] ?? r.kind}</span> },
            { label: 'On which page', v: (r) => r.path, cell: (r) => r.kind === 'history' ? (r.path ?? '') : (
              <>{r.kind === 'api' ? 'Sent from the app' : pageName(r.path) || (r.kind === 'auth' ? 'Sign-in page' : '')}{r.path && r.path !== '/' && <div className="small muted" style={{ wordBreak: 'break-all' }}>{r.path}</div>}</>
            ) },
            { label: 'Result', v: (r) => r.status, cell: (r) => { const res = resultText(r.status); return res ? <><span className={`chip ${res.ok ? 'green' : 'warn'}`}>{res.text}</span>{r.duration_ms !== null && <div className="small muted">{r.duration_ms < 1000 ? `${r.duration_ms} ms` : `${(r.duration_ms / 1000).toFixed(1)} s`}</div>}</> : null; } },
          ]}
        />
      )}
      <Pager page={page} size={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} />
    </>
  );
}

function AccessChanges() {
  const { data, isLoading } = useQuery({ queryKey: ['access-log'], queryFn: () => apiClient.accessLog.list() });
  const [q, setQ] = usePersistedState('audit.accessQ', '');
  const rows = (data ?? []).filter((r) => {
    const t = q.trim().toLowerCase();
    return !t || [r.actor_name, r.target_name, r.detail, LABELS[r.action] ?? r.action].some((v) => (v ?? '').toLowerCase().includes(t));
  });
  return (
    <>
      <FilterBox>
        <Find value={q} onChange={setQ} placeholder="Search by person or change" />
        {q && <button type="button" className="btn" onClick={() => setQ('')}>Clear all</button>}
      </FilterBox>
      {isLoading ? <ContentLoader compact /> : (
        <Tbl<(typeof rows)[number]>
          rows={rows}
          rowKey={(r) => String(r.id)}
          size={PAGE_SIZE}
          none="No changes recorded yet. New changes appear here from now on."
          cols={[
            { label: 'Date and time', v: (r) => r.created_at, cell: (r) => stamp(r.created_at) },
            { label: 'Person', v: (r) => r.target_name, cell: (r) => r.target_name ?? 'Deleted user' },
            { label: 'Change', v: (r) => LABELS[r.action] ?? r.action, cell: (r) => <><b>{LABELS[r.action] ?? r.action}</b><div className="small muted">{r.detail}</div></> },
            { label: 'Done by', v: (r) => r.actor_name, cell: (r) => r.actor_name ?? 'System' },
          ]}
        />
      )}
    </>
  );
}
