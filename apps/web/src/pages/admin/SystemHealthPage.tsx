import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Mail } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { OverviewTab } from './system-health/OverviewTab';
import { IssuesTab } from './system-health/IssuesTab';
import { IssuePopup } from './system-health/IssuePopup';
import { AssistantTab } from './system-health/AssistantTab';
import { ChecksTab } from './system-health/ChecksTab';
import { PerformanceTab } from './system-health/PerformanceTab';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'issues', label: 'Issues' },
  { key: 'assistant', label: 'Assistant' },
  { key: 'checks', label: 'Self-checks' },
  { key: 'performance', label: 'Performance' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

/**
 * Admin > System health. Watches the whole app, including the problems nobody reports: records and groups them, explains them with the AI model,
 * runs self-checks, times every call, and shows what the assistant could not answer. The tab is part of the address (readable words only); the
 * open issue is page state, never an id in the address bar.
 */
export function SystemHealthPage() {
  const { tab } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const current: TabKey = (TABS.find((t) => t.key === tab)?.key ?? 'overview') as TabKey;
  const [issueId, setIssueId] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const go = (k: string) => nav(k === 'overview' ? '/admin/system-health' : `/admin/system-health/${k}`);

  // small counts on the tabs, from the same overview the first tab uses
  const overview = useQuery({ queryKey: ['system-health', 'overview'], queryFn: () => apiClient.systemHealth.overview(), refetchInterval: 60_000 });
  const counts: Partial<Record<TabKey, number>> = { issues: overview.data?.open, assistant: overview.data?.assistant_open };

  const digest = useMutation({
    mutationFn: async () => {
      const r = await apiClient.systemHealth.sendDigest();
      if (!r.people) throw new Error('Nobody to send it to: the summary account is not active.');
      return r;
    },
    onSuccess: () => {
      setSent(true);
      void qc.invalidateQueries({ queryKey: ['system-health', 'overview'] });
    },
  });
  // the confirmation is a small "Sent" that goes by itself after a few seconds
  useEffect(() => {
    if (!sent) return;
    const t = window.setTimeout(() => setSent(false), 3000);
    return () => window.clearTimeout(t);
  }, [sent]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="pill-tabs" role="tablist" aria-label="System health sections">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={current === t.key} onClick={() => go(t.key)} className={`pill !py-1.5 !px-4 !text-xs ${current === t.key ? 'active' : ''}`}>
              {t.label}{counts[t.key] ? ` (${counts[t.key]})` : ''}
            </button>
          ))}
        </div>
        <button type="button" className="btn-neu !min-h-0 !py-1.5 !px-3 !text-xs gap-1.5" disabled={digest.isPending} onClick={() => { setSent(false); digest.mutate(); }} title="Emails today's summary now. It is also sent at 9:30 every morning when there is something to say.">
          {sent ? <Check className="h-3.5 w-3.5" style={{ color: 'var(--green)' }} /> : <Mail className="h-3.5 w-3.5" />} {digest.isPending ? 'Sending...' : sent ? 'Sent' : 'Send summary now'}
        </button>
      </div>
      {digest.error && <p role="status" className="m-0 text-xs" style={{ color: 'var(--coral)' }}>{digest.error instanceof Error ? digest.error.message : 'Could not send the summary.'}</p>}

      {current === 'overview' && <OverviewTab go={go} openIssue={setIssueId} />}
      {current === 'issues' && <IssuesTab openIssue={setIssueId} />}
      {current === 'assistant' && <AssistantTab />}
      {current === 'checks' && <ChecksTab />}
      {current === 'performance' && <PerformanceTab />}

      {issueId && <IssuePopup id={issueId} onClose={() => setIssueId(null)} />}
    </div>
  );
}
