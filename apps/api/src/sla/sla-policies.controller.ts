import { Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { CreateSLAPolicyDto, UpdateSLAPolicyDto } from './dto/sla-policy.dto';
import { SlaService, SlaStatus } from './sla.service';
import { doingWhere } from '../common/team.util';

/**
 * SLA policies (docs/05-FEATURES.md §2.2): Admins set how fast work should start and finish, per
 * priority and/or department, in working time. Tasks are matched to a policy automatically and
 * measured against it; the summary shows how the organisation is doing.
 */
@ApiTags('sla')
@Controller('sla-policies')
export class SLAPoliciesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sla: SlaService,
  ) {}

  @Get()
  @RequirePermission('sla.view')
  list(@Query('department_id') departmentId?: string, @Query('include_inactive') includeInactive?: string) {
    return this.prisma.sLAPolicy.findMany({
      where: {
        ...(departmentId ? { OR: [{ departmentId }, { departmentId: null }] } : {}),
        ...(includeInactive === 'true' ? {} : { isActive: true }),
      },
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Live compliance picture. Org-wide roles see everything; managers see their departments;
   * everyone else sees only the work assigned to them.
   */
  @Get('summary')
  async summary(@CurrentUser() user: AccessTokenPayload) {
    await this.sla.maintain();
    const canSeeDept = user.permissions.includes('task.delete'); // Admin / Head / Manager
    const scope: Prisma.TaskWhereInput = user.hasOrgWideRole
      ? {}
      : canSeeDept
        ? { departmentId: { in: user.departmentIds } }
        : { AND: [doingWhere(user.sub)] };

    const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const tasks = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        slaPolicyId: { not: null },
        status: { category: { not: 'cancelled' } },
        OR: [{ completedAt: null }, { completedAt: { gte: since } }],
        ...scope,
      },
      include: {
        slaPolicy: true,
        status: { select: { category: true, label: true } },
        assignee: { select: { fullName: true } },
        priority: { select: { label: true, color: true } },
        department: { select: { name: true } },
      },
    });

    const counts: Record<SlaStatus, number> = { on_track: 0, at_risk: 0, breached: 0, met: 0, late: 0, paused: 0 };
    const byPolicy = new Map<string, { policy_id: string; name: string; open: number; met: number; late: number; breached: number }>();
    const attention: any[] = [];

    for (const t of tasks) {
      if (!t.slaPolicy) continue;
      const info = this.sla.evaluate(t, t.slaPolicy);
      // The resolution clock is the headline; a missed response on open work also needs a look.
      const worst = info.resolution.status === 'on_track' && info.response.status === 'breached' ? info.response : info.resolution;
      counts[info.resolution.status]++;
      const row =
        byPolicy.get(t.slaPolicy.id) ??
        { policy_id: t.slaPolicy.id, name: t.slaPolicy.name, open: 0, met: 0, late: 0, breached: 0 };
      if (info.resolution.status === 'met') row.met++;
      else if (info.resolution.status === 'late') row.late++;
      else {
        row.open++;
        if (info.resolution.status === 'breached') row.breached++;
      }
      byPolicy.set(t.slaPolicy.id, row);

      if (worst.status === 'breached' || worst.status === 'at_risk') {
        attention.push({
          task_id: t.id,
          title: t.title,
          assignee: t.assignee?.fullName ?? null,
          department: t.department?.name ?? null,
          priority: t.priority?.label ?? null,
          priority_color: t.priority?.color ?? null,
          status_label: t.status.label,
          policy: t.slaPolicy.name,
          clock: worst === info.response ? 'response' : 'resolution',
          percent: worst.percent,
          state: worst.status,
          remaining_minutes: worst.remaining_minutes,
        });
      }
    }

    const finished = counts.met + counts.late;
    return {
      totals: {
        tracked: tasks.length,
        on_track: counts.on_track,
        paused: counts.paused,
        at_risk: counts.at_risk,
        breached: counts.breached,
        met: counts.met,
        late: counts.late,
        met_rate: finished > 0 ? Math.round((counts.met / finished) * 100) : null,
      },
      by_policy: [...byPolicy.values()].map((p) => ({
        ...p,
        met_rate: p.met + p.late > 0 ? Math.round((p.met / (p.met + p.late)) * 100) : null,
      })),
      attention: attention.sort((a, b) => b.percent - a.percent).slice(0, 25),
    };
  }

  @Post()
  @RequirePermission('sla.manage')
  async create(@Body() dto: CreateSLAPolicyDto) {
    const policy = await this.prisma.sLAPolicy.create({
      data: {
        name: dto.name,
        departmentId: dto.department_id ?? null,
        priorityId: dto.priority_id ?? null,
        responseTimeMinutes: dto.response_time_minutes,
        resolutionTimeMinutes: dto.resolution_time_minutes,
        escalationRules: (dto.escalation_rules ?? []) as unknown as Prisma.InputJsonValue,
      },
    });
    return policy;
  }

  @Patch(':id')
  @RequirePermission('sla.manage')
  async update(@Param('id') id: string, @Body() dto: UpdateSLAPolicyDto) {
    const existing = await this.prisma.sLAPolicy.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('SLA policy not found');
    return this.prisma.sLAPolicy.update({
      where: { id },
      data: {
        name: dto.name,
        departmentId: dto.department_id,
        priorityId: dto.priority_id,
        responseTimeMinutes: dto.response_time_minutes,
        resolutionTimeMinutes: dto.resolution_time_minutes,
        escalationRules: dto.escalation_rules as unknown as Prisma.InputJsonValue | undefined,
        isActive: dto.is_active,
      },
    });
  }

  @Delete(':id')
  @RequirePermission('sla.manage')
  async deactivate(@Param('id') id: string) {
    const existing = await this.prisma.sLAPolicy.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('SLA policy not found');
    // Tasks already measured against it fall back to re-matching on the next maintenance pass.
    await this.prisma.task.updateMany({ where: { slaPolicyId: id }, data: { slaPolicyId: null } });
    await this.prisma.sLAPolicy.delete({ where: { id } });
    return { success: true };
  }
}
