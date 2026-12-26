import { usePermission } from '../../lib/permissions/usePermission';
import { useState } from "react";
import { Link } from "react-router-dom";
import { BarChart3, Plus, Search, X } from "lucide-react";
import { useDeleteReport, useReportMetrics, useReports } from "../../features/reports/hooks";
import { useSessionStore } from "../../lib/auth/session-store";
import { PageHeader } from "../../components/ui/PageHeader";
import { reportPath, reportState } from "../../lib/utils/refs";
import { ContentLoader } from '../../components/ui/ContentLoader';
import { Deck } from '../../components/ui/Deck';
import { ReportStudio } from '../../features/reports/ReportStudio';
import { useRoleScope } from '../../lib/permissions/useRoleScope';

const VISIBILITY: Record<string, string> = { private: 'Private', shared_roles: 'Shared roles', shared_org: 'Shared org' };

/** Reports: draw a chart and keep it as a draft, then every saved report as a card. */
export function ReportsListPage() {
  const canBuild = usePermission('report.create');
  const { isViewer } = useRoleScope();
  const { data: reports, isLoading } = useReports();
  const { data: meta } = useReportMetrics();
  const deleteReport = useDeleteReport();
  const currentUser  = useSessionStore((s) => s.currentUser);
  const [q, setQ] = useState("");

  const all: any[] = reports ?? [];
  const found = all.filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase()));
  const metric = (key: string) => (meta as any)?.metrics?.find((m: any) => m.key === key)?.label ?? key.replace(/_/g, ' ');

  const cards = found.map((r) => (
    <div className="stack" style={{ gap: 6 }} key={r.id}>
      <Link to={reportPath(r)} state={reportState(r)} className="card areacard reveal" style={{ flex: 1 }}>
        <span className="orb"><BarChart3 className="i" /></span>
        <b>{r.name}</b>
        <span className="small muted">{(r.config?.metrics ?? []).map(metric).join(', ')}</span>
        <span className="chip">{VISIBILITY[r.visibility] ?? 'Private'}</span>
      </Link>
      {canBuild && r.created_by_id === currentUser?.id && (
        <div className="row"><button type="button" className="btn small" onClick={() => deleteReport.mutate(r.id)}><X className="i" />Delete</button></div>
      )}
    </div>
  ));

  return (
    <div className="stack">
      <PageHeader
        icon={<BarChart3 className="w-5 h-5" />}
        title="Reports"
        subtitle="Chart it, compare it, keep it as a draft"
        actions={canBuild ? <Link to="/reports/builder" className="btn primary m-extfab"><Plus className="i" />New saved report</Link> : undefined}
      />

      {/* chart anything against anything, and keep it as a draft */}
      <ReportStudio readOnly={isViewer} />

      <h2 className="subhead">Saved reports</h2>
      <div className="card filterbox">
        <div className="filterline">
          <label className="find"><Search className="i" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reports" aria-label="Search reports" /></label>
        </div>
      </div>
      {isLoading ? <ContentLoader /> : cards.length > 1 ? <Deck className="tilegrid">{cards}</Deck> : <div className="tilegrid">{cards}</div>}
      {!isLoading && !found.length && (
        <div className="card" style={{ textAlign: 'center' }}>
          <b>No reports</b>
          <p className="small muted">{all.length ? 'No report has that name.' : 'Saved reports show here.'}</p>
        </div>
      )}
    </div>
  );
}
