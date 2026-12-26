import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { Empty, FilterBox, Find, Tbl } from '../../components/ui/AdminKit';
import { apiClient } from '../../lib/api-client/client';
import { ContentLoader } from '../../components/ui/ContentLoader';

interface BugReportEntry {
  id: string;
  description: string;
  pageUrl?: string | null;
  page_url?: string | null;
  has_screenshot?: boolean;
  createdAt?: string;
  created_at?: string;
  is_resolved?: boolean;
  resolved_at?: string | null;
  reporter?: {
    id?: string;
    fullName?: string;
    full_name?: string;
    email?: string;
    avatarUrl?: string | null;
    avatar_url?: string | null;
  } | null;
}

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '–');

/** The screenshot is fetched only when its line is opened. */
function Screenshot({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const shot = useQuery({ queryKey: ['admin', 'bug-report-shot', id], queryFn: () => apiClient.bugReports.screenshot(id), enabled: open, staleTime: Infinity });
  const data = shot.data?.screenshot_base64;
  return (
    <details className="small" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Screenshot</summary>
      {data ? <img className="shot" alt="Screenshot of the problem" src={data.startsWith('data:') ? data : `data:image/jpeg;base64,${data}`} /> : <ContentLoader compact />}
    </details>
  );
}

function Resolve({ report }: { report: BugReportEntry }) {
  const qc = useQueryClient();
  const resolve = useMutation({
    mutationFn: (resolved: boolean) => apiClient.bugReports.resolve(report.id, resolved),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'bug-reports'] }),
  });
  return <button type="button" className="btn small" disabled={resolve.isPending} onClick={() => resolve.mutate(!report.is_resolved)}><Check className="i w-4 h-4" />{report.is_resolved ? 'Reopen' : 'Mark as fixed'}</button>;
}

/**
 * Admin-only page to review bug reports submitted by users: the ones waiting first, newest first.
 * Route: /admin/bug-reports
 */
export function AdminBugReportsPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'bug-reports'],
    queryFn: async () => {
      const res = await apiClient.bugReports.list();
      return Array.isArray(res) ? (res as BugReportEntry[]) : [];
    },
    refetchInterval: 60_000,
  });
  const [q, setQ] = useState('');
  const name = (r: BugReportEntry) => r.reporter?.fullName ?? r.reporter?.full_name ?? 'Anonymous User';
  const term = q.trim().toLowerCase();
  const rows = (data ?? [])
    .filter((r) => !term || `${r.description} ${name(r)}`.toLowerCase().includes(term))
    .sort((a, b) => Number(a.is_resolved ?? false) - Number(b.is_resolved ?? false));

  return (
    <div className="stack">
      <FilterBox>
        <Find value={q} onChange={setQ} placeholder="Search problem or person" />
        {q && <button type="button" className="btn" onClick={() => setQ('')}>Clear all</button>}
      </FilterBox>
      {isLoading ? <ContentLoader /> : error ? (
        <Empty title="Failed to load bug reports">{error instanceof Error ? error.message : 'An unexpected error occurred'}</Empty>
      ) : (
        <Tbl<BugReportEntry>
          rows={rows}
          rowKey={(r) => r.id}
          size={10}
          none="No problems reported."
          cols={[
            { label: 'Problem', v: (r) => r.description, cell: (r) => {
              const url = r.pageUrl ?? r.page_url;
              return (
                <>
                  <b style={{ whiteSpace: 'pre-wrap' }}>{r.description || 'No description provided.'}</b>
                  {url && <div className="small muted"><a href={url} target="_blank" rel="noopener noreferrer">{url.replace(/^https?:\/\/[^/]+/, '') || url}</a></div>}
                  {r.has_screenshot && <Screenshot id={r.id} />}
                </>
              );
            } },
            { label: 'Reported by', v: name, cell: (r) => name(r) },
            { label: 'When', v: (r) => r.createdAt ?? r.created_at, cell: (r) => when(r.createdAt ?? r.created_at) },
            { label: 'State', v: (r) => (r.is_resolved ? 'Fixed' : 'Open'), cell: (r) => <span className={`chip ${r.is_resolved ? 'green' : 'warn'}`}>{r.is_resolved ? 'Fixed' : 'Open'}</span> },
            { label: '', cell: (r) => <Resolve report={r} /> },
          ]}
        />
      )}
    </div>
  );
}
