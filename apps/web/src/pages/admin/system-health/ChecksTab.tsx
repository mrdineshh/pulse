import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { apiClient } from '../../../lib/api-client/client';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { Section, timeAgo } from './shared';
import { Tbl } from '../../../components/ui/AdminKit';

/** Every self-check with what it proves, its result and how long it took, so a pass is something you can see, not just trust. */
export function ChecksTab() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['system-health', 'checks'], queryFn: () => apiClient.systemHealth.checks(), refetchInterval: 60_000 });
  const run = useMutation({ mutationFn: () => apiClient.systemHealth.runChecks(), onSuccess: () => void qc.invalidateQueries({ queryKey: ['system-health'] }) });
  const latest = run.data ?? data?.latest ?? null;

  if (isLoading) return <ContentLoader />;
  return (
    <div className="stack">
      <Section
        title={latest ? `Last run ${timeAgo(latest.started_at)}` : 'Self-checks'}
        hint="They run by themselves every 15 minutes."
        right={<button type="button" className="btn small" disabled={run.isPending} onClick={() => run.mutate()}><Play className="i w-4 h-4" />{run.isPending ? 'Running...' : 'Run now'}</button>}
      >
        {run.error && <p className="small" style={{ color: 'var(--coral)' }}>{run.error instanceof Error ? run.error.message : 'Could not run the checks.'}</p>}
        <Tbl<NonNullable<typeof latest>['results'][number]>
          rows={latest?.results ?? []}
          rowKey={(c) => c.key}
          none="No check has run."
          cols={[
            { label: 'Check', v: (c) => c.label, cell: (c) => <b title={c.proves}>{c.label}</b> },
            { label: 'Result', v: (c) => c.status, cell: (c) => <span className={`chip ${c.status === 'pass' ? 'green' : c.status === 'warn' ? 'warn' : 'coral'}`}>{c.status === 'pass' ? 'Passed' : c.status === 'warn' ? 'Warning' : 'Failed'}</span> },
            { label: 'Detail', v: (c) => c.detail, cell: (c) => c.detail },
            { label: 'Took', v: (c) => c.ms, cell: (c) => `${c.ms} ms` },
          ]}
        />
      </Section>
      {data?.history && data.history.length > 0 && (
        <Section title="Earlier runs">
          <Tbl<any>
            rows={data.history}
            rowKey={(r) => String(r.id ?? r.started_at)}
            size={10}
            cols={[
              { label: 'When', v: (r) => r.started_at, cell: (r) => timeAgo(r.started_at) },
              { label: 'Result', v: (r) => (r.ok ? 'Passed' : 'Failed'), cell: (r) => <span className={`chip ${r.ok ? 'green' : 'warn'}`}>{r.ok ? 'Passed' : 'Failed'}</span> },
              { label: 'Started by', v: (r) => r.trigger, cell: (r) => String(r.trigger ?? '') },
              { label: 'Took', v: (r) => r.duration_ms, cell: (r) => `${Math.round((r.duration_ms ?? 0) / 100) / 10} s` },
            ]}
          />
        </Section>
      )}
    </div>
  );
}
