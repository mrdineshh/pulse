import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  reportConfigSchema,
  type ReportConfig,
  type ReportDateRange,
  type ReportExportFormat,
  type ReportMetricKey,
  type ReportRunResult,
} from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { assertDepartmentScope } from '../common/scope.util';
import type { AccessTokenPayload } from '../auth/auth.service';
import type { CreateReportDto, UpdateReportDto } from './dto/report.dto';
import { toCsv, toPdf, toXlsx } from './report-export.util';

/** Flow/cumulative metrics are summed across the date range; everything else is a point-in-time
 * snapshot, so we read the latest periodDate on or before the range end (docs/05-FEATURES.md §3.6
 * — the aggregate cache retains one row per day per dimension, so "latest in range" is that day's
 * end-of-day state once the day has passed). */
const FLOW_METRICS = new Set<ReportMetricKey>(['completion_throughput', 'time_tracked_minutes', 'calls_by_person', 'call_minutes_by_person']);

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private parseConfig(raw: Record<string, unknown>): ReportConfig {
    const parsed = reportConfigSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid report config', details: parsed.error.flatten() });
    }
    return parsed.data;
  }

  private async userRoleIds(userId: string): Promise<string[]> {
    const roles = await this.prisma.userRole.findMany({ where: { userId }, select: { roleId: true } });
    return roles.map((r) => r.roleId);
  }

  async list(user: AccessTokenPayload) {
    const roleIds = await this.userRoleIds(user.sub);
    return this.prisma.savedReport.findMany({
      where: {
        OR: [
          { createdById: user.sub },
          { visibility: 'shared_org' },
          { visibility: 'shared_roles', sharedWithRoleIds: { hasSome: roleIds } },
        ],
      },
      orderBy: [{ isTemplate: 'desc' }, { name: 'asc' }],
    });
  }

  async getVisible(user: AccessTokenPayload, id: string) {
    const report = await this.prisma.savedReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('Report not found');
    await this.assertVisible(user, report);
    return report;
  }

  private async assertVisible(
    user: AccessTokenPayload,
    report: { createdById: string; visibility: string; sharedWithRoleIds: string[] },
  ) {
    if (report.createdById === user.sub || report.visibility === 'shared_org') return;
    if (report.visibility === 'shared_roles') {
      const roleIds = await this.userRoleIds(user.sub);
      if (report.sharedWithRoleIds.some((id) => roleIds.includes(id))) return;
    }
    throw new ForbiddenException('This report is not shared with you');
  }

  async create(user: AccessTokenPayload, dto: CreateReportDto) {
    this.parseConfig(dto.config); // validate shape before persisting
    return this.prisma.savedReport.create({
      data: {
        name: dto.name,
        createdById: user.sub,
        config: dto.config as Prisma.InputJsonValue,
        visibility: dto.visibility ?? 'private',
        sharedWithRoleIds: dto.shared_with_role_ids ?? [],
      },
    });
  }

  async update(user: AccessTokenPayload, id: string, dto: UpdateReportDto) {
    const existing = await this.prisma.savedReport.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Report not found');
    if (existing.createdById !== user.sub && !user.permissions.includes('report.manage')) {
      throw new ForbiddenException('Only the report owner or an admin can edit this report');
    }
    if (dto.config) this.parseConfig(dto.config);
    return this.prisma.savedReport.update({
      where: { id },
      data: {
        name: dto.name,
        config: dto.config as Prisma.InputJsonValue | undefined,
        visibility: dto.visibility,
        sharedWithRoleIds: dto.shared_with_role_ids,
      },
    });
  }

  async remove(user: AccessTokenPayload, id: string) {
    const existing = await this.prisma.savedReport.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Report not found');
    if (existing.createdById !== user.sub && !user.permissions.includes('report.manage')) {
      throw new ForbiddenException('Only the report owner or an admin can delete this report');
    }
    await this.prisma.savedReport.delete({ where: { id } });
    return { success: true };
  }

  async preview(user: AccessTokenPayload, rawConfig: Record<string, unknown>): Promise<ReportRunResult[]> {
    const config = this.parseConfig(rawConfig);
    return this.runConfig(user, config);
  }

  async run(user: AccessTokenPayload, id: string): Promise<ReportRunResult[]> {
    const report = await this.prisma.savedReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('Report not found');
    await this.assertVisible(user, report);
    const config = this.parseConfig(report.config as Record<string, unknown>);
    return this.runConfig(user, config);
  }

  async exportSaved(user: AccessTokenPayload, id: string, format: ReportExportFormat) {
    const report = await this.prisma.savedReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('Report not found');
    await this.assertVisible(user, report);
    const config = this.parseConfig(report.config as Record<string, unknown>);
    const results = await this.runConfig(user, config);
    return this.render(report.name, results, format);
  }

  async exportPreview(user: AccessTokenPayload, rawConfig: Record<string, unknown>, format: ReportExportFormat) {
    const config = this.parseConfig(rawConfig);
    const results = await this.runConfig(user, config);
    return this.render('Report Preview', results, format);
  }

  /** Used by ReportScheduleDeliveryService, which runs on behalf of a report's creator rather than a live request. */
  async renderForUser(
    user: AccessTokenPayload,
    reportName: string,
    config: ReportConfig,
    format: ReportExportFormat,
  ): Promise<{ buffer: Buffer; contentType: string; extension: string }> {
    const results = await this.runConfig(user, config);
    return this.render(reportName, results, format);
  }

  private async render(
    reportName: string,
    results: ReportRunResult[],
    format: ReportExportFormat,
  ): Promise<{ buffer: Buffer; contentType: string; extension: string }> {
    switch (format) {
      case 'csv':
        return { buffer: Buffer.from(toCsv(results), 'utf-8'), contentType: 'text/csv', extension: 'csv' };
      case 'xlsx':
        return {
          buffer: await toXlsx(reportName, results),
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          extension: 'xlsx',
        };
      case 'pdf':
        return { buffer: await toPdf(reportName, results), contentType: 'application/pdf', extension: 'pdf' };
    }
  }

  /**
   * Resolves the department set a user's report run is allowed to see (docs/05-FEATURES.md §3.1):
   * a department-scoped role is pinned to its own department(s) regardless of the config's own
   * filter; an org-wide role can filter to one department or leave it unset for everything.
   * Returns null for "no restriction" (org-wide, no filter picked).
   */
  private resolveDepartmentScope(user: AccessTokenPayload, filterDeptId?: string): string[] | null {
    if (filterDeptId) {
      if (!user.hasOrgWideRole) assertDepartmentScope(user, filterDeptId);
      return [filterDeptId];
    }
    return user.hasOrgWideRole ? null : user.departmentIds;
  }

  private async runConfig(user: AccessTokenPayload, config: ReportConfig): Promise<ReportRunResult[]> {
    const departmentIds = this.resolveDepartmentScope(user, config.filters.department_id);
    const { start, end } = resolveDateRange(config.date_range);
    const labels = await this.loadLabelMaps();

    const results: ReportRunResult[] = [];
    for (const metricKey of config.metrics) {
      results.push(await this.runMetric(metricKey, departmentIds, start, end, labels));
    }
    return results;
  }

  private async runMetric(
    metricKey: ReportMetricKey,
    departmentIds: string[] | null,
    start: Date,
    end: Date,
    labels: LabelMaps,
  ): Promise<ReportRunResult> {
    const isOrgLevelMetric = metricKey === 'task_counts_by_department';
    const where: Prisma.ReportAggregateCacheWhereInput = {
      metricKey,
      periodDate: { gte: start, lte: end },
    };
    if (isOrgLevelMetric) {
      where.departmentId = null;
      if (departmentIds) where.dimensionValue = { in: departmentIds };
    } else if (departmentIds) {
      where.departmentId = { in: departmentIds };
    }

    const rows = await this.prisma.reportAggregateCache.findMany({ where, orderBy: { periodDate: 'asc' } });
    const byDimension = new Map<string, { value: number; periodDate: Date }>();

    for (const row of rows) {
      if (FLOW_METRICS.has(metricKey)) {
        const existing = byDimension.get(row.dimensionValue);
        byDimension.set(row.dimensionValue, { value: (existing?.value ?? 0) + row.value, periodDate: row.periodDate });
      } else {
        const existing = byDimension.get(row.dimensionValue);
        if (!existing || row.periodDate >= existing.periodDate) {
          byDimension.set(row.dimensionValue, { value: row.value, periodDate: row.periodDate });
        }
      }
    }

    // Consolidate rows that share the same human-readable label (e.g. multiple deleted/unassigned users into a single N/A)
    const byLabel = new Map<string, { value: number; dimensionValue: string }>();
    for (const [dimensionValue, { value }] of byDimension.entries()) {
      const label = labelFor(metricKey, dimensionValue, labels);
      const existing = byLabel.get(label);
      if (existing) {
        existing.value += value;
      } else {
        byLabel.set(label, { value, dimensionValue });
      }
    }

    const resultRows = [...byLabel.entries()].map(([label, { value, dimensionValue }]) => ({
      dimension_label: label,
      dimension_value: dimensionValue,
      value,
    }));
    return { metric: metricKey, rows: resultRows };
  }

  private async loadLabelMaps(): Promise<LabelMaps> {
    const [departments, statuses, priorities, users] = await Promise.all([
      this.prisma.department.findMany({ select: { id: true, name: true, slug: true } }),
      this.prisma.workflowStatus.findMany({ select: { id: true, label: true, category: true } }),
      this.prisma.priorityDefinition.findMany({ select: { id: true, label: true, key: true } }),
      this.prisma.user.findMany({ select: { id: true, fullName: true, email: true } }),
    ]);

    const departmentMap = new Map<string, string>();
    for (const d of departments) {
      if (d.name) departmentMap.set(d.id, d.name);
      if (d.slug && d.name) departmentMap.set(d.slug, d.name);
    }

    const statusMap = new Map<string, string>();
    for (const s of statuses) {
      if (s.label) statusMap.set(s.id, s.label);
      if (s.category && s.label) statusMap.set(s.category, s.label);
    }

    const priorityMap = new Map<string, string>();
    for (const p of priorities) {
      if (p.label) priorityMap.set(p.id, p.label);
      if (p.key && p.label) priorityMap.set(p.key, p.label);
    }

    const userMap = new Map<string, string>();
    for (const u of users) {
      const name = u.fullName?.trim() || (u.email ? u.email.split('@')[0] : 'Team Member');
      userMap.set(u.id, name);
    }

    return {
      department: departmentMap,
      status: statusMap,
      priority: priorityMap,
      user: userMap,
    };
  }
}

interface LabelMaps {
  department: Map<string, string>;
  status: Map<string, string>;
  priority: Map<string, string>;
  user: Map<string, string>;
}

const USER_KEYED_METRICS = new Set<ReportMetricKey>(['task_counts_by_assignee', 'workload_distribution', 'time_tracked_minutes', 'calls_by_person', 'call_minutes_by_person']);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toTitleCase(str: string): string {
  return str
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function labelFor(metricKey: ReportMetricKey, dimensionValue: string, labels: LabelMaps): string {
  if (!dimensionValue || dimensionValue === 'null' || dimensionValue === 'unassigned') {
    return 'N/A';
  }
  if (dimensionValue === 'all') return 'All';

  if (metricKey === 'task_counts_by_status') {
    const found = labels.status.get(dimensionValue);
    if (found) return found;
    if (UUID_REGEX.test(dimensionValue)) return 'Other Status';
    return toTitleCase(dimensionValue);
  }

  if (metricKey === 'task_counts_by_department') {
    const found = labels.department.get(dimensionValue);
    if (found) return found;
    if (UUID_REGEX.test(dimensionValue)) return 'Other Department';
    return toTitleCase(dimensionValue);
  }

  if (metricKey === 'task_counts_by_priority') {
    const found = labels.priority.get(dimensionValue);
    if (found) return found;
    if (UUID_REGEX.test(dimensionValue)) return 'Other Priority';
    return toTitleCase(dimensionValue);
  }

  if (USER_KEYED_METRICS.has(metricKey)) {
    const found = labels.user.get(dimensionValue);
    if (found) return found;
    // If dimensionValue was a user ID that was unassigned or belongs to a former member, don't show raw UUID
    if (UUID_REGEX.test(dimensionValue)) return 'N/A';
    return toTitleCase(dimensionValue);
  }

  if (UUID_REGEX.test(dimensionValue)) return 'N/A';
  return toTitleCase(dimensionValue);
}

// India-standard fiscal year (April-March) — mirrors apps/web/src/components/DateRangePicker.tsx's
// FISCAL_YEAR_START_MONTH; no org-level fiscal-year-start setting exists yet to read instead.
const FISCAL_YEAR_START_MONTH = 3; // 0-indexed: April

function resolveDateRange(range: ReportDateRange): { start: Date; end: Date } {
  if ('start' in range) return { start: new Date(range.start), end: new Date(range.end) };

  // "today", "this month" and the other periods follow the date in India, also in the first hours of a day
  const now = new Date(Date.now() + 330 * 60_000);
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  const today = new Date(Date.UTC(y, m, d));
  const endOfDay = (date: Date) => new Date(date.getTime() + 24 * 60 * 60 * 1000 - 1);

  switch (range.preset) {
    case 'today':
      return { start: today, end: endOfDay(today) };
    case 'this_week': {
      const start = new Date(Date.UTC(y, m, d - today.getUTCDay()));
      return { start, end: endOfDay(new Date(start.getTime() + 6 * 24 * 60 * 60 * 1000)) };
    }
    case 'last_week': {
      const start = new Date(Date.UTC(y, m, d - today.getUTCDay() - 7));
      return { start, end: endOfDay(new Date(start.getTime() + 6 * 24 * 60 * 60 * 1000)) };
    }
    case 'this_month':
      return { start: new Date(Date.UTC(y, m, 1)), end: endOfDay(new Date(Date.UTC(y, m + 1, 0))) };
    case 'last_month':
      return { start: new Date(Date.UTC(y, m - 1, 1)), end: endOfDay(new Date(Date.UTC(y, m, 0))) };
    case 'this_quarter': {
      const qStart = Math.floor(m / 3) * 3;
      return { start: new Date(Date.UTC(y, qStart, 1)), end: endOfDay(new Date(Date.UTC(y, qStart + 3, 0))) };
    }
    case 'last_quarter': {
      const qStart = Math.floor(m / 3) * 3 - 3;
      return { start: new Date(Date.UTC(y, qStart, 1)), end: endOfDay(new Date(Date.UTC(y, qStart + 3, 0))) };
    }
    case 'this_year_calendar':
      return { start: new Date(Date.UTC(y, 0, 1)), end: endOfDay(new Date(Date.UTC(y, 11, 31))) };
    case 'this_year_fiscal': {
      const fyStartYear = m >= FISCAL_YEAR_START_MONTH ? y : y - 1;
      return {
        start: new Date(Date.UTC(fyStartYear, FISCAL_YEAR_START_MONTH, 1)),
        end: endOfDay(new Date(Date.UTC(fyStartYear + 1, FISCAL_YEAR_START_MONTH, 0))),
      };
    }
    default:
      // A saved report from before this preset set changed (e.g. the removed last_7_days/
      // last_30_days) — the DB row itself was never migrated, so this can still show up on a
      // report saved through the old UI. Fall back rather than returning undefined and crashing
      // whatever called resolveDateRange().
      return { start: new Date(Date.UTC(y, m, 1)), end: endOfDay(new Date(Date.UTC(y, m + 1, 0))) };
  }
}
