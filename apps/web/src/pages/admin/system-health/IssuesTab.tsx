import { useQuery } from '@tanstack/react-query';
import { FilterBox, Find, Pager, Pick, Tbl } from '../../../components/ui/AdminKit';
import { apiClient } from '../../../lib/api-client/client';
import { usePersistedState } from '../../../lib/utils/usePersisted';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { SEVERITY_RANK, SeverityPill, SOURCE_LABEL, StatusPill, shortRoute, timeAgo } from './shared';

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
    <div className="stack">
      <FilterBox>
        <Find value={q} onChange={reset(setQ)} placeholder="Search issues" />
        <select className="field" aria-label="State" value={status} onChange={(e) => reset(setStatus)(e.target.value)}>
          <option value="open">Open</option><option value="fixed">Fixed</option><option value="ignored">Ignored</option><option value="all">All states</option>
        </select>
        <select className="field" aria-label="Seriousness" value={severity} onChange={(e) => reset(setSeverity)(e.target.value)}>
          <option value="all">Any seriousness</option><option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </select>
        <select className="field" aria-label="Kind" value={source} onChange={(e) => reset(setSource)(e.target.value)}>
          <option value="all">Any kind</option>
          {Object.entries(SOURCE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <Pick value={days} onChange={reset(setDays)} label="Any time" options={[['1', 'Last day'], ['7', 'Last 7 days'], ['30', 'Last 30 days']]} />
        {filtered && <button type="button" className="btn" onClick={() => { setStatus('open'); setSeverity('all'); setSource('all'); setDays(''); setQ(''); setPage(1); }}>Clear all</button>}
      </FilterBox>

      {isLoading ? <ContentLoader /> : (
        <>
          <p className="small muted" aria-live="polite">{data?.total ?? 0} issue{data?.total === 1 ? '' : 's'}{isFetching ? ' - updating' : ''}. Most serious first.</p>
          <Tbl<NonNullable<typeof data>['issues'][number]>
            rows={data?.issues ?? []}
            rowKey={(i) => i.id}
            dim={(i) => i.status === 'fixed' || i.status === 'ignored'}
            none={filtered ? 'No issue matches.' : 'Nothing to fix. When something goes wrong it is recorded here with an explanation.'}
            cols={[
              { label: 'Issue', v: (i) => i.title, cell: (i) => <><button type="button" className="name" style={{ padding: 0, textAlign: 'left' }} onClick={() => openIssue(i.id)}>{i.title}</button><div className="small muted">{SOURCE_LABEL[i.source] ?? i.source}{i.route ? ` · ${shortRoute(i.route)}` : ''}{i.regressed ? ' · came back' : ''}</div></> },
              { label: 'Severity', v: (i) => SEVERITY_RANK[i.severity], cell: (i) => <SeverityPill severity={i.severity} /> },
              { label: 'State', v: (i) => i.status, cell: (i) => <StatusPill status={i.status} /> },
              { label: 'Times', v: (i) => i.occurrences, cell: (i) => <>{i.occurrences.toLocaleString('en-IN')}<div className="small muted">{i.users_affected} {i.users_affected === 1 ? 'person' : 'people'}</div></> },
              { label: 'Last seen', v: (i) => i.last_seen_at, cell: (i) => timeAgo(i.last_seen_at) },
            ]}
          />
          {data && <Pager page={page} size={data.page_size} total={data.total} onPage={setPage} />}
        </>
      )}
    </div>
  );
}
