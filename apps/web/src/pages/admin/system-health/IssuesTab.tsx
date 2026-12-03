import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { apiClient } from '../../../lib/api-client/client';
import { usePersistedState } from '../../../lib/utils/usePersisted';
import { FilterBar, QuickChips, SearchBox } from '../../../components/ui/FilterBar';
import { NeuSelect } from '../../../components/NeuSelect';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { Empty, Pill, SeverityPill, SOURCE_LABEL, StatusPill, shortRoute, timeAgo } from './shared';

const STATUS_CHIPS = [
  { key: 'open', label: 'Open' },
  { key: 'fixed', label: 'Fixed' },
  { key: 'ignored', label: 'Ignored' },
  { key: 'all', label: 'All' },
] as const;

export function IssuesTab({ openIssue }: { openIssue: (id: string) => void }) {
  const [status, setStatus] = usePersistedState<string>('sh.issues.status', 'open');
  const [severity, setSeverity] = usePersistedState<string>('sh.issues.severity', 'all');
  const [source, setSource] = usePersistedState<string>('sh.issues.source', 'all');
  const [days, setDays] = usePersistedState<string>('sh.issues.days', '');
  const [q, setQ] = usePersistedState<string>('sh.issues.q', '');
  const [page, setPage] = usePersistedState<number>('sh.issues.page', 1);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['system-health', 'issues', status, severity, source, days, q, page],
    queryFn: () => apiClient.systemHealth.issues({ status, severity, source, days: days || undefined, q: q || undefined, page: String(page) }),
    placeholderData: (prev) => prev,
    refetchInterval: 60_000,
  });

  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const filtered = status !== 'open' || severity !== 'all' || source !== 'all' || !!days || !!q;

  return (
    <div className="space-y-4">
      <FilterBar>
        <SearchBox value={q} onChange={reset(setQ)} placeholder="Search problems" />
        <QuickChips label="Status" options={STATUS_CHIPS.map((c) => ({ key: c.key, label: c.label }))} value={status} onChange={(v) => reset(setStatus)(v || 'open')} allowOff={false} />
        <NeuSelect compact value={severity} onChange={reset(setSeverity)} options={[{ value: 'all', label: 'Any seriousness' }, { value: 'critical', label: 'Critical' }, { value: 'high', label: 'High' }, { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' }]} />
        <NeuSelect compact value={source} onChange={reset(setSource)} options={[{ value: 'all', label: 'Any kind' }, ...Object.entries(SOURCE_LABEL).map(([value, label]) => ({ value, label }))]} />
        <NeuSelect compact value={days} onChange={reset(setDays)} options={[{ value: '', label: 'Any time' }, { value: '1', label: 'Last day' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }]} />
        {filtered && (
          <button type="button" className="btn-ghost !min-h-0 !py-1.5 !px-3 !text-xs" onClick={() => { setStatus('open'); setSeverity('all'); setSource('all'); setDays(''); setQ(''); setPage(1); }}>Clear filters</button>
        )}
      </FilterBar>

      {isLoading ? (
        <ContentLoader />
      ) : !data || data.issues.length === 0 ? (
        <div className="neu-card"><Empty icon={<ShieldCheck className="h-6 w-6" />} title={filtered ? 'No issue matches these filters' : 'Nothing to fix'} text={filtered ? 'Clear the filters to see everything.' : 'When something goes wrong, even for a moment, it is recorded here with an explanation.'} /></div>
      ) : (
        <>
          <p className="text-xs" style={{ color: 'var(--ink-3)' }} aria-live="polite">{data.total} issue{data.total === 1 ? '' : 's'}{isFetching ? ' - updating' : ''}. Most serious first.</p>
          <ul className="m-0 list-none space-y-2.5 p-0">
            {data.issues.map((i) => (
              <li key={i.id}>
                <button type="button" onClick={() => openIssue(i.id)} className="neu-card !p-4 w-full text-left transition-shadow hover:shadow-md" style={i.status === 'fixed' || i.status === 'ignored' ? { opacity: 0.8 } : undefined}>
                  <span className="flex flex-wrap items-center gap-2">
                    <SeverityPill severity={i.severity} />
                    <StatusPill status={i.status} />
                    <Pill tone="blue">{SOURCE_LABEL[i.source] ?? i.source}</Pill>
                    {i.regressed && <Pill tone="coral">Came back</Pill>}
                  </span>
                  <span className="mt-2 block text-sm font-bold break-words" style={{ color: 'var(--ink)' }}>{i.title}</span>
                  {i.ai_summary && <span className="mt-1 block text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>{i.ai_summary}</span>}
                  <span className="mt-2 block text-[11px]" style={{ color: 'var(--ink-3)' }}>
                    {i.route ? `${shortRoute(i.route)} - ` : ''}{i.occurrences.toLocaleString('en-IN')} time{i.occurrences === 1 ? '' : 's'} - {i.users_affected} {i.users_affected === 1 ? 'person' : 'people'} - last {timeAgo(i.last_seen_at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {data.total > data.page_size && (
            <div className="flex items-center justify-center gap-3 pt-1">
              <button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <span className="text-xs" style={{ color: 'var(--ink-2)' }}>Page {data.page} of {Math.ceil(data.total / data.page_size)}</span>
              <button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs" disabled={page >= Math.ceil(data.total / data.page_size)} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
