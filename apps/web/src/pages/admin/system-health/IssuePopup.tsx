import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardCopy, FileCode2, Sparkles, Wand2 } from 'lucide-react';
import { apiClient } from '../../../lib/api-client/client';
import { Popup } from '../../../components/ui/Popup';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { Avatar } from '../../../components/ui/Avatar';
import { Pill, SeverityPill, SOURCE_HINT, SOURCE_LABEL, STATUS, StatusPill, TrendBars, dateTime, dayCaption, shortRoute, timeAgo } from './shared';

const STATUS_ORDER = ['new', 'investigating', 'fixed', 'ignored'] as const;
const STATUS_HELP: Record<string, string> = {
  new: 'Nobody has looked at it yet.',
  investigating: 'Someone is working on it.',
  fixed: 'It is fixed. If it happens again it is reopened and you are told.',
  ignored: 'It is not a problem worth acting on. It is still counted but never alerts.',
};

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl px-3 py-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
      <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>{label}</p>
      <p className="text-sm font-bold tabular-nums" style={{ color: 'var(--ink)' }}>{value}</p>
    </div>
  );
}

function Block({ title, children, tone }: { title: string; children: React.ReactNode; tone?: 'brand' }) {
  return (
    <div className="rounded-xl p-3.5" style={tone === 'brand' ? { background: 'var(--brand-soft)', border: '1px solid var(--brand-line)' } : { border: '1px solid var(--line)' }}>
      <p className="mb-1 text-[11px] font-extrabold uppercase tracking-wide" style={{ color: tone === 'brand' ? 'var(--brand-ink)' : 'var(--ink-3)' }}>{title}</p>
      <div className="text-sm leading-relaxed" style={{ color: 'var(--ink)' }}>{children}</div>
    </div>
  );
}

/** One issue in full: what it means (in plain words), how often and to whom, what the AI thinks, the technical evidence, and what to do about it. */
export function IssuePopup({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['system-health', 'issue', id], queryFn: () => apiClient.systemHealth.issue(id) });
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['system-health'] });
  };
  const status = useMutation({ mutationFn: (s: string) => apiClient.systemHealth.setStatus(id, s, note.trim() || undefined), onSuccess: () => { setNote(''); refresh(); } });
  const analyse = useMutation({ mutationFn: () => apiClient.systemHealth.analyse(id), onSuccess: refresh });

  const copy = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.fix_prompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      /* the text is also shown below, so it can be copied by hand */
    }
  };

  const i = data?.issue;
  return (
    <Popup wide title={i?.title ?? 'Issue'} subtitle={i ? `${SOURCE_LABEL[i.source] ?? i.source}${i.route ? ` - ${shortRoute(i.route)}` : ''}` : undefined} onClose={onClose} icon={<Wand2 className="h-4 w-4" />}>
      {isLoading && <ContentLoader compact />}
      {error && <p className="text-sm" style={{ color: 'var(--coral)' }}>Could not load this issue: {error instanceof Error ? error.message : 'unknown error'}.</p>}
      {data && i && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <SeverityPill severity={i.severity} />
            <StatusPill status={i.status} />
            <Pill tone="blue" title={SOURCE_HINT[i.source]}>{SOURCE_LABEL[i.source] ?? i.source}</Pill>
            {i.regressed && <Pill tone="coral" title="It was marked fixed and then happened again.">Came back after a fix</Pill>}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Fact label="Times" value={i.occurrences.toLocaleString('en-IN')} />
            <Fact label="People" value={String(i.users_affected)} />
            <Fact label="First seen" value={dateTime(i.first_seen_at)} />
            <Fact label="Last seen" value={timeAgo(i.last_seen_at)} />
          </div>

          <Block title="What this means" tone="brand">
            {i.ai_summary ? (
              <>
                <p className="m-0">{i.ai_summary}</p>
                {i.ai_impact && <p className="mt-2 mb-0 text-xs" style={{ color: 'var(--ink-2)' }}><strong>Who is affected:</strong> {i.ai_impact}</p>}
              </>
            ) : (
              <p className="m-0" style={{ color: 'var(--ink-2)' }}>{i.ai_error ? `The AI could not explain this one (${i.ai_error}).` : 'Not explained yet.'}</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs gap-1.5" disabled={analyse.isPending || data.analysis_budget.left <= 0} onClick={() => analyse.mutate()}>
                <Sparkles className="h-3.5 w-3.5" /> {analyse.isPending ? 'Explaining...' : i.ai_summary ? 'Explain again' : 'Explain this now'}
              </button>
              <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>{data.analysis_budget.used} of {data.analysis_budget.limit} explanations used today{i.ai_analyzed_at ? ` - last explained ${timeAgo(i.ai_analyzed_at)}` : ''}</span>
            </div>
            {analyse.error && <p className="mt-2 mb-0 text-xs" style={{ color: 'var(--coral)' }}>{analyse.error instanceof Error ? analyse.error.message : 'Could not explain it.'}</p>}
          </Block>

          {i.ai_cause && <Block title={`Likely cause${i.ai_confidence ? ` (${i.ai_confidence} confidence)` : ''}`}>{i.ai_cause}</Block>}
          {i.ai_suggestion && <Block title="Suggested fix">{i.ai_suggestion}</Block>}
          {i.ai_files && i.ai_files.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <FileCode2 className="h-4 w-4" style={{ color: 'var(--ink-3)' }} />
              {i.ai_files.map((f) => <Pill key={f} tone="violet">{f}</Pill>)}
            </div>
          )}

          <Block title="Last 14 days">
            {data.per_day.length === 0 ? (
              <p className="m-0 text-xs" style={{ color: 'var(--ink-3)' }}>No occurrences kept for this period.</p>
            ) : (
              <TrendBars label="Occurrences per day" height={72} data={data.per_day.map((d) => ({ key: d.day, value: d.count, caption: dayCaption(d.day) }))} />
            )}
          </Block>

          <Block title={`Who and where (the latest ${data.events.length})`}>
            <ul className="m-0 list-none space-y-2 p-0">
              {data.events.map((e) => (
                <li key={e.id} className="flex items-start gap-2.5 text-xs">
                  {e.user ? <Avatar name={e.user.full_name} src={e.user.avatar_url} size={26} /> : <span className="h-[26px] w-[26px] shrink-0 rounded-full" style={{ background: 'var(--surface-3)' }} aria-hidden />}
                  <div className="min-w-0 flex-1">
                    <p className="m-0 font-semibold" style={{ color: 'var(--ink)' }}>{e.user?.full_name ?? 'No signed-in person'}{e.role_name ? <span className="font-normal" style={{ color: 'var(--ink-3)' }}> - {e.role_name}</span> : null}</p>
                    <p className="m-0 break-words" style={{ color: 'var(--ink-2)' }}>
                      {dateTime(e.occurred_at)}{e.page ? ` - on ${e.page}` : ''}{e.status_code ? ` - status ${e.status_code}` : ''}{e.duration_ms ? ` - took ${Math.round(e.duration_ms / 100) / 10} s` : ''}
                    </p>
                    {e.request_id && <p className="m-0 font-mono text-[10px]" style={{ color: 'var(--ink-3)' }}>request {e.request_id}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </Block>

          <details className="rounded-xl p-3.5" style={{ border: '1px solid var(--line)' }}>
            <summary className="cursor-pointer text-[11px] font-extrabold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Technical details</summary>
            <div className="mt-3 space-y-3">
              {data.events[0]?.message && <p className="m-0 break-words font-mono text-xs" style={{ color: 'var(--ink-2)' }}>{data.events[0].message}</p>}
              {Array.isArray((data.events[0]?.context as { last_actions?: string[] } | null)?.last_actions) && (
                <div>
                  <p className="mb-1 text-[11px] font-bold" style={{ color: 'var(--ink-3)' }}>What the person did just before</p>
                  <ol className="m-0 list-decimal space-y-0.5 pl-5 text-xs" style={{ color: 'var(--ink-2)' }}>
                    {((data.events[0].context as { last_actions: string[] }).last_actions).map((a, n) => <li key={n}>{a}</li>)}
                  </ol>
                </div>
              )}
              {i.sample_stack && <pre className="m-0 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg p-3 text-[11px]" style={{ background: 'var(--surface-2)', color: 'var(--ink-2)' }}>{i.sample_stack}</pre>}
              <p className="m-0 text-[11px]" style={{ color: 'var(--ink-3)' }}>Release {i.release ?? 'unknown'}. Secrets, emails and long numbers are removed before anything is stored.</p>
            </div>
          </details>

          <Block title="What to do">
            <p className="mb-2 mt-0 text-xs" style={{ color: 'var(--ink-2)' }}>Set where this issue stands. {STATUS_HELP[i.status]}</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Issue status">
              {STATUS_ORDER.map((s) => (
                <button key={s} type="button" disabled={status.isPending} aria-pressed={i.status === s} className={`pill ${i.status === s ? 'active' : ''}`} onClick={() => status.mutate(s)}>{STATUS[s].label}</button>
              ))}
            </div>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Add a note with the next status change (optional)" className="mt-2.5 w-full rounded-full px-4 py-2 text-xs" style={{ background: 'var(--surface)', border: '1px solid var(--line-strong)', color: 'var(--ink)' }} aria-label="Note" />
            {i.status_note && <p className="mb-0 mt-2 text-[11px]" style={{ color: 'var(--ink-3)' }}>Last note: {i.status_note}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-primary !min-h-0 !py-2 !px-4 !text-xs gap-1.5" onClick={copy}>
                {copied ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy fix instructions'}
              </button>
              <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>The error, evidence and analysis in one message.</span>
            </div>
          </Block>
        </>
      )}
    </Popup>
  );
}
