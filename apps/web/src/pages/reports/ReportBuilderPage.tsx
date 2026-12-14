import { Navigate } from 'react-router-dom';
import { useEffect, useState } from "react";
import { roleLabel } from '@taskapp/shared-types';
import { useNavigate, useParams } from "react-router-dom";
import type { ReportChartType, ReportConfig, ReportDateRange, ReportDimension, ReportMetricKey, SavedReport } from "@taskapp/shared-types";
import { reportChartTypes, reportDimensions } from "@taskapp/shared-types";
import { useCreateReport, useReport, useReportMetrics, usePreviewReport, useUpdateReport, useExportPreview, triggerBlobDownload } from "../../features/reports/hooks";
import { ReportChart } from "../../features/reports/ReportChart";
import { useDepartments } from "../../features/tasks/hooks";
import { useRoles } from "../../features/admin/hooks";
import { usePermission } from "../../lib/permissions/usePermission";
import { DateRangePicker, resolvePreset, type DateRangeResult } from "../../components/DateRangePicker";
import { NeuSelect } from "../../components/NeuSelect";
import { reportDrillHref } from "../../features/reports/drill";
import { useReportRef } from "../../features/tasks/useRefs";
import { reportPath, reportState } from "../../lib/utils/refs";
import { localYmd } from "../../lib/utils/dates";
import { BarChart3, Loader2, Play, Save, BarChart2, AlertCircle, Download } from "lucide-react";

function defaultDateRange(): DateRangeResult {
  const { start, end } = resolvePreset("this_month");
  return { preset: "this_month", start: localYmd(start), end: localYmd(end) };
}

export function ReportBuilderPage() {
  // building or changing a report needs that right; a person who only looks is taken to the reports
  return usePermission('report.create') ? <ReportBuilderBody /> : <Navigate to="/reports" replace />;
}

function ReportBuilderBody() {
  const { id: ref } = useParams<{ id: string }>();
  const { id } = useReportRef(ref, '/edit');
  const isEditing = Boolean(ref);
  const navigate  = useNavigate();

  const { data: existing }    = useReport(id);
  const { data: catalog }     = useReportMetrics();
  const { data: departments } = useDepartments();
  // only a role manager may list roles: asking otherwise is refused by the server
  const canListRoles          = usePermission('role.manage');
  const { data: roles }       = useRoles(canListRoles);
  const createReport  = useCreateReport();
  const updateReport  = useUpdateReport();
  const previewReport = usePreviewReport();
  const exportPreview = useExportPreview();
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  const [name, setName]               = useState("");
  const [metrics, setMetrics]         = useState<ReportMetricKey[]>([]);
  const [dimensions, setDimensions]   = useState<ReportDimension[]>([]);
  const [dateRange, setDateRange]     = useState<DateRangeResult>(defaultDateRange());
  const [chartType, setChartType]     = useState<ReportChartType>("bar");
  const [departmentId, setDepartmentId] = useState("");
  const [visibility, setVisibility]   = useState<SavedReport["visibility"]>("private");
  const [sharedRoleIds, setSharedRoleIds] = useState<string[]>([]);

  useEffect(() => {
    if (!existing) return;
    setName(existing.name ?? "");
    setMetrics(existing.config?.metrics ?? []);
    setDimensions(existing.config?.dimensions ?? []);
    const existingRange = existing.config?.date_range;
    if (existingRange && "preset" in existingRange) {
      const { start, end } = resolvePreset(existingRange.preset);
      setDateRange({ preset: existingRange.preset, start: localYmd(start), end: localYmd(end) });
    } else if (existingRange && "start" in existingRange && "end" in existingRange) {
      setDateRange({ preset: null, start: existingRange.start.slice(0, 10), end: existingRange.end.slice(0, 10) });
    }
    if (existing.config?.chart_type) setChartType(existing.config.chart_type);
    setDepartmentId(existing.config?.filters?.department_id ?? "");
    if (existing.visibility) setVisibility(existing.visibility);
    setSharedRoleIds(existing.shared_with_role_ids ?? []);
  }, [existing]);

  function toggleMetric(key: ReportMetricKey) {
    setMetrics((cur) => cur.includes(key) ? cur.filter((m) => m !== key) : [...cur, key]);
  }
  function toggleDimension(dim: ReportDimension) {
    setDimensions((cur) => cur.includes(dim) ? cur.filter((d) => d !== dim) : [...cur, dim]);
  }
  function buildConfig(): ReportConfig {
    const range: ReportDateRange = dateRange.preset
      ? { preset: dateRange.preset }
      : { start: new Date(`${dateRange.start}T00:00:00.000Z`).toISOString(), end: new Date(`${dateRange.end}T23:59:59.999Z`).toISOString() };
    return { metrics, dimensions, date_range: range, chart_type: chartType, filters: departmentId ? { department_id: departmentId } : {} };
  }
  async function handlePreview() {
    if (metrics.length === 0) return;
    await previewReport.mutateAsync(buildConfig());
  }
  /** Download what the preview shows (CSV, Excel or PDF) without saving the report first. */
  async function handleExportPreview(format: "csv" | "xlsx" | "pdf") {
    if (metrics.length === 0) return;
    setExportingFormat(format);
    try {
      const blob = await exportPreview.mutateAsync({ config: buildConfig(), format });
      triggerBlobDownload(blob, `${(name.trim() || "report").replace(/[^\w-]+/g, "_")}.${format}`);
    } finally {
      setExportingFormat(null);
    }
  }
  async function handleSave() {
    if (!name.trim() || metrics.length === 0) return;
    const data = { name, config: buildConfig(), visibility, shared_with_role_ids: visibility === "shared_roles" ? sharedRoleIds : [] };
    const saved = isEditing && id ? await updateReport.mutateAsync({ id, data }) : await createReport.mutateAsync(data);
    navigate(reportPath(saved), { state: reportState(saved) });
  }

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="page-banner m-plain"><div className="flex items-center gap-3.5">
        <span className="page-banner-ico"><BarChart3 className="w-5 h-5" /></span>
        <div>
          <h1>{isEditing ? "Edit Report" : "New Report"}</h1>
          <p className="text-sm" style={{ color: "var(--ink-2)" }}>Configure metrics, dimensions, and chart type.</p>
        </div>
      </div></div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Config panel */}
        <div className="neu-card space-y-5">

          {/* Name */}
          <div>
            <label className="section-label">Report Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="neu-input" placeholder="e.g. Monthly Overdue Summary" />
          </div>

          {/* Metrics */}
          <div>
            <label className="section-label">Metrics</label>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {catalog?.metrics.map((m, mi) => (
                <label key={m.key} className={`metric-pick tone-${["blue", "violet", "teal", "amber", "rose", "green", "sky", "coral"][mi % 8]} ${metrics.includes(m.key) ? "is-on" : ""}`}>
                  <input
                    type="checkbox"
                    checked={metrics.includes(m.key)}
                    onChange={() => toggleMetric(m.key)}
                    className="mt-1 h-4 w-4 rounded accent-brand-500 cursor-pointer"
                  />
                  <span>
                    <span className="text-sm font-bold">{m.label}</span>
                    <span className="block text-xs mt-0.5 opacity-80">{m.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* Dimensions */}
          <div>
            <label className="section-label">Dimensions</label>
            <div className="flex flex-wrap gap-2">
              {reportDimensions.map((dim) => {
                const isSelected = dimensions.includes(dim);
                return (
                  <label key={dim} className={`chip cursor-pointer select-none !py-1.5 !px-3 !text-xs capitalize ${isSelected ? "chip-blue" : ""}`}>
                    <input type="checkbox" checked={isSelected} onChange={() => toggleDimension(dim)} className="sr-only" />
                    {isSelected && <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: "currentColor" }} />}
                    {dim.replace("_", " ")}
                  </label>
                );
              })}
            </div>
          </div>

          {/* Date range & Chart type */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="section-label">Date Range</label>
              <DateRangePicker value={dateRange} onChange={setDateRange} />
            </div>
            <div>
              <label className="section-label">Chart Type</label>
              <div className="seg w-full">
                {reportChartTypes.map((c) => (
                  <button key={c} type="button" aria-pressed={chartType === c} onClick={() => setChartType(c as ReportChartType)} className="seg-btn flex-1 capitalize">{c}</button>
                ))}
              </div>
            </div>
          </div>

          {/* Department & Visibility */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="section-label">Department</label>
              <NeuSelect
                value={departmentId}
                onChange={setDepartmentId}
                options={[
                  { value: "", label: "My scope" },
                  ...(departments ?? []).map((d) => ({ value: d.id, label: d.name })),
                ]}
                placeholder="My scope"
                compact
                style={{ width: "100%" }}
              />
            </div>
            <div>
              <label className="section-label">Visibility</label>
              <NeuSelect
                value={visibility}
                onChange={(v) => setVisibility(v as SavedReport["visibility"])}
                options={[
                  { value: "private", label: "Private" },
                  ...(canListRoles || visibility === "shared_roles" ? [{ value: "shared_roles", label: "Shared with roles" }] : []),
                  { value: "shared_org", label: "Org-wide" },
                ]}
                compact
                style={{ width: "100%" }}
              />
            </div>
          </div>

          {/* Shared Roles (if visibility is shared_roles) */}
          {visibility === "shared_roles" && (
            <div className="pt-2">
              <label className="section-label">Roles (select roles)</label>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {roles?.map((r) => {
                  const isSelected = sharedRoleIds.includes(r.id);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setSharedRoleIds(isSelected
                          ? sharedRoleIds.filter((id) => id !== r.id)
                          : [...sharedRoleIds, r.id]);
                      }}
                      className={`chip !py-1 !px-2.5 !text-xs ${isSelected ? "chip-violet" : ""}`}
                    >
                      {roleLabel(r.name)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3 pt-3" style={{ borderTop: "1px solid var(--line)" }}>
            <button onClick={handlePreview} disabled={metrics.length === 0 || previewReport.isPending} className="btn-neu gap-2 text-sm disabled:opacity-50">
              {previewReport.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              Preview
            </button>
            <button onClick={handleSave} disabled={!name.trim() || metrics.length === 0} className="btn-primary gap-2 text-sm disabled:opacity-50">
              <Save className="w-3.5 h-3.5" /> Save report
            </button>
          </div>
        </div>

        {/* Preview panel */}
        <div className="flex flex-col gap-4">
          {previewReport.isError && (
            <div className="neu-card flex items-center gap-3 tone-coral" style={{ background: "var(--tone-soft)" }}>
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p className="text-sm font-semibold">{(previewReport.error as Error)?.message ?? "Preview failed."}</p>
            </div>
          )}
          {previewReport.data && previewReport.data.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>Download this preview</span>
              {(["csv", "xlsx", "pdf"] as const).map((format) => (
                <button key={format} type="button" onClick={() => handleExportPreview(format)} disabled={exportingFormat !== null} className="btn-neu text-xs gap-1.5 uppercase disabled:opacity-50">
                  {exportingFormat === format ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  {format}
                </button>
              ))}
            </div>
          )}
          {previewReport.data?.map((result) => (
            <div key={result.metric} className="neu-card space-y-3">
              <div className="flex items-center gap-2.5">
                <span className="tile tile-blue !w-8 !h-8 !rounded-xl"><BarChart2 className="w-4 h-4" /></span>
                <h2 className="font-extrabold text-sm" style={{ color: "var(--ink)" }}>{result.metric.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}</h2>
              </div>
              <ReportChart
                result={result}
                chartType={chartType}
                drillHref={(dimensionValue) => reportDrillHref(result.metric, dimensionValue, departmentId || undefined)}
                onDrill={(href) => navigate(href)}
              />
            </div>
          ))}
          {!previewReport.data && (
            <div className="neu-card flex flex-1 flex-col items-center justify-center py-14 text-center">
              <span className="tile tile-violet !w-14 !h-14 !rounded-2xl mb-3"><BarChart3 className="w-7 h-7" /></span>
              <p className="text-sm font-semibold" style={{ color: "var(--text-muted)" }}>Pick metrics and click Preview</p>
              <p className="text-xs mt-1" style={{ color: "var(--text-faint)" }}>Your report data will appear here.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
