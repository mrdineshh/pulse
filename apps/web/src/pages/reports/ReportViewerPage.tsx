import { usePermission } from '../../lib/permissions/usePermission';
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { ReportExportFormat } from "@taskapp/shared-types";
import { useExportSavedReport, useReport, useRunReport, triggerBlobDownload } from "../../features/reports/hooks";
import { ReportChart } from "../../features/reports/ReportChart";
import { reportDrillHref } from "../../features/reports/drill";
import { useSessionStore } from "../../lib/auth/session-store";
import { ReportScheduleSection } from "../../features/reports/ReportScheduleSection";
import { PageHeader } from "../../components/ui/PageHeader";
import { useReportRef } from "../../features/tasks/useRefs";
import { reportPath, reportState } from "../../lib/utils/refs";
import { BarChart3, ChevronLeft, Download, Pencil, Loader2, AlertCircle } from "lucide-react";
import { ContentLoader } from '../../components/ui/ContentLoader';

const EXPORT_FORMATS: ReportExportFormat[] = ["csv", "xlsx", "pdf"];

function metricLabel(metric: string): string {
  return metric.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function ReportViewerPage() {
  const canBuild = usePermission('report.create');
  const { id: ref }     = useParams<{ id: string }>();
  const { id }          = useReportRef(ref);
  const { data: report } = useReport(id);
  const { data: results, isLoading, isError, error } = useRunReport(id);
  const exportReport  = useExportSavedReport();
  const currentUser   = useSessionStore((s) => s.currentUser);
  const navigate      = useNavigate();
  const [exporting, setExporting] = useState<ReportExportFormat | null>(null);

  if (!report) return <ContentLoader />;

  async function handleExport(format: ReportExportFormat) {
    if (!id) return;
    setExporting(format);
    try {
      const blob = await exportReport.mutateAsync({ id, format });
      triggerBlobDownload(blob, `${report!.name.replace(/[^\w-]+/g, "_")}.${format}`);
    } finally {
      setExporting(null);
    }
  }

  const isOwner = canBuild && report.created_by_id === currentUser?.id;

  const cfg: any = report.config ?? {};
  const range = cfg.date_range?.preset ? String(cfg.date_range.preset).replace(/_/g, ' ').replace(/calendar|fiscal/, (m: string) => `(${m})`) : cfg.date_range?.start ? `${String(cfg.date_range.start).slice(0, 10)} to ${String(cfg.date_range.end).slice(0, 10)}` : 'Any time';
  const visLabel = report.visibility === 'shared_org' ? 'Everyone' : report.visibility === 'shared_roles' ? 'Shared with roles' : 'Only me';
  const TONES = ['blue', 'violet', 'teal', 'amber', 'rose', 'green'];

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader keepTitle
        icon={<BarChart3 className="w-5 h-5" />}
        title={report.name}
        subtitle={<Link to="/reports" className="inline-flex items-center gap-1 font-semibold hover:underline" style={{ color: 'var(--brand)' }}><ChevronLeft className="w-3.5 h-3.5" /> All reports</Link>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="seg" role="group" aria-label="Download">
              <span className="px-2.5 text-[11px] font-extrabold uppercase tracking-wide self-center" style={{ color: 'var(--ink-3)' }}><Download className="w-3.5 h-3.5 inline -mt-0.5" /> Download</span>
              {EXPORT_FORMATS.map((format) => (
                <button key={format} type="button" onClick={() => handleExport(format)} disabled={exporting !== null} className="seg-btn !text-xs uppercase disabled:opacity-50">
                  {exporting === format ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : format}
                </button>
              ))}
            </div>
            {isOwner && (
              <Link to={reportPath({ id: id!, name: report.name }, '/edit')} state={reportState({ id: id! })} className="btn-primary gap-1.5"><Pencil className="w-4 h-4" /> Edit</Link>
            )}
          </div>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_18rem] items-start">
        <div className="space-y-4 min-w-0">
          {isLoading && (
            <ContentLoader label="Running the report…" />
          )}
          {isError && (
            <div className="neu-card flex items-center gap-3 tone-coral" style={{ background: 'var(--tone-soft)' }}>
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p className="text-sm font-semibold">{(error as Error)?.message ?? 'The report could not be run.'}</p>
            </div>
          )}
          {results?.map((result, i) => (
            <section key={result.metric} className="neu-card !p-0 overflow-hidden">
              <div className={`tone-${TONES[i % TONES.length]} flex items-center gap-3 px-5 py-3`} style={{ background: 'var(--tone-soft)' }}>
                <span className="flex h-9 w-9 items-center justify-center rounded-full"><BarChart3 className="w-4 h-4" /></span>
                <h2 className="text-base font-extrabold">{metricLabel(result.metric)}</h2>
              </div>
              <div className="p-5">
                <ReportChart
                  result={result}
                  chartType={report.config.chart_type}
                  drillHref={(dimensionValue) => reportDrillHref(result.metric, dimensionValue, report.config.filters.department_id)}
                  onDrill={(href) => navigate(href)}
                />
              </div>
            </section>
          ))}
          {isOwner && id && <ReportScheduleSection reportId={id} />}
        </div>

        {/* what this report is */}
        <aside className="neu-card space-y-3">
          <h2 className="text-sm font-extrabold" style={{ color: 'var(--ink)' }}>About this report</h2>
          <div className="prop-row"><span>Measures</span><span className="text-right">{(cfg.metrics ?? []).map(metricLabel).join(', ') || '—'}</span></div>
          <div className="prop-row"><span>Split by</span><span className="text-right">{(cfg.dimensions ?? []).map(metricLabel).join(', ') || 'Nothing'}</span></div>
          <div className="prop-row"><span>Period</span><span className="text-right capitalize">{range}</span></div>
          <div className="prop-row"><span>Chart</span><span className="text-right capitalize">{cfg.chart_type ?? '—'}</span></div>
          <div className="prop-row"><span>Who can see it</span><span className="chip chip-violet">{visLabel}</span></div>
          <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Click a bar or a row to open the tasks behind it.</p>
        </aside>
      </div>
    </div>
  );
}
