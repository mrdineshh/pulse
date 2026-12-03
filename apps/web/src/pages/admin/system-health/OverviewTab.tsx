import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, Users, Siren, ShieldCheck, Sparkles } from 'lucide-react';
import { apiClient } from '../../../lib/api-client/client';
import { ContentLoader } from '../../../components/ui/ContentLoader';
import { StatTile } from '../../../components/ui/StatTile';
import { Avatar } from '../../../components/ui/Avatar';
import { FirstName } from '../../../components/ui/FirstName';
import { useShortName } from '../../../lib/names';
import { CheckIcon, Section, SeverityPill, SOURCE_LABEL, STATUS, TrendBars, dayCaption, timeAgo } from './shared';
import type { SystemOverview } from '@taskapp/api-client';

/** Rupees, with paise only where the amount is small (an AI call costs a few paise). */
const inr = (v: number) => (v > 0 && v < 0.01 ? '< ₹0.01' : `₹${v.toLocaleString('en-IN', { minimumFractionDigits: v < 100 ? 2 : 0, maximumFractionDigits: v < 100 ? 2 : 0 })}`);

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
  const ai = useQuery({ queryKey: ['system-health', 'ai-usage'], queryFn: () => apiClient.systemHealth.aiUsage(), refetchInterval: 5 * 60_000 });
  const short = useShortName();
  if (isLoading) return <ContentLoader />;
  if (error || !data) return <div className="neu-card p-6 text-center text-sm" style={{ color: 'var(--ink-2)' }}>Could not load system health: {error instanceof Error ? error.message : 'unknown error'}.</div>;

  const o = data;
  const checks = o.checks?.results ?? [];
  const failing = checks.filter((c) => c.status === 'fail');
  const trouble = troubles(o);
  const calm = o.open === 0 && trouble.length === 0;
  const bad = failing.length > 0 || o.serious > 0;
  const tone = calm ? 'green' : bad ? 'coral' : 'amber';
  const headline = calm ? 'Everything is working' : trouble.length ? trouble[0] : o.serious ? `${o.serious} serious problem${o.serious === 1 ? '' : 's'} to look at` : `${o.open} open issue${o.open === 1 ? '' : 's'} to review`;
  const people = o.people_affected;
  const whoSub = people.length === 0 ? 'In the last day' : people.length <= 2 ? people.map((p) => short(p.name)).join(' and ') : `${short(people[0].name)} and ${people.length - 1} more`;
  const checkWarns = checks.filter((c) => c.status === 'warn').length;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 rounded-2xl px-5 py-3.5" style={{ background: `var(--${tone}-soft)`, border: `1px solid var(--${tone}-line)` }}>
        {calm ? <ShieldCheck className="h-5 w-5 shrink-0" style={{ color: 'var(--green)' }} /> : <Siren className="h-5 w-5 shrink-0" style={{ color: `var(--${tone})` }} />}
        <p className="m-0 min-w-0 text-sm font-extrabold" style={{ color: 'var(--ink)' }}>{headline}{trouble.length > 1 ? <span className="font-semibold" style={{ color: 'var(--ink-2)' }}> and {trouble.length - 1} more</span> : null}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile icon={<Activity className="h-5 w-5" />} label="Open issues" value={String(o.open)} sub={o.regressed ? `${o.regressed} came back after a fix` : `${o.new_today} new in the last day`} color={o.open ? 'amber' : 'green'} />
        <StatTile icon={<AlertTriangle className="h-5 w-5" />} label="Serious" value={String(o.serious)} sub="Critical or high, still open" color={o.serious ? 'red' : 'green'} />
        <StatTile icon={<Users className="h-5 w-5" />} label="People affected" value={String(o.people_affected_24h)} sub={whoSub} color={o.people_affected_24h ? 'amber' : 'green'} />
        <StatTile icon={<Sparkles className="h-5 w-5" />} label="AI cost this month" value={ai.data ? inr(ai.data.total.cost_inr) : '-'} sub={ai.data ? `${ai.data.total.calls} calls, about ${inr(ai.data.projected_month_inr)} by month end` : undefined} color="blue" />
      </div>

      <div className="grid gap-5 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <Section title="Problems per day" hint="Last 14 days.">
            <TrendBars label="Problems recorded per day" height={140} data={o.trend.map((t) => ({ key: t.day, value: t.count, caption: dayCaption(t.day) }))} />
          </Section>
        </div>
        <div className="xl:col-span-2">
          <Section title="Who was affected" hint="Last 24 hours.">
            {people.length === 0 ? (
              <p className="m-0 py-6 text-center text-xs" style={{ color: 'var(--ink-3)' }}>Nobody met a problem in the last day.</p>
            ) : (
              <ul className="m-0 list-none space-y-2 p-0">
                {people.map((p) => (
                  <li key={p.user_id} className="flex items-center gap-3">
                    <Avatar name={p.name} src={p.avatar_url} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold" style={{ color: 'var(--ink)' }}><FirstName name={p.name} /> <span className="text-[11px] font-normal" style={{ color: 'var(--ink-3)' }}>{timeAgo(p.last_at)}{p.times > 1 ? `, ${p.times} times` : ''}</span></span>
                      <button type="button" onClick={() => openIssue(p.issue_id)} className="block max-w-full text-left text-xs font-semibold underline-offset-2 hover:underline" style={{ color: 'var(--brand)' }}>{p.issue_title}</button>
                    </span>
                    {p.issue_status === 'fixed' && <span className="chip chip-green !px-2 !py-0 !text-[10.5px]">{STATUS.fixed.label}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>

      {o.top.length > 0 && (
        <Section title="Needs your attention" right={<button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs" onClick={() => go('issues')}>All issues</button>}>
          <ul className="m-0 list-none space-y-2 p-0">
            {o.top.map((i) => (
              <li key={i.id}>
                <button type="button" onClick={() => openIssue(i.id)} className="flex w-full items-start gap-3 rounded-xl p-3 text-left transition-colors hover:bg-[var(--surface-2)]" style={{ border: '1px solid var(--line)' }}>
                  <SeverityPill severity={i.severity} />
                  <span className="min-w-0 flex-1">
                    <span className="block min-w-0 break-words text-sm font-semibold" style={{ color: 'var(--ink)' }}>{i.title}</span>
                    <span className="block text-[11px]" style={{ color: 'var(--ink-3)' }}>
                      {SOURCE_LABEL[i.source] ?? i.source} - {i.occurrences} time{i.occurrences === 1 ? '' : 's'} - {i.users_affected} {i.users_affected === 1 ? 'person' : 'people'} - {timeAgo(i.last_seen_at)}{i.regressed ? ' - came back' : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { key: 'checks', status: failing.length ? 'fail' : checkWarns ? 'warn' : 'pass', title: 'Self-checks', text: !o.checks ? 'Not run yet' : failing.length ? `${failing.length} failing` : checkWarns ? `${checkWarns} warning${checkWarns === 1 ? '' : 's'}` : 'All passing', sub: o.checks ? `Last run ${timeAgo(o.checks.started_at)}` : '' },
          { key: 'performance', status: o.performance.error_rate_pct >= 1 ? 'warn' : 'pass', title: 'Server', text: `${o.performance.error_rate_pct}% failed`, sub: `${o.performance.calls.toLocaleString('en-IN')} calls, ${o.performance.average_ms} ms average` },
          { key: 'assistant', status: o.assistant_open ? 'warn' : 'pass', title: 'Assistant', text: o.assistant_open ? `${o.assistant_open} to review` : 'Nothing to review', sub: 'Questions it could not answer' },
        ].map((c) => (
          <button key={c.key} type="button" onClick={() => go(c.key)} className="neu-card !p-4 flex items-center gap-3 text-left transition-shadow hover:shadow-md">
            <CheckIcon status={c.status as 'pass' | 'warn' | 'fail'} className="h-5 w-5 shrink-0" />
            <span className="min-w-0">
              <span className="block text-sm font-bold" style={{ color: 'var(--ink)' }}>{c.title}: {c.text}</span>
              {c.sub && <span className="block text-[11px]" style={{ color: 'var(--ink-3)' }}>{c.sub}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
