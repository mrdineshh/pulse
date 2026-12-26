import { markConfirmed } from '../../../components/ConfirmHost';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Plus, Sparkles, Trash2, X, Zap } from 'lucide-react';
import { FilterBox, Find, Pager, Tbl } from '../../../components/ui/AdminKit';
import { Popup } from '../../../components/ui/Popup';
import { Tiles, type Figure } from '../../../components/ui/Tiles';
import { apiClient } from '../../../lib/api-client/client';
import { usePersistedState } from '../../../lib/utils/usePersisted';
import { Avatar } from '../../../components/ui/Avatar';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { Section, dateTime } from './shared';
import type { AssistantLogItem, EntityAliasRow } from '@taskapp/api-client';

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

/** Search for the department or person a name should point at. */
function TargetPicker({ kind, picked, onPick }: { kind: 'department' | 'person'; picked: { id: string; label: string } | null; onPick: (t: { id: string; label: string } | null) => void }) {
  const [q, setQ] = useState('');
  const { data } = useQuery({ queryKey: ['system-health', 'targets', kind, q], queryFn: () => apiClient.systemHealth.aliasTargets(kind, q), placeholderData: (p) => p });
  if (picked) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-full px-4 py-2 text-xs" style={{ background: 'var(--brand-soft)', border: '1px solid var(--brand-line)', color: 'var(--brand-ink)' }}>
        <span className="font-bold">{picked.label}</span>
        <button type="button" onClick={() => onPick(null)} aria-label="Choose a different target"><X className="h-3.5 w-3.5" /></button>
      </div>
    );
  }
  return (
    <div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === 'department' ? 'Search departments' : 'Search people'} className="w-full rounded-full px-4 py-2 text-xs" style={{ background: 'var(--surface)', border: '1px solid var(--line-strong)', color: 'var(--ink)' }} aria-label="Search" />
      <ul className="m-0 mt-1.5 max-h-40 list-none overflow-y-auto rounded-xl p-1" style={{ border: '1px solid var(--line)' }}>
        {(data ?? []).length === 0 && <li className="px-3 py-2 text-xs" style={{ color: 'var(--ink-3)' }}>Nothing matches.</li>}
        {(data ?? []).map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => onPick({ id: t.id, label: t.label })} className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs hover:bg-[var(--surface-2)]" style={{ color: 'var(--ink)' }}>
              {kind === 'person' && <Avatar name={t.label} src={t.avatar_url ?? null} size={20} />}
              <span className="font-semibold">{t.label}</span>
              {t.sublabel && <span style={{ color: 'var(--ink-3)' }}>{t.sublabel}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Teach the assistant a name: "ps" means GCP-Pre-sales. Checked before saving: a sensible name and a target that exists. */
function TeachForm({ missId, initialAlias = '', onDone }: { missId?: string; initialAlias?: string; onDone: (message: string) => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<'department' | 'person'>('department');
  const [alias, setAlias] = useState(initialAlias);
  const [target, setTarget] = useState<{ id: string; label: string } | null>(null);
  const clean = alias.trim();
  const problem = clean.length < 2 ? 'Type the name people use (at least 2 letters).' : clean.length > 60 ? 'That name is too long.' : !target ? `Choose the ${kind} it means.` : null;
  const save = useMutation({
    mutationFn: async () => (missId ? apiClient.systemHealth.teach(missId, kind, clean, target!.id) : apiClient.systemHealth.addAlias(kind, clean, target!.id)),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['system-health'] });
      const closed = (r as { closed?: number }).closed;
      onDone(missId && typeof closed === 'number' ? `Taught: "${clean}" means ${target!.label}. ${closed} similar question${closed === 1 ? '' : 's'} closed.` : `Taught: "${clean}" means ${target!.label}.`);
    },
  });
  return (
    <div className="space-y-2.5 rounded-xl p-3.5" style={{ border: '1px solid var(--line)', background: 'var(--surface-2)' }}>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="What the name means">
        {(['department', 'person'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} className={`pill ${kind === k ? 'active' : ''}`} onClick={() => { setKind(k); setTarget(null); }}>{k === 'department' ? 'A department' : 'A person'}</button>
        ))}
      </div>
      <label className="block text-[11px] font-bold" style={{ color: 'var(--ink-3)' }}>When someone types
        <input value={alias} onChange={(e) => setAlias(e.target.value)} maxLength={60} placeholder="for example: ps" className="mt-1 w-full rounded-full px-4 py-2 text-xs font-normal" style={{ background: 'var(--surface)', border: '1px solid var(--line-strong)', color: 'var(--ink)' }} />
      </label>
      <p className="m-0 text-[11px] font-bold" style={{ color: 'var(--ink-3)' }}>the assistant should understand</p>
      <TargetPicker kind={kind} picked={target} onPick={setTarget} />
      {save.error && <p className="m-0 text-xs" style={{ color: 'var(--coral)' }}>{errText(save.error)}</p>}
      <div className="flex items-center gap-3">
        <button type="button" className="btn primary small" disabled={!!problem || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving...' : 'Teach the assistant'}</button>
        {problem && <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>{problem}</span>}
      </div>
    </div>
  );
}

const OUTCOME_TONE: Record<string, 'green' | 'blue' | 'amber' | 'coral'> = {
  answered: 'green', declined_access: 'blue', declined_action: 'blue', off_topic: 'blue', not_found: 'amber', declined_gap: 'amber', clarify: 'amber', error: 'coral', slow: 'amber',
};
const REVIEW_LABEL: Record<string, string> = { open: 'To review', taught: 'Taught', left: 'Left as it is', fixed: 'Fixed' };
const TRACE_STATUS: Record<string, string> = { denied: 'no access', not_found: 'nothing found', bad_request: 'not valid', error: 'failed' };

function LogQuestion({ m }: { m: AssistantLogItem }) {
  return (
    <>
      <details>
        <summary><b>{m.question}</b></summary>
        <p className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{m.answer}</p>
        {m.trace.length > 0 && (
          <ul className="small" style={{ listStyle: 'none', padding: 0 }}>
            {m.trace.map((t, n) => (
              <li key={n}><span style={{ color: t.ok ? 'var(--green)' : t.status === 'denied' ? 'var(--brand)' : 'var(--coral)' }}>{t.ok ? 'worked' : TRACE_STATUS[t.status ?? 'error'] ?? 'failed'}</span> <span className="muted">{t.name} {t.note}</span></li>
            ))}
          </ul>
        )}
        <p className="small muted">{m.duration_ms != null ? `${Math.round(m.duration_ms / 100) / 10} s` : 'time unknown'}</p>
      </details>
      {m.reason && <div className="small muted"><b>Why: </b>{m.reason}</div>}
      {m.review_note && <div className="small" style={{ color: 'var(--green)' }}>{m.review_note}</div>}
    </>
  );
}

function LogActions({ m, notify }: { m: AssistantLogItem; notify: (t: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['system-health'] });
  const teach = useMutation({
    mutationFn: (s: AssistantLogItem['suggestions'][number]) => apiClient.systemHealth.teach(m.id, s.kind, s.phrase, s.id),
    onSuccess: (r, s) => { setOpen(false); refresh(); notify(`Taught: "${s.phrase}" means ${s.label}. ${r.closed} similar question${r.closed === 1 ? '' : 's'} closed.`); },
  });
  const review = useMutation({ mutationFn: (r: 'left' | 'fixed' | 'open') => apiClient.systemHealth.reviewAnswer(m.id, r), onSuccess: refresh });
  if (!m.flagged) return null;
  if (m.review !== 'open') {
    return (
      <span className="row">
        <span className="chip green">{REVIEW_LABEL[m.review] ?? m.review}</span>
        {m.review !== 'taught' && m.review !== 'none' && <button type="button" className="btn small" disabled={review.isPending} onClick={() => review.mutate('open')}>Reopen</button>}
      </span>
    );
  }
  return (
    <span className="row">
      <button type="button" className="btn small" onClick={() => setOpen(true)}>Teach the assistant</button>
      <button type="button" className="btn small" disabled={review.isPending} onClick={() => review.mutate('fixed')} title="It has been fixed in the app">Mark fixed</button>
      <button type="button" className="btn small" disabled={review.isPending} onClick={() => review.mutate('left')} title="The answer was right, or not worth changing">Leave as it is</button>
      {open && (
        <Popup title="Teach the assistant" subtitle={m.question} onClose={() => setOpen(false)}>
          {m.suggestions.length > 0 && (
            <>
              <p className="small muted">It may have meant (one click teaches it)</p>
              <div className="row">
                {m.suggestions.map((s) => <button key={`${s.kind}${s.id}`} type="button" className="chip" disabled={teach.isPending} onClick={() => teach.mutate(s)}>"{s.phrase}" means {s.label}</button>)}
              </div>
            </>
          )}
          {teach.error && <p className="small" style={{ color: 'var(--coral)' }}>{errText(teach.error)}</p>}
          <TeachForm missId={m.id} onDone={(t) => { setOpen(false); notify(t); }} />
        </Popup>
      )}
    </span>
  );
}

const FILTERS = [
  { key: 'to_fix', label: 'To fix' },
  { key: 'declined', label: 'All declined' },
  { key: 'answered', label: 'Answered' },
  { key: 'all', label: 'Everything' },
] as const;

export function AssistantTab() {
  const qc = useQueryClient();
  const [filter, setFilter] = usePersistedState<string>('sh.assistant.filter', 'to_fix');
  const [outcome, setOutcome] = usePersistedState<string>('sh.assistant.outcome', 'all');
  const [review, setReview] = usePersistedState<string>('sh.assistant.review', 'open');
  const [days, setDays] = usePersistedState<string>('sh.assistant.days', '7');
  const [q, setQ] = usePersistedState<string>('sh.assistant.q', '');
  const [page, setPage] = usePersistedState<number>('sh.assistant.page', 1);
  const [msg, setMsg] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<EntityAliasRow | null>(null);

  const effective = outcome !== 'all' ? outcome : filter;
  const usesReview = filter === 'to_fix' && outcome === 'all';
  const summary = useQuery({ queryKey: ['system-health', 'assistant-summary', days], queryFn: () => apiClient.systemHealth.assistantSummary(Number(days)), refetchInterval: 60_000 });
  const log = useQuery({
    queryKey: ['system-health', 'assistant-log', effective, usesReview ? review : 'all', days, q, page],
    queryFn: () => apiClient.systemHealth.assistantLog({ outcome: effective, review: usesReview ? review : undefined, days, q: q || undefined, page: String(page) }),
    placeholderData: (p) => p,
    refetchInterval: 60_000,
  });
  const aliases = useQuery({ queryKey: ['system-health', 'aliases'], queryFn: () => apiClient.systemHealth.aliases() });
  const remove = useMutation({ mutationFn: (id: string) => apiClient.systemHealth.removeAlias(id), onSuccess: () => { setRemoving(null); void qc.invalidateQueries({ queryKey: ['system-health'] }); } });
  const reset = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };
  const sm = summary.data;
  const ai = useQuery({ queryKey: ['system-health', 'ai-usage'], queryFn: () => apiClient.systemHealth.aiUsage(), refetchInterval: 5 * 60_000 });

  const figures: Figure[] = [
    { label: 'Questions', value: sm?.total ?? 0, note: `${sm?.people ?? 0} ${sm?.people === 1 ? 'person' : 'people'}, ${days} days`, color: 'brand', icon: Sparkles },
    { label: 'Answered', value: sm?.answered ?? 0, note: `${sm?.average_seconds ?? 0} s each`, color: 'green', icon: Check },
    { label: 'Need a look', value: sm?.needs_a_look ?? 0, note: `${sm?.open_to_review ?? 0} to review`, color: 'amber', icon: AlertTriangle },
    { label: 'AI cost', value: ai.data ? `₹${Math.round(ai.data.total.cost_inr)}` : '–', note: ai.data ? `about ₹${Math.round(ai.data.projected_month_inr)} this month` : 'this month', color: 'violet', icon: Zap },
  ];

  return (
    <div className="stack">
      <p className="small muted">Every question to the assistant is logged here.</p>
      {msg && (
        <p role="status" className="row"><span className="chip green">{msg}</span><button type="button" className="btn small" onClick={() => setMsg(null)} aria-label="Dismiss message"><X className="i w-4 h-4" /></button></p>
      )}
      <Tiles figures={figures} plain />

      <FilterBox>
        <Find value={q} onChange={reset(setQ)} placeholder="Search questions and reasons" />
        <select className="field" aria-label="Show" value={filter} onChange={(e) => { setFilter(e.target.value); setOutcome('all'); setPage(1); }}>
          {FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
        <select className="field" aria-label="Result" value={outcome} onChange={(e) => reset(setOutcome)(e.target.value)}>
          <option value="all">Any result</option>
          {(sm?.by_outcome ?? []).map((o) => <option key={o.outcome} value={o.outcome}>{o.label} ({o.count})</option>)}
        </select>
        {usesReview && (
          <select className="field" aria-label="Review state" value={review} onChange={(e) => reset(setReview)(e.target.value)}>
            <option value="open">Still to review</option><option value="left">Left as it is</option><option value="taught">Taught</option><option value="fixed">Fixed</option><option value="all">Any review state</option>
          </select>
        )}
        <select className="field" aria-label="Period" value={days} onChange={(e) => reset(setDays)(e.target.value)}>
          <option value="1">Last day</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
        </select>
      </FilterBox>

      <Section title="The log" hint={log.data ? `${log.data.total} entr${log.data.total === 1 ? 'y' : 'ies'}, newest first.` : undefined}>
        {log.isLoading ? <ContentLoader /> : (
          <>
            <Tbl<AssistantLogItem>
              rows={log.data?.items ?? []}
              rowKey={(m) => String(m.id)}
              none={usesReview && review === 'open' ? 'Nothing to review.' : 'Every question put to the assistant appears here, with how it went.'}
              cols={[
                { label: 'Question', v: (m) => m.question, cell: (m) => <LogQuestion m={m} /> },
                { label: 'Person', v: (m) => m.user?.full_name, cell: (m) => <>{m.user?.full_name ?? 'Someone'}<div className="small muted">{m.role_name}</div></> },
                { label: 'Result', v: (m) => m.outcome_label, cell: (m) => <span className={`chip ${OUTCOME_TONE[m.outcome] === 'green' ? 'green' : OUTCOME_TONE[m.outcome] === 'blue' ? '' : 'warn'}`}>{m.outcome_label}</span> },
                { label: 'When', v: (m) => m.created_at, cell: (m) => dateTime(m.created_at) },
                { label: '', cell: (m) => <LogActions m={m} notify={setMsg} /> },
              ]}
            />
            {log.data && <Pager page={page} size={log.data.page_size} total={log.data.total} onPage={setPage} />}
          </>
        )}
      </Section>

      <Section title="Names the assistant has been taught" hint="Checked before any guessing. Changes apply within a minute."
        right={<button type="button" className="btn small" onClick={() => setAdding(true)}><Plus className="i w-4 h-4" />Add a name</button>}>
        {adding && <Popup title="Add a name" onClose={() => setAdding(false)}><TeachForm onDone={(t) => { setAdding(false); setMsg(t); }} /></Popup>}
        {aliases.isLoading ? <ContentLoader compact /> : (
          <Tbl<EntityAliasRow>
            rows={aliases.data ?? []}
            rowKey={(a) => String(a.id)}
            size={10}
            none={'None yet. Teach it only the names it cannot guess, like short forms.'}
            cols={[
              { label: 'Name people type', v: (a) => a.alias, cell: (a) => <b>"{a.alias}"</b> },
              { label: 'Means', v: (a) => a.target_label, cell: (a) => <>{a.target_label} <span className="chip">{a.kind === 'department' ? 'Department' : 'Person'}</span></> },
              { label: 'Added', v: (a) => a.created_at, cell: (a) => <>{dateTime(a.created_at)}<div className="small muted">{a.created_by}</div></> },
              { label: '', cell: (a) => <button type="button" className="btn small danger" onClick={() => setRemoving(a)} aria-label={`Remove ${a.alias}`}><Trash2 className="i w-4 h-4" />Remove</button> },
            ]}
          />
        )}
      </Section>

      {removing && <ConfirmDialog variant="danger" title="Remove this name?" message={`The assistant will stop reading "${removing.alias}" as ${removing.target_label}.`} confirmLabel={remove.isPending ? 'Removing...' : 'Remove'} onConfirm={() => { markConfirmed(); remove.mutate(removing.id); }} onCancel={() => setRemoving(null)} />}
    </div>
  );
}
