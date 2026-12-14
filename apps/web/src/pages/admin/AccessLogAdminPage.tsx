import { NeuDateTimePicker } from '../../components/NeuDatePicker';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, MousePointerClick, ShieldCheck } from 'lucide-react';
import type { ActivityItem } from '@taskapp/api-client';
import { apiClient } from '../../lib/api-client/client';
import { NeuSelect } from '../../components/NeuSelect';
import { FilterBar, QuickChips, SearchBox } from '../../components/ui/FilterBar';
import { FilterField, FilterMenu } from '../../components/ui/FilterMenu';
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
const KIND_STYLE: Record<Kind, { label: string; color: string }> = {
  click: { label: 'Click', color: 'var(--t-blue)' },
  page: { label: 'Page opened', color: 'var(--t-violet)' },
  api: { label: 'Change saved', color: 'var(--t-amber)' },
  auth: { label: 'Sign-in', color: 'var(--t-green)' },
  history: { label: 'Work record', color: 'var(--t-coral)' },
};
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
const PAGE_SIZE = 100;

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
  if (preset === 'custom') return { from: from ? new Date(from).toISOString() : undefined, to: to ? new Date(to).toISOString() : undefined };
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-3">
        <div className="pill-tabs">
          <button type="button" className={`pill ${tab === 'activity' ? 'active' : ''}`} onClick={() => setTab('activity')}><MousePointerClick className="mr-1 inline h-3.5 w-3.5" /> Activity</button>
          <button type="button" className={`pill ${tab === 'access' ? 'active' : ''}`} onClick={() => setTab('access')}><ShieldCheck className="mr-1 inline h-3.5 w-3.5" /> Roles and access</button>
        </div>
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
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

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

  return (
    <div className="space-y-3">
      <FilterBar>
        <SearchBox value={q} onChange={change(setQ)} placeholder="Search the history…" />
        <QuickChips label="Period" allowOff={false} options={PRESETS} value={preset === 'custom' ? '' : preset} onChange={(k) => { if (k) { setPreset(k as Preset); setPage(1); } }} />
        <span className="flex-1" />
        <span className="phone-hide text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>{isFetching ? 'Updating…' : `${(data?.total ?? 0).toLocaleString('en-IN')} events`}</span>
        <button type="button" className="phone-hide btn-neu !py-2 !px-3 gap-1.5 text-xs font-bold" onClick={exportCsv}><Download className="h-3.5 w-3.5" /> Export</button>
        <FilterMenu activeCount={activeCount} onReset={reset} align="right">
          <button type="button" className="btn-neu gap-1.5 text-xs font-bold md:hidden" onClick={exportCsv}><Download className="h-3.5 w-3.5" /> Export these events</button>
          <FilterField label="Person">
            <NeuSelect value={user} onChange={change(setUser)} options={[{ value: '', label: 'Everyone' }, ...(people ?? []).map((p) => ({ value: p.user_id, label: `${p.name} (${p.events})` }))]} style={{ width: '100%' }} />
          </FilterField>
          <FilterField label="What">
            <div className="flex flex-wrap gap-1.5">
              {KINDS.map((k) => (
                <button key={k.key} type="button" aria-pressed={kinds.includes(k.key)} onClick={() => toggleKind(k.key)} className={`pill !py-1 !px-3 !text-xs ${kinds.includes(k.key) ? 'active' : ''}`}>{k.label}</button>
              ))}
            </div>
          </FilterField>
          <FilterField label="Page contains">
            <input className="neu-input w-full" value={path} onChange={(e) => change(setPath)(e.target.value)} placeholder="e.g. /scorecard or /tasks" />
          </FilterField>
          <FilterField label="From (exact)">
            <NeuDateTimePicker value={from} onChange={(v) => { setFrom(v); setPreset('custom'); setPage(1); }} />
          </FilterField>
          <FilterField label="To (exact)">
            <NeuDateTimePicker value={to} onChange={(v) => { setTo(v); setPreset('custom'); setPage(1); }} />
          </FilterField>
          <label className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            <input type="checkbox" checked={errorsOnly} onChange={(e) => change(setErrorsOnly)(e.target.checked)} /> Only things that failed
          </label>
        </FilterMenu>
      </FilterBar>

      <div className="neu-card !p-0 overflow-x-auto">
        <table className="m-log w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>
              <th className="px-4 py-3">Date and time</th>
              <th className="px-4 py-3">Person</th>
              <th className="px-4 py-3">Kind</th>
              <th className="px-4 py-3">What happened</th>
              <th className="px-4 py-3">On which page</th>
              <th className="px-4 py-3">Result</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={6}><ContentLoader compact /></td></tr>}
            {!isLoading && (data?.items.length ?? 0) === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center" style={{ color: 'var(--text-faint)' }}>Nothing matches these filters. Activity is recorded from now on.</td></tr>}
            {data?.items.map((r) => {
              const k = KIND_STYLE[r.kind] ?? { label: r.kind, color: 'var(--ink-3)' };
                            return (
                <tr key={r.id} className="border-t align-top" style={{ borderColor: 'var(--line)' }}>
                  <td className="px-4 py-2 whitespace-nowrap tabular-nums" style={{ color: 'var(--text-muted)' }} title={r.occurred_at}>{stamp(r.occurred_at)}</td>
                  <td className="px-4 py-2 font-semibold whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>{r.user_name ?? (r.kind === 'history' ? 'Pulse (automatic)' : 'Not signed in')}</td>
                  <td className="px-4 py-2"><span className="badge whitespace-nowrap" style={{ background: `color-mix(in srgb, ${k.color} 14%, var(--surface))`, color: k.color }}>{k.label}</span></td>
                  <td className="px-4 py-3" style={{ color: 'var(--text-primary)' }}>
                    <span className="font-semibold">{r.kind === 'history' ? historyText(r.action, r.detail) : whatHappened(r)}</span>
                    {r.kind === 'auth' && signInHow(r.detail) && <span style={{ color: 'var(--text-muted)' }}> {signInHow(r.detail)}</span>}
                    {r.kind === 'history' && r.target && <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{r.target}</span>}
                  </td>
                  <td className="px-4 py-3 text-sm" style={{ color: 'var(--text-primary)' }}>
                    {r.kind === 'history' ? <span style={{ color: 'var(--text-muted)' }}>{r.path ?? ''}</span> : (
                      <>
                        <span className="font-semibold">{r.kind === 'api' ? 'Sent from the app' : pageName(r.path) || (r.kind === 'auth' ? 'Sign-in page' : '')}</span>
                        {r.path && r.path !== '/' && <span className="phone-hide block text-xs break-all" style={{ color: 'var(--text-muted)' }}>{r.path}</span>}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-sm font-semibold">
                    {(() => {
                      const res = resultText(r.status);
                      return res ? (
                        <>
                          <span style={{ color: res.ok ? 'var(--t-green)' : 'var(--t-coral)' }}>{res.text}</span>
                          {r.duration_ms !== null && <span className="block text-xs font-normal" style={{ color: 'var(--text-muted)' }}>took {r.duration_ms < 1000 ? `${r.duration_ms} ms` : `${(r.duration_ms / 1000).toFixed(1)} s`}</span>}
                        </>
                      ) : null;
                    })()}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
        <span>Page {page} of {totalPages}</span>
        <div className="flex gap-2">
          <button type="button" className="btn-neu !py-1.5 !px-3" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <button type="button" className="btn-neu !py-1.5 !px-3" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </div>
    </div>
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
    <div className="space-y-3">
      <FilterBar>
        <SearchBox value={q} onChange={setQ} placeholder="Search by person or change…" />
        <span className="flex-1" />
        {q && <button type="button" className="btn-ghost !py-2 !px-3 text-xs font-bold" onClick={() => setQ('')}>Clear all</button>}
      </FilterBar>
      <div className="neu-card !p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>
              <th className="px-4 py-3">Date and time</th>
              <th className="px-4 py-3">Person</th>
              <th className="px-4 py-3">Change</th>
              <th className="px-4 py-3">Done by</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={4}><ContentLoader compact /></td></tr>}
            {!isLoading && rows.length === 0 && <tr><td colSpan={4} className="px-4 py-6 text-center" style={{ color: 'var(--text-faint)' }}>No changes recorded yet. New changes appear here from now on.</td></tr>}
            {rows.map((r) => (
              <tr key={r.id} className="border-t" style={{ borderColor: 'var(--line)' }}>
                <td className="px-4 py-2.5 whitespace-nowrap tabular-nums" style={{ color: 'var(--text-muted)' }}>{stamp(r.created_at)}</td>
                <td className="px-4 py-2.5 font-semibold" style={{ color: 'var(--text-primary)' }}>{r.target_name ?? 'Deleted user'}</td>
                <td className="px-4 py-2.5"><span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{LABELS[r.action] ?? r.action}</span>{r.detail && <span style={{ color: 'var(--text-muted)' }}> — {r.detail}</span>}</td>
                <td className="px-4 py-2.5" style={{ color: 'var(--text-muted)' }}>{r.actor_name ?? 'System'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
