import { markConfirmed } from '../../../components/ConfirmHost';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenCheck, Check, MessageSquare, ShieldCheck, Trash2, Users, Wrench, X } from 'lucide-react';
import { apiClient } from '../../../lib/api-client/client';
import { usePersistedState } from '../../../lib/utils/usePersisted';
import { QuickChips, SearchBox } from '../../../components/ui/FilterBar';
import { NeuSelect } from '../../../components/NeuSelect';
import { StatTile } from '../../../components/ui/StatTile';
import { Avatar } from '../../../components/ui/Avatar';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { Empty, Pill, Section, dateTime } from './shared';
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
        <button type="button" className="btn-primary !min-h-0 !py-2 !px-4 !text-xs" disabled={!!problem || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving...' : 'Teach the assistant'}</button>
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

function LogCard({ m, notify }: { m: AssistantLogItem; notify: (t: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['system-health'] });
  const teach = useMutation({
    mutationFn: (s: AssistantLogItem['suggestions'][number]) => apiClient.systemHealth.teach(m.id, s.kind, s.phrase, s.id),
    onSuccess: (r, s) => { refresh(); notify(`Taught: "${s.phrase}" means ${s.label}. ${r.closed} similar question${r.closed === 1 ? '' : 's'} closed.`); },
  });
  const review = useMutation({ mutationFn: (r: 'left' | 'fixed' | 'open') => apiClient.systemHealth.reviewAnswer(m.id, r), onSuccess: refresh });
  const decided = m.review !== 'open' && m.review !== 'none';
  return (
    <li className="neu-card !p-4 space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={OUTCOME_TONE[m.outcome] ?? 'blue'}>{m.outcome_label}</Pill>
        {m.flagged && <Pill tone={decided ? 'green' : 'amber'}>{REVIEW_LABEL[m.review] ?? m.review}</Pill>}
        <span className="ml-auto flex items-center gap-2 text-[11px]" style={{ color: 'var(--ink-3)' }}>
          {m.user && <Avatar name={m.user.full_name} src={m.user.avatar_url} size={20} />}
          {m.user?.full_name ?? 'Someone'}{m.role_name ? ` (${m.role_name})` : ''} - {dateTime(m.created_at)}
        </span>
      </div>
      <p className="m-0 text-sm font-bold break-words" style={{ color: 'var(--ink)' }}>{m.question}</p>
      {m.reason && (
        <p className="m-0 rounded-xl px-3 py-2 text-xs leading-relaxed" style={{ background: m.flagged ? 'var(--amber-soft)' : 'var(--surface-2)', border: `1px solid ${m.flagged ? 'var(--amber-line)' : 'var(--line)'}`, color: 'var(--ink)' }}>
          <strong>Why: </strong>{m.reason}
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-[11px] font-bold" style={{ color: 'var(--ink-3)' }}>
          The answer and the lookups behind it ({m.trace.length} lookup{m.trace.length === 1 ? '' : 's'}, {m.duration_ms != null ? `${Math.round(m.duration_ms / 100) / 10} s` : 'time unknown'})
        </summary>
        <p className="mb-2 mt-1.5 whitespace-pre-wrap break-words text-xs" style={{ color: 'var(--ink-2)' }}>{m.answer}</p>
        {m.trace.length > 0 && (
          <ul className="m-0 list-none space-y-1 p-0 text-[11px]" style={{ color: 'var(--ink-2)' }}>
            {m.trace.map((t, n) => (
              <li key={n} className="flex flex-wrap gap-2">
                <span style={{ color: t.ok ? 'var(--green)' : t.status === 'denied' ? 'var(--brand)' : 'var(--coral)' }}>{t.ok ? 'worked' : TRACE_STATUS[t.status ?? 'error'] ?? 'failed'}</span>
                <span className="font-mono">{t.name}</span>
                {t.note && <span className="break-words" style={{ color: 'var(--ink-3)' }}>{t.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </details>
      {m.review_note && <p className="m-0 text-xs" style={{ color: 'var(--green)' }}>{m.review_note}</p>}
      {m.flagged && m.review === 'open' && (
        <>
          {m.suggestions.length > 0 && (
            <div>
              <p className="mb-1.5 mt-0 text-[11px] font-bold" style={{ color: 'var(--ink-3)' }}>It may have meant (one click teaches it)</p>
              <div className="flex flex-wrap gap-1.5">
                {m.suggestions.map((s) => (
                  <button key={`${s.kind}${s.id}`} type="button" disabled={teach.isPending} onClick={() => teach.mutate(s)} className="chip chip-blue !px-3 !py-1 !text-xs !font-bold cursor-pointer gap-1.5 inline-flex items-center">
                    <Check className="h-3 w-3" /> "{s.phrase}" means {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {teach.error && <p className="m-0 text-xs" style={{ color: 'var(--coral)' }}>{errText(teach.error)}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs" onClick={() => setOpen((v) => !v)}>{open ? 'Close' : 'Teach a different name'}</button>
            <button type="button" className="btn-ghost !min-h-0 !py-1.5 !px-3 !text-xs" disabled={review.isPending} onClick={() => review.mutate('left')} title="The answer was right, or not worth changing">Leave as it is</button>
            <button type="button" className="btn-ghost !min-h-0 !py-1.5 !px-3 !text-xs" disabled={review.isPending} onClick={() => review.mutate('fixed')} title="It has been fixed in the app">Mark fixed</button>
          </div>
          {open && <TeachForm missId={m.id} onDone={(t) => { setOpen(false); notify(t); }} />}
        </>
      )}
      {m.flagged && decided && m.review !== 'taught' && (
        <button type="button" className="btn-ghost !min-h-0 !py-1.5 !px-3 !text-xs" disabled={review.isPending} onClick={() => review.mutate('open')}>Reopen</button>
      )}
    </li>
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

  return (
    <div className="space-y-5">
      <div className="rounded-2xl px-5 py-4 text-xs leading-relaxed" style={{ background: 'var(--brand-soft)', border: '1px solid var(--brand-line)', color: 'var(--brand-ink)' }}>
        <strong>Every question to the assistant is logged here.</strong>
      </div>
      {msg && (
        <p role="status" className="m-0 flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs font-semibold" style={{ background: 'var(--green-soft)', border: '1px solid var(--green-line)', color: 'var(--ink)' }}>
          <span>{msg}</span><button type="button" onClick={() => setMsg(null)} aria-label="Dismiss message"><X className="h-3.5 w-3.5" /></button>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-xs" style={{ color: 'var(--ink-3)' }}>{sm ? `${sm.people} ${sm.people === 1 ? 'person' : 'people'} asked; an answer took ${sm.average_seconds} seconds on average.` : ''}</p>
        <NeuSelect compact value={days} onChange={reset(setDays)} options={[{ value: '1', label: 'Last day' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }]} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile icon={<MessageSquare className="h-5 w-5" />} label="Questions" value={String(sm?.total ?? 0)} color="blue" />
        <StatTile icon={<ShieldCheck className="h-5 w-5" />} label="Answered" value={String(sm?.answered ?? 0)} color="green" />
        <StatTile icon={<Users className="h-5 w-5" />} label="Declined, rightly" value={String(sm?.declined_by_design ?? 0)} sub="No access, only reads, not Pulse" color="violet" />
        <StatTile icon={<Wrench className="h-5 w-5" />} label="Could be better" value={String(sm?.needs_a_look ?? 0)} sub={`${sm?.open_to_review ?? 0} still to review`} color={sm?.needs_a_look ? 'amber' : 'green'} />
      </div>

      <Section title="The log" hint={log.data ? `${log.data.total} entr${log.data.total === 1 ? 'y' : 'ies'}, newest first.` : undefined} right={<SearchBox value={q} onChange={reset(setQ)} placeholder="Search questions and reasons" />}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <QuickChips label="Show" allowOff={false} value={outcome === 'all' ? filter : ''} onChange={(v) => { setFilter(v || 'to_fix'); setOutcome('all'); setPage(1); }} options={FILTERS.map((f) => ({ key: f.key, label: f.label }))} />
          <NeuSelect compact value={outcome} onChange={reset(setOutcome)} options={[{ value: 'all', label: 'Any result' }, ...(sm?.by_outcome ?? []).map((o) => ({ value: o.outcome, label: `${o.label} (${o.count})` }))]} />
          {usesReview && (
            <NeuSelect compact value={review} onChange={reset(setReview)} options={[{ value: 'open', label: 'Still to review' }, { value: 'left', label: 'Left as it is' }, { value: 'taught', label: 'Taught' }, { value: 'fixed', label: 'Fixed' }, { value: 'all', label: 'Any review state' }]} />
          )}
        </div>
        {log.isLoading ? (
          <ContentLoader />
        ) : !log.data || log.data.items.length === 0 ? (
          <Empty icon={<BookOpenCheck className="h-6 w-6" />} title={usesReview && review === 'open' ? 'Nothing to review' : 'Nothing here'} text="Every question put to the assistant appears here, with how it went." />
        ) : (
          <>
            <ul className="m-0 list-none space-y-3 p-0">{log.data.items.map((m) => <LogCard key={m.id} m={m} notify={setMsg} />)}</ul>
            {log.data.total > log.data.page_size && (
              <div className="flex items-center justify-center gap-3 pt-4">
                <button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                <span className="text-xs" style={{ color: 'var(--ink-2)' }}>Page {log.data.page} of {Math.ceil(log.data.total / log.data.page_size)}</span>
                <button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs" disabled={page >= Math.ceil(log.data.total / log.data.page_size)} onClick={() => setPage(page + 1)}>Next</button>
              </div>
            )}
          </>
        )}
      </Section>

      <Section title="Names the assistant has been taught" hint="Checked before any guessing. Changes apply within a minute."
        right={<button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs" onClick={() => setAdding((v) => !v)}>{adding ? 'Close' : 'Add a name'}</button>}>
        {adding && <div className="mb-4"><TeachForm onDone={(t) => { setAdding(false); setMsg(t); }} /></div>}
        {aliases.isLoading ? (
          <ContentLoader compact />
        ) : !aliases.data || aliases.data.length === 0 ? (
          <p className="m-0 text-xs" style={{ color: 'var(--ink-3)' }}>None yet. The assistant already copes with typing mistakes, hyphens, spaces and the word "team"; teach it only the names it cannot guess, like short forms.</p>
        ) : (
          <ul className="m-0 list-none divide-y p-0" style={{ borderColor: 'var(--line)' }}>
            {aliases.data.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 py-2.5 text-xs" style={{ borderColor: 'var(--line)' }}>
                <Pill tone={a.kind === 'department' ? 'violet' : 'blue'}>{a.kind === 'department' ? 'Department' : 'Person'}</Pill>
                <span className="font-bold" style={{ color: 'var(--ink)' }}>"{a.alias}"</span>
                <span style={{ color: 'var(--ink-3)' }}>means</span>
                <span className="font-bold" style={{ color: 'var(--ink)' }}>{a.target_label}</span>
                <span className="ml-auto" style={{ color: 'var(--ink-3)' }}>{a.created_by ? `by ${a.created_by} - ` : ''}{dateTime(a.created_at)}</span>
                <button type="button" className="btn-ghost !min-h-0 !p-1.5" onClick={() => setRemoving(a)} aria-label={`Remove ${a.alias}`}><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {removing && <ConfirmDialog variant="danger" title="Remove this name?" message={`The assistant will stop reading "${removing.alias}" as ${removing.target_label}.`} confirmLabel={remove.isPending ? 'Removing...' : 'Remove'} onConfirm={() => { markConfirmed(); remove.mutate(removing.id); }} onCancel={() => setRemoving(null)} />}
    </div>
  );
}
