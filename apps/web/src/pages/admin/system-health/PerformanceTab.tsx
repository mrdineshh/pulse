import { useQuery } from '@tanstack/react-query';
import { Gauge } from 'lucide-react';
import { apiClient } from '../../../lib/api-client/client';
import { usePersistedState } from '../../../lib/utils/usePersisted';
import { QuickChips } from '../../../components/ui/FilterBar';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { StatTile } from '../../../components/ui/StatTile';
import { Empty, Section, TrendBars, shortRoute } from './shared';
import type { SystemPerformance } from '@taskapp/api-client';

type Row = SystemPerformance['slowest'][number];

function RouteTable({ rows, empty }: { rows: Row[]; empty: string }) {
  if (rows.length === 0) return <p className="m-0 text-xs" style={{ color: 'var(--ink-3)' }}>{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="neu-table text-xs">
        <thead><tr><th>Page or action</th><th className="text-right">Calls</th><th className="text-right">Failed</th><th className="text-right">Average</th><th className="text-right">Slowest</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.route}>
              <td className="font-mono" style={{ color: 'var(--ink)' }}>{shortRoute(r.route)}</td>
              <td className="text-right tabular-nums" style={{ color: 'var(--ink-2)' }}>{r.calls.toLocaleString('en-IN')}</td>
              <td className="text-right tabular-nums" style={{ color: r.errors ? 'var(--coral)' : 'var(--ink-3)' }}>{r.errors}</td>
              <td className="text-right tabular-nums" style={{ color: r.average_ms > 1500 ? 'var(--amber)' : 'var(--ink-2)' }}>{r.average_ms} ms</td>
              <td className="text-right tabular-nums" style={{ color: 'var(--ink-3)' }}>{r.slowest_ms} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PerformanceTab() {
  const [hours, setHours] = usePersistedState<string>('sh.perf.hours', '24');
  const { data, isLoading } = useQuery({ queryKey: ['system-health', 'performance', hours], queryFn: () => apiClient.systemHealth.performance(Number(hours)), refetchInterval: 120_000 });
  if (isLoading) return <ContentLoader />;
  if (!data || data.calls === 0) return <div className="neu-card"><Empty icon={<Gauge className="h-6 w-6" />} title="No calls measured yet" text="Numbers appear soon after use starts." /></div>;
  return (
    <div className="space-y-5">
      <QuickChips label="Period" allowOff={false} value={hours} onChange={(v) => setHours(v || '24')} options={[{ key: '24', label: 'Last 24 hours' }, { key: '72', label: 'Last 3 days' }, { key: '168', label: 'Last 7 days' }]} />
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile icon={<Gauge className="h-5 w-5" />} label="Server calls" value={data.calls.toLocaleString('en-IN')} color="blue" />
        <StatTile icon={<Gauge className="h-5 w-5" />} label="Failed" value={`${data.error_rate_pct}%`} sub={`${data.errors} of ${data.calls.toLocaleString('en-IN')} calls`} color={data.error_rate_pct >= 1 ? 'red' : 'green'} />
        <StatTile icon={<Gauge className="h-5 w-5" />} label="Average answer" value={`${data.average_ms} ms`}  color={data.average_ms > 1500 ? 'amber' : 'green'} />
      </div>
      <Section title="Calls per hour">
        <TrendBars label="Calls per hour" data={data.hourly.map((h) => ({ key: h.hour, value: h.calls, caption: new Date(h.hour).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric' }) }))} />
      </Section>
      <Section title="Slowest" hint="Over 1.5 seconds shows in amber."><RouteTable rows={data.slowest} empty="Nothing measured." /></Section>
      {data.failing.length > 0 && <Section title="Failing"><RouteTable rows={data.failing} empty="" /></Section>}
    </div>
  );
}
