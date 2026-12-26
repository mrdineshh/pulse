import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Clock, Zap } from 'lucide-react';
import { Empty, Tbl } from '../../../components/ui/AdminKit';
import { Tiles, type Figure } from '../../../components/ui/Tiles';
import { apiClient } from '../../../lib/api-client/client';
import { usePersistedState } from '../../../lib/utils/usePersisted';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { Section, TrendBars, shortRoute } from './shared';
import type { SystemPerformance } from '@taskapp/api-client';

type Row = SystemPerformance['slowest'][number];

function RouteTable({ rows }: { rows: Row[] }) {
  return (
    <Tbl<Row>
      rows={rows}
      rowKey={(r) => r.route}
      none="Nothing recorded."
      cols={[
        { label: 'Page or action', v: (r) => r.route, cell: (r) => <b style={{ wordBreak: 'break-all' }}>{shortRoute(r.route)}</b> },
        { label: 'Calls', v: (r) => r.calls, cell: (r) => r.calls.toLocaleString('en-IN') },
        { label: 'Failed', v: (r) => r.errors, cell: (r) => r.errors },
        { label: 'Average', v: (r) => r.average_ms, cell: (r) => `${r.average_ms} ms` },
        { label: 'Slowest', v: (r) => r.slowest_ms, cell: (r) => `${r.slowest_ms} ms` },
      ]}
    />
  );
}

export function PerformanceTab() {
  const [hours, setHours] = usePersistedState<string>('sh.perf.hours', '24');
  const { data, isLoading } = useQuery({ queryKey: ['system-health', 'performance', hours], queryFn: () => apiClient.systemHealth.performance(Number(hours)), refetchInterval: 120_000 });
  if (isLoading) return <ContentLoader />;
  const period = (
    <div className="seg" role="group" aria-label="Period">
      {[['24', 'Last 24 hours'], ['72', 'Last 3 days'], ['168', 'Last 7 days']].map(([k, l]) => <button key={k} type="button" aria-pressed={hours === k} onClick={() => setHours(k!)}>{l}</button>)}
    </div>
  );
  if (!data || data.calls === 0) return <div className="stack">{period}<Empty title="No calls measured yet">Numbers appear soon after use starts.</Empty></div>;
  const figures: Figure[] = [
    { label: 'Requests', value: data.calls.toLocaleString('en-IN'), note: hours === '24' ? 'last 24 hours' : `last ${Number(hours) / 24} days`, color: 'brand', icon: Zap },
    { label: 'Errors', value: data.errors, note: `${data.error_rate_pct}%`, color: 'amber', icon: AlertTriangle },
    { label: 'Average', value: `${data.average_ms} ms`, note: 'per request', color: 'violet', icon: Clock },
  ];
  return (
    <div className="stack">
      {period}
      <Tiles figures={figures} plain />
      <Section title="Slowest"><RouteTable rows={data.slowest} /></Section>
      <Section title="Failing"><RouteTable rows={data.failing} /></Section>
      <Section title="Busiest"><RouteTable rows={data.busiest ?? []} /></Section>
      <Section title="Calls per hour">
        <TrendBars label="Calls per hour" data={data.hourly.map((h) => ({ key: h.hour, value: h.calls, caption: new Date(h.hour).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric' }) }))} />
      </Section>
    </div>
  );
}
