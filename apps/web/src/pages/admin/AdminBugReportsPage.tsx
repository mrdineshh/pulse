import { Avatar } from '../../components/ui/Avatar';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bug, Calendar, CheckCircle2, RotateCcw, Globe, ChevronDown, ChevronUp, ExternalLink, Image as ImageIcon } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { ContentLoader } from '../../components/ui/ContentLoader';

function timeAgo(iso?: string | null): string {
  if (!iso) return 'recently';
  const time = new Date(iso).getTime();
  if (isNaN(time)) return 'recently';
  const ms = Date.now() - time;
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

interface BugReportEntry {
  id: string;
  description: string;
  pageUrl?: string | null;
  page_url?: string | null;
  screenshotBase64?: string | null;
  screenshot_base64?: string | null;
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

function ReporterAvatar({ name, url }: { name?: string | null; url?: string | null }) {
  return <Avatar name={name} src={url} size={32} />;
}

function BugReportCard({ report }: { report: BugReportEntry }) {
  const [expanded, setExpanded] = useState(false);
  const qc = useQueryClient();
  const resolve = useMutation({
    mutationFn: (resolved: boolean) => apiClient.bugReports.resolve(report.id, resolved),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'bug-reports'] }),
  });
  const isFixed = Boolean(report.is_resolved);

  const reporterName = report.reporter?.fullName ?? report.reporter?.full_name ?? 'Anonymous User';
  const reporterEmail = report.reporter?.email ?? '—';
  const reporterAvatar = report.reporter?.avatarUrl ?? report.reporter?.avatar_url ?? null;
  const screenshotBase64 = report.screenshotBase64 ?? report.screenshot_base64 ?? null;
  const pageUrl = report.pageUrl ?? report.page_url ?? null;
  const createdAt = report.createdAt ?? report.created_at ?? '';
  const description = report.description ?? '';
  const hasScreenshot = Boolean(screenshotBase64);

  return (
    <div className="neu-card !p-0 overflow-hidden shadow-sm rounded-2xl transition-all hover:shadow-md hover:border-slate-300 dark:hover:border-slate-700">
      <div className="p-4 sm:p-5">
        <div className="flex items-start gap-3.5">
          <ReporterAvatar name={reporterName} url={reporterAvatar} />
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="text-sm font-semibold text-[color:var(--ink)]">{reporterName}</span>
              <span className="text-xs text-[color:var(--ink-3)]">{reporterEmail}</span>
              {isFixed && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface)] border-2 border-emerald-600 px-2 py-0.5 text-[10px] font-bold text-[color:var(--ink)] ">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Fixed
                </span>
              )}
              {hasScreenshot && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface)] border-2 border-purple-600 px-2 py-0.5 text-[10px] font-bold text-[color:var(--ink)] ">
                  <ImageIcon className="w-3 h-3 text-purple-600" /> Screenshot
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[color:var(--ink-3)]">
              <span className="flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                {createdAt ? new Date(createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                <span className="text-slate-300">·</span>
                {timeAgo(createdAt)}
              </span>
              {pageUrl && (
                <a
                  href={pageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-brand-600 dark:text-brand-400 hover:underline break-words max-w-xs"
                  title={pageUrl}
                >
                  <Globe className="w-3 h-3 shrink-0" />
                  {pageUrl.replace(/^https?:\/\/[^/]+/, '') || pageUrl}
                  <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                </a>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate(!isFixed)}
            className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border-2 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ink)]  disabled:opacity-50 ${isFixed ? 'border-slate-400 hover:bg-slate-50' : 'border-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'}`}
          >
            {isFixed ? <><RotateCcw className="w-3.5 h-3.5" /> Reopen</> : <><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Mark as fixed</>}
          </button>
        </div>

        <div className="mt-3.5">
          <p
            className={`text-sm text-[color:var(--ink-2)] whitespace-pre-wrap leading-relaxed ${
              ''
            }`}
          >
            {description || 'No description provided.'}
          </p>
          {description.length > 220 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
            >
              {expanded ? (
                <><ChevronUp className="w-3 h-3" /> Show less</>
              ) : (
                <><ChevronDown className="w-3 h-3" /> Show more</>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Screenshot attached */}
      {hasScreenshot && screenshotBase64 && (
        <div className="border-t border-[color:var(--line)] bg-slate-50/70 p-4">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--ink-3)] flex items-center gap-1.5">
            <ImageIcon className="w-3 h-3 text-brand-600 dark:text-brand-400" />
            Attached Screenshot (Click to open full view)
          </p>
          <img
            src={`data:image/jpeg;base64,${screenshotBase64}`}
            alt="Bug report screenshot"
            className="rounded-lg border border-[color:var(--line)] max-h-72 w-auto max-w-full object-contain cursor-pointer hover:shadow-lg transition-all hover:scale-[1.01]"
            onClick={() => {
              const win = window.open();
              if (win) {
                win.document.write(`
                  <!DOCTYPE html>
                  <html>
                    <head>
                      <title>Bug Report Screenshot</title>
                      <style>
                        body { margin: 0; background: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; box-sizing: border-box; }
                        img { max-width: 100%; max-height: 95vh; object-fit: contain; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.5); }
                      </style>
                    </head>
                    <body>
                      <img src="data:image/jpeg;base64,${screenshotBase64}" alt="Screenshot" />
                    </body>
                  </html>
                `);
              }
            }}
            title="Click to view full size"
          />
        </div>
      )}
    </div>
  );
}

/**
 * Admin-only page to review bug reports submitted by users.
 * Shows all reports in reverse chronological order with reporter info, description, and optional screenshot.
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

  const [tab, setTab] = useState<'open' | 'fixed'>('open');
  const all = (data ?? []) as BugReportEntry[];
  const openCount = all.filter((r) => !r.is_resolved).length;
  const fixedCount = all.length - openCount;
  const reports = all.filter((r) => (tab === 'fixed' ? r.is_resolved : !r.is_resolved));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="pill-tabs">
          {(['open', 'fixed'] as const).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={`pill !py-1.5 !px-4 !text-xs ${tab === t ? 'active' : ''}`}>
              {t === 'open' ? `Not fixed yet (${openCount})` : `Fixed (${fixedCount})`}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="flex h-64 items-center justify-center">
          <ContentLoader />
        </div>
      ) : error ? (
        <div className="rounded-xl border-2 border-red-600 bg-[var(--surface)] p-6 text-center ">
          <Bug className="w-8 h-8 text-red-600 mx-auto mb-2" />
          <p className="text-sm font-semibold text-[color:var(--ink)]">Failed to load bug reports</p>
          <p className="text-xs text-red-600 dark:text-red-400 mt-1">
            {error instanceof Error ? error.message : 'An unexpected error occurred'}
          </p>
        </div>
      ) : reports.length === 0 ? (
        <div className="neu-card flex h-64 flex-col items-center justify-center text-center p-6">
          <span className="tile tile-green !w-14 !h-14 !rounded-2xl mb-3"><Bug className="w-7 h-7" /></span>
          <p className="text-sm font-bold" style={{ color: 'var(--ink)' }}>{tab === 'open' ? 'Nothing waiting to be fixed' : 'No fixed reports yet'}</p>
          <p className="text-xs mt-1 max-w-sm" style={{ color: 'var(--ink-3)' }}>
            When someone uses "Report a bug", their note and screenshot appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {reports.map((report) => (
            <BugReportCard key={report.id} report={report} />
          ))}
        </div>
      )}
    </div>
  );
}
