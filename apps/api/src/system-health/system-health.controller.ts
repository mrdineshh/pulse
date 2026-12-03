import { aiUsageSummary } from './ai-usage';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, MaxLength, Max, Min, ValidateNested } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { IssuesService } from './issues.service';
import { ChecksService } from './checks.service';
import { TriageService } from './triage.service';
import { RouteStatsService } from './route-stats.service';
import { DigestService } from './digest.service';
import { AliasesService } from './aliases.service';
import { AssistantLogService } from './assistant-log.service';
import { issueSink } from './issue-sink';
import { getState } from './health-state';
import { PrismaService } from '../prisma/prisma.service';

/** Keeps the first `max` characters of a text. */
const Cut = (max: number) => Transform(({ value }) => (typeof value === 'string' ? value.slice(0, max) : value));

class ClientEventDto {
  /** error | render | rejection (the page broke), request (the server could not be reached), slow (a call took very long) */
  @IsIn(['error', 'render', 'rejection', 'request', 'slow'])
  kind!: 'error' | 'render' | 'rejection' | 'request' | 'slow';

  @Cut(1000) @IsString() @MaxLength(1000)
  message!: string;

  // a long text is cut short here, never a reason to lose the report (page crashes have very long ones)
  @Cut(6000) @IsOptional() @IsString() @MaxLength(6000) stack?: string;
  @Cut(300) @IsOptional() @IsString() @MaxLength(300) page?: string;
  @Cut(200) @IsOptional() @IsString() @MaxLength(200) route?: string;
  @Cut(3000) @IsOptional() @IsString() @MaxLength(3000) component_stack?: string;
  @IsOptional() @IsInt() @Min(0) @Max(999) status?: number;
  @IsOptional() @IsInt() @Min(0) @Max(600000) duration_ms?: number;
  @IsOptional() @IsString() @MaxLength(60) release?: string;
  @IsOptional() @IsString() @MaxLength(80) request_id?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(120, { each: true }) breadcrumbs?: string[];
}

export class ClientReportDto {
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ClientEventDto)
  events!: ClientEventDto[];
}

class StatusDto {
  @IsIn(['new', 'investigating', 'fixed', 'ignored'])
  status!: string;

  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class AliasDto {
  @IsIn(['department', 'person'])
  kind!: string;

  @IsString() @MaxLength(80) alias!: string;
  @IsString() @MaxLength(80) target_id!: string;
}

class ReviewDto {
  /** left = the answer was right or not worth fixing; fixed = it was fixed; open = look at it again */
  @IsIn(['left', 'fixed', 'open'])
  review!: 'left' | 'fixed' | 'open';

  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

const roleOf = (u: AccessTokenPayload) => (u.permissions.includes('department.manage') ? 'Admin' : u.permissions.includes('task.delete') ? 'Manager or head' : 'Employee');

/**
 * System health. Everyone's browser reports problems here (small, throttled, scrubbed); only admins (the people who handle bug reports) read them.
 */
@ApiTags('system-health')
@Controller('system-health')
export class SystemHealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly issues: IssuesService,
    private readonly checks: ChecksService,
    private readonly triage: TriageService,
    private readonly stats: RouteStatsService,
    private readonly digest: DigestService,
    private readonly aliases: AliasesService,
    private readonly log: AssistantLogService,
  ) {}

  /** Problems seen in a person's browser. Any signed-in person may send them; nothing comes back that they could abuse. */
  @Post('client-errors')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  report(@CurrentUser() user: AccessTokenPayload, @Body() dto: ClientReportDto) {
    for (const e of dto.events) {
      issueSink.report({
        source: e.kind === 'request' ? 'request' : e.kind === 'slow' ? 'slow' : 'browser',
        message: e.message,
        stack: e.stack ?? null,
        page: e.page ?? null,
        route: e.route ?? e.page ?? null,
        userId: user.sub,
        roleName: roleOf(user),
        requestId: e.request_id ?? null,
        statusCode: e.status ?? null,
        durationMs: e.duration_ms ?? null,
        release: e.release ?? null,
        context: { kind: e.kind, ...(e.component_stack ? { component_stack: e.component_stack } : {}), ...(e.breadcrumbs?.length ? { last_actions: e.breadcrumbs } : {}) },
      });
    }
    return { accepted: dto.events.length };
  }

  // ------------------------------------------------------------------------------------------------ admin reading

  @Get('overview')
  @RequirePermission('bug_report.manage')
  async overview() {
    const [overview, checks, perf, misses, budget, digest] = await Promise.all([
      this.issues.overview(),
      this.checks.latest(),
      this.stats.summary(24),
      this.prisma.assistantInteraction.count({ where: { flagged: true, review: 'open' } }),
      this.triage.budget(),
      getState<{ day?: string }>(this.prisma, 'digest.last', {}),
    ]);
    const beat = await getState<{ at?: string }>(this.prisma, 'jobs.lastTick', {});
    const lastEvent = await this.prisma.systemIssueEvent.findFirst({ orderBy: { occurredAt: 'desc' }, select: { occurredAt: true } });
    return {
      ...overview,
      checks,
      performance: { calls: perf.calls, error_rate_pct: perf.error_rate_pct, average_ms: perf.average_ms },
      assistant_open: misses,
      pipeline: {
        capturing: { on: true, last_event_at: lastEvent?.occurredAt ?? null, dropped: this.issues.droppedReports() },
        analysis: budget,
        checks: { last_run_at: checks?.started_at ?? null, ok: checks?.ok ?? null },
        scheduler: { last_tick_at: beat.at ?? null, applicable: !(process.env.RUN_INLINE_JOBS === 'false' && !process.env.K_REVISION) },
        digest: { last_sent_day: digest.day ?? null },
      },
    };
  }

  /** What the AI has cost this month, by purpose, and where the month is heading. */
  @Get('ai-usage')
  @RequirePermission('bug_report.manage')
  async aiUsage() {
    return { ...(await aiUsageSummary(this.prisma)), analysis: await this.triage.budget() };
  }

  @Get('issues')
  @RequirePermission('bug_report.manage')
  list(@Query('status') status?: string, @Query('severity') severity?: string, @Query('source') source?: string, @Query('q') q?: string, @Query('days') days?: string, @Query('page') page?: string) {
    return this.issues.list({ status, severity, source, q: q?.slice(0, 100), days: days ? Math.min(365, Math.max(1, Number(days) || 0)) || undefined : undefined, page: page ? Number(page) : 1 });
  }

  @Get('issues/:id')
  @RequirePermission('bug_report.manage')
  async detail(@Param('id') id: string) {
    const d = await this.issues.detail(id);
    if (!d) throw new NotFoundException('That issue is gone.');
    return { ...d, analysis_budget: await this.triage.budget() };
  }

  @Patch('issues/:id/status')
  @RequirePermission('bug_report.manage')
  async setStatus(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: StatusDto) {
    const row = await this.issues.setStatus(id, user.sub, dto.status, dto.note).catch(() => null);
    if (!row) throw new NotFoundException('That issue is gone.');
    return { id: row.id, status: row.status, status_note: row.statusNote };
  }

  @Post('issues/:id/analyze')
  @RequirePermission('bug_report.manage')
  @HttpCode(HttpStatus.OK)
  async analyse(@Param('id') id: string) {
    try {
      const a = await this.triage.analyse(id);
      if (!a) throw new BadRequestException('The AI could not produce an analysis this time. Try again in a moment.');
      return { analysis: a, budget: await this.triage.budget() };
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException((e as Error).message);
    }
  }

  @Get('checks')
  @RequirePermission('bug_report.manage')
  async checkStatus() {
    return { latest: await this.checks.latest(), history: await this.checks.history(20) };
  }

  @Post('checks/run')
  @RequirePermission('bug_report.manage')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async runChecks() {
    return this.checks.run('manual');
  }

  @Get('performance')
  @RequirePermission('bug_report.manage')
  performance(@Query('hours') hours?: string) {
    return this.stats.summary(Math.min(168, Math.max(1, Number(hours) || 24)));
  }

  @Post('digest/send')
  @RequirePermission('bug_report.manage')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  sendDigest() {
    return this.digest.send(true);
  }

  // ------------------------------------------------------------------------------------------------ assistant

  @Get('assistant/log/summary')
  @RequirePermission('bug_report.manage')
  logSummary(@Query('days') days?: string) {
    return this.log.summary(Math.min(90, Math.max(1, Number(days) || 7)));
  }

  @Get('assistant/log')
  @RequirePermission('bug_report.manage')
  logList(@Query('outcome') outcome?: string, @Query('review') review?: string, @Query('q') q?: string, @Query('days') days?: string, @Query('page') page?: string) {
    return this.log.list({ outcome, review, text: q?.slice(0, 100), days: days ? Math.min(90, Math.max(1, Number(days) || 0)) || undefined : undefined, page: page ? Number(page) : 1 });
  }

  @Post('assistant/log/:id/teach')
  @RequirePermission('bug_report.manage')
  @HttpCode(HttpStatus.OK)
  teach(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: AliasDto) {
    return this.log.teach(id, { kind: dto.kind, alias: dto.alias, targetId: dto.target_id }, user.sub);
  }

  @Post('assistant/log/:id/review')
  @RequirePermission('bug_report.manage')
  @HttpCode(HttpStatus.OK)
  reviewAnswer(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: ReviewDto) {
    return this.log.review(id, user.sub, dto.review, dto.note);
  }

  @Get('aliases')
  @RequirePermission('bug_report.manage')
  aliasList() {
    return this.aliases.list();
  }

  @Post('aliases')
  @RequirePermission('bug_report.manage')
  aliasCreate(@CurrentUser() user: AccessTokenPayload, @Body() dto: AliasDto) {
    return this.aliases.create({ kind: dto.kind, alias: dto.alias, targetId: dto.target_id }, user.sub);
  }

  @Delete('aliases/:id')
  @RequirePermission('bug_report.manage')
  aliasRemove(@Param('id') id: string) {
    return this.aliases.remove(id);
  }

  @Get('alias-targets')
  @RequirePermission('bug_report.manage')
  aliasTargets(@Query('kind') kind = 'department', @Query('q') q = '') {
    return this.aliases.targets(kind, q.slice(0, 60));
  }
}
