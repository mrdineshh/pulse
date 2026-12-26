import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, Users, Zap } from 'lucide-react';
import { Tbl } from '../../../components/ui/AdminKit';
import { Tiles, type Figure } from '../../../components/ui/Tiles';
import { apiClient } from '../../../lib/api-client/client';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { Avatar } from '../../../components/ui/Avatar';
import { FirstName } from '../../../components/ui/FirstName';
import { Section, SEVERITY_RANK, SeverityPill, TrendBars, dayCaption, timeAgo } from './shared';
import type { SystemOverview } from '@taskapp/api-client';

/** Things that are wrong with the monitoring itself (not with the app), in a few words each. Empty when all is well. */
function troubles(o: SystemOverview): string[] {
  const p = o.pipeline;
  const out: string[] = [];
  const failing = o.checks?.results.filter((r) => r.status === 'fail') ?? [];
  for (const f of failing) out.push(`${f.label}: ${f.detail}`);
  const tickAge = !p.scheduler.applicable ? 0 : p.scheduler.last_tick_at ? Date.now() - new Date(p.scheduler.last_tick_at).getTime() : Infinity;
  if (tickAge > 5 * 60_000) out.push(`Background jobs last ran ${timeAgo(p.scheduler.last_tick_at)}`);
  if (p.capturing.dropped > 0) out.push(`${p.capturing.dropped} repeated problems were skipped because there were too many at once`);
  return out;
}

export function OverviewTab({ go, openIssue }: { go: (tab: string) => void; openIssue: (id: string) => void }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['system-health', 'overview'], queryFn: () => apiClient.systemHealth.overview(), refetchInterval: 60_000 });
  if (isLoading) return <ContentLoader />;
  if (error || !data) return <div className="card p-6 text-center text-sm" style={{ color: 'var(--ink-2)' }}>Could not load system health: {error instanceof Error ? error.message : 'unknown error'}.</div>;

  const o = data;
  const failing = o.checks?.results.filter((c) => c.status === 'fail') ?? [];
  const trouble = troubles(o);
  const calm = o.open === 0 && trouble.length === 0;
  const bad = failing.length > 0 || o.serious > 0;
  const headline = trouble.length ? trouble[0] : o.serious ? `${o.serious} serious problem${o.serious === 1 ? '' : 's'} to look at` : `${o.open} open issue${o.open === 1 ? '' : 's'} to review`;
  const people = o.people_affected;
  const figures: Figure[] = [
    { label: 'Open issues', value: o.open, note: `${o.serious} serious`, color: 'amber', icon: AlertTriangle },
    { label: 'New today', value: o.new_today, note: `${o.regressed} came back`, color: 'violet', icon: Zap },
    { label: 'People affected', value: o.people_affected_24h, note: 'last 24 hours', color: 'brand', icon: Users },
    { label: 'Errors', value: `${o.performance.error_rate_pct}%`, note: `${o.performance.calls.toLocaleString('en-IN')} requests, ${o.performance.average_ms} ms each`, color: 'green', icon: Check },
  ];

  return (
    <div className="stack">
      {!calm && <p className="row"><span className={`chip ${bad ? 'coral' : 'warn'}`}>{headline}</span>{trouble.length > 1 && <span className="small muted">and {trouble.length - 1} more</span>}</p>}
      <Tiles figures={figures} plain />

      <Section title="Most frequent issues" right={o.top.length > 0 ? <button type="button" className="btn small" onClick={() => go('issues')}>All issues</button> : undefined}>
        <Tbl<(typeof o.top)[number]>
          rows={o.top}
          rowKey={(i) => i.id}
          none="No open issues."
          cols={[
            { label: 'Issue', v: (i) => i.title, cell: (i) => <button type="button" className="name" style={{ padding: 0, textAlign: 'left' }} onClick={() => openIssue(i.id)}>{i.title}</button> },
            { label: 'Severity', v: (i) => SEVERITY_RANK[i.severity], cell: (i) => <SeverityPill severity={i.severity} /> },
            { label: 'Times', v: (i) => i.occurrences, cell: (i) => i.occurrences },
            { label: 'Last seen', v: (i) => i.last_seen_at, cell: (i) => timeAgo(i.last_seen_at) },
          ]}
        />
      </Section>

      <Section title="Problems per day" hint="Last 14 days.">
        <TrendBars label="Problems recorded per day" height={140} data={o.trend.map((t) => ({ key: t.day, value: t.count, caption: dayCaption(t.day) }))} />
      </Section>

      {people.length > 0 && (
        <Section title="Who was affected" hint="Last 24 hours.">
          <Tbl<(typeof people)[number]>
            rows={people}
            rowKey={(p) => p.user_id}
            cols={[
              { label: 'Person', v: (p) => p.name, cell: (p) => <span className="row" style={{ flexWrap: 'nowrap' }}><Avatar name={p.name} src={p.avatar_url} size={26} /><FirstName name={p.name} /></span> },
              { label: 'Issue', cell: (p) => <button type="button" className="name" style={{ padding: 0, textAlign: 'left' }} onClick={() => openIssue(p.issue_id)}>{p.issue_title}</button> },
              { label: 'Last', v: (p) => p.last_at, cell: (p) => `${timeAgo(p.last_at)}${p.times > 1 ? `, ${p.times} times` : ''}` },
            ]}
          />
        </Section>
      )}
    </div>
  );
}
