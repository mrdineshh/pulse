import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { apiClient } from '../../../lib/api-client/client';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { CheckIcon, Section, timeAgo } from './shared';

/** Every self-check with what it proves, its result and how long it took, so a pass is something you can see, not just trust. */
export function ChecksTab() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['system-health', 'checks'], queryFn: () => apiClient.systemHealth.checks(), refetchInterval: 60_000 });
  const run = useMutation({ mutationFn: () => apiClient.systemHealth.runChecks(), onSuccess: () => void qc.invalidateQueries({ queryKey: ['system-health'] }) });
  const latest = run.data ?? data?.latest ?? null;
  const fails = latest?.results.filter((r) => r.status === 'fail').length ?? 0;
  const warns = latest?.results.filter((r) => r.status === 'warn').length ?? 0;

  return (
    <div className="space-y-5">
      <Section
        title="Latest run"
        hint={latest ? `Last run ${timeAgo(latest.started_at)}. They run by themselves every 15 minutes.` : 'The first run happens a few seconds after every update.'}
        right={<button type="button" className="btn-primary !min-h-0 !py-2 !px-4 !text-xs gap-1.5" disabled={run.isPending} onClick={() => run.mutate()}><Play className="h-3.5 w-3.5" /> {run.isPending ? 'Running...' : 'Run checks now'}</button>}
      >
        {run.error && <p className="mb-3 mt-0 text-xs" style={{ color: 'var(--coral)' }}>{run.error instanceof Error ? run.error.message : 'Could not run the checks.'}</p>}
        {isLoading ? (
          <ContentLoader />
        ) : !latest ? (
          <p className="m-0 text-xs" style={{ color: 'var(--ink-3)' }}>No run yet. Press Run checks now.</p>
        ) : (
          <>
            <p className="mb-3 mt-0 text-sm font-bold" style={{ color: fails ? 'var(--coral)' : warns ? 'var(--amber)' : 'var(--green)' }}>
              {fails ? `${fails} check${fails === 1 ? '' : 's'} failing` : warns ? `All working, ${warns} warning${warns === 1 ? '' : 's'}` : 'All checks pass'}
            </p>
            <ul className="m-0 list-none divide-y p-0" style={{ borderColor: 'var(--line)' }}>
              {latest.results.map((c) => (
                <li key={c.key} className="flex items-start gap-3 py-3" style={{ borderColor: 'var(--line)' }}>
                  <CheckIcon status={c.status} className="mt-0.5 h-5 w-5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="m-0 text-sm font-bold" style={{ color: 'var(--ink)' }}>{c.label}</p>
                    <p className="m-0 text-xs" style={{ color: c.status === 'fail' ? 'var(--coral)' : 'var(--ink-3)' }} title={c.proves}>{c.detail}</p>
                  </div>
                  <span className="shrink-0 text-[11px] tabular-nums" style={{ color: 'var(--ink-3)' }}>{c.ms} ms</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>
    </div>
  );
}
