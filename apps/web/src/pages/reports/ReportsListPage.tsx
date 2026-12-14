import { usePermission } from '../../lib/permissions/usePermission';
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BarChart3, Plus, Eye, Pencil, Trash2, Lock, Globe, Users, Search, Sparkles, ChevronRight, FileBarChart2, LineChart, PieChart } from "lucide-react";
import { useDeleteReport, useReports } from "../../features/reports/hooks";
import { useSessionStore } from "../../lib/auth/session-store";
import { PageHeader } from "../../components/ui/PageHeader";
import { reportPath, reportState } from "../../lib/utils/refs";
import { ContentLoader } from '../../components/ui/ContentLoader';
import { CountUp } from '../../components/ui/CountUp';
import { FirstName } from '../../components/ui/FirstName';

const VISIBILITY: Record<string, { label: string; chip: string; icon: typeof Globe }> = {
  private:      { label: "Only me",           chip: "",            icon: Lock  },
  shared_roles: { label: "Shared with roles", chip: "chip-violet", icon: Users },
  shared_org:   { label: "Everyone",          chip: "chip-green",  icon: Globe },
};
const TONES = ["blue", "violet", "teal", "amber", "rose", "green"];
const ICONS = [BarChart3, LineChart, PieChart, FileBarChart2];
const toneOf = (name: string) => TONES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % TONES.length];

/** Reports: start from a template (solid pastel cards), or open one of your saved reports (a searchable list). */
export function ReportsListPage() {
  const canBuild = usePermission('report.create');
  const { data: reports, isLoading } = useReports();
  const deleteReport = useDeleteReport();
  const currentUser  = useSessionStore((s) => s.currentUser);
  const [q, setQ] = useState("");
  const [who, setWho] = useState<"all" | "mine" | "shared">("all");

  const templates    = reports?.filter((r) => r.is_template)  ?? [];
  const savedReports = reports?.filter((r) => !r.is_template) ?? [];
  const mine = savedReports.filter((r: any) => r.created_by_id === currentUser?.id);
  const shown = useMemo(() => {
    let list: any[] = savedReports;
    if (who === "mine") list = list.filter((r) => r.created_by_id === currentUser?.id);
    if (who === "shared") list = list.filter((r) => r.created_by_id !== currentUser?.id);
    if (q.trim()) list = list.filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase()));
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [savedReports, who, q, currentUser?.id]);

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        icon={<BarChart3 className="w-5 h-5" />}
        title="Reports"
        subtitle="Charts and tables from your task data."
        actions={canBuild ? <Link to="/reports/builder" className="m-extfab btn-primary gap-2"><Plus className="w-4 h-4" /> New report</Link> : undefined}
      />

      {isLoading && <ContentLoader />}

      {/* the numbers */}
      <div className="m-strip grid grid-cols-3 gap-3">
        {[
          { label: "Saved reports", value: savedReports.length, tone: "blue", icon: FileBarChart2 },
          { label: "Made by you", value: mine.length, tone: "violet", icon: Pencil },
          { label: "Templates", value: templates.length, tone: "teal", icon: Sparkles },
        ].map((s) => (
          <div key={s.label} className={`tone-${s.tone} rounded-[18px] p-3.5 flex flex-col items-start gap-2 md:flex-row md:items-center md:gap-3 min-w-0`} style={{ background: "var(--tone-soft)" }}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"><s.icon className="w-[1.1rem] h-[1.1rem]" /></span>
            <span className="min-w-0">
              <span className="block text-2xl font-extrabold leading-none tabular-nums"><CountUp value={s.value} /></span>
              <span className="block mt-1 text-xs font-semibold">{s.label}</span>
            </span>
          </div>
        ))}
      </div>

      {/* templates */}
      {templates.length > 0 && (
        <section className="neu-card">
          <div className="card-head">
            <h2 className="flex items-center gap-2"><Sparkles className="w-4 h-4" style={{ color: "var(--violet)" }} /> Start from a template</h2>
            <span className="text-xs font-semibold" style={{ color: "var(--ink-3)" }}>{canBuild ? "Open one, then save your own copy" : "Open one to see the figures"}</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {templates.map((r, i) => {
              const tone = TONES[i % TONES.length];
              const Icon = ICONS[i % ICONS.length];
              return (
                <Link key={r.id} to={reportPath(r)} state={reportState(r)} className={`report-tpl tone-${tone} group`}>
                  <span className="report-tpl-ico"><Icon className="w-5 h-5" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold leading-snug">{r.name}</span>
                    <span className="block mt-0.5 text-[11px] font-semibold opacity-80">Template</span>
                  </span>
                  <ChevronRight className="w-4 h-4 shrink-0 opacity-60 group-hover:translate-x-0.5 transition-transform" />
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* saved reports */}
      <section className="neu-card !p-0 overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-4 pt-4 pb-3">
          <h2 className="text-base font-extrabold mr-auto" style={{ color: "var(--ink)" }}>Saved reports</h2>
          <div className="pill-tabs">
            {([["all", "All"], ["mine", "Mine"], ["shared", "Shared with me"]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setWho(k)} className={`pill !py-1 !px-3 !text-xs ${who === k ? "active" : ""}`}>{label}</button>
            ))}
          </div>
          <div className="relative w-full sm:w-56">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none" style={{ color: "var(--ink-3)" }} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reports…" className="neu-input !pl-9 !min-h-[2.2rem] !text-sm" />
          </div>
        </div>

        {shown.length === 0 && !isLoading ? (
          <div className="px-4 pb-6 pt-2 text-center">
            <span className="tile tile-blue mx-auto"><BarChart3 className="w-5 h-5" /></span>
            <p className="mt-2 text-sm font-bold" style={{ color: "var(--ink)" }}>{savedReports.length === 0 ? "No saved reports yet" : "No reports match"}</p>
            <p className="text-xs" style={{ color: "var(--ink-3)" }}>{savedReports.length === 0 ? (canBuild ? "Build one from your task data, or open a template above." : "Open a template above to see the figures.") : "Try another search."}</p>
            {savedReports.length === 0 && canBuild && <Link to="/reports/builder" className="btn-primary mt-3 inline-flex max-md:!hidden"><Plus className="w-4 h-4" /> Build a report</Link>}
          </div>
        ) : (
          <ul>
            {shown.map((report: any) => {
              const vis = VISIBILITY[report.visibility ?? "private"] ?? VISIBILITY.private;
              const VisIcon = vis.icon;
              const isOwner = report.created_by_id === currentUser?.id;
              return (
                <li key={report.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-[var(--surface-2)] transition-colors" style={{ borderTop: "1px solid var(--line)" }}>
                  <span className={`tile tile-solid tile-${toneOf(report.name)} !w-9 !h-9 !rounded-xl`}><BarChart3 className="w-4 h-4" /></span>
                  <div className="min-w-0 flex-1">
                    <Link to={reportPath(report)} state={reportState(report)} className="block w-fit max-w-full break-words text-sm font-bold hover:underline" style={{ color: "var(--ink)" }}>{report.name}</Link>
                    <span className="block text-[11px] font-semibold" style={{ color: "var(--ink-3)" }}>{isOwner ? "Made by you" : <>By <FirstName name={report.created_by?.full_name} fallback="a colleague" /></>}</span>
                  </div>
                  <span className={`chip ${vis.chip} hidden sm:inline-flex`}><VisIcon className="w-3 h-3" /> {vis.label}</span>
                  <div className="flex items-center gap-1.5">
                    <Link to={reportPath(report)} state={reportState(report)} className="round-act tone-blue" title="Open"><Eye className="w-3.5 h-3.5" /></Link>
                    {isOwner && canBuild && <Link to={reportPath(report, '/edit')} state={reportState(report)} className="round-act tone-violet" title="Edit"><Pencil className="w-3.5 h-3.5" /></Link>}
                    {isOwner && canBuild && (
                      <button type="button" onClick={() => deleteReport.mutate(report.id)} className="round-act tone-coral" title="Delete">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
