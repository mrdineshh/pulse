import { Body, Controller, Get, HttpCode, HttpStatus, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { NotificationsService } from '../notifications/notifications.service';

class CreateBugReportDto {
  @IsString()
  @MinLength(10)
  @MaxLength(5000)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  page_url?: string;

  @IsOptional()
  @IsString()
  /**
   * Base64-encoded image (JPEG, PNG, WebP, GIF). Images only, optional.
   * Stored as text in DB. No separate upload endpoint needed.
   * Max reasonable size: ~2MB base64 (~1.5MB image).
   */
  @MaxLength(4_000_000)
  screenshot_base64?: string;
}

class ResolveBugReportDto {
  @IsBoolean()
  resolved!: boolean;
}

@ApiTags('bug-reports')
@Controller('bug-reports')
export class BugReportsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Submit a bug report. Any authenticated user can submit; no special permission required.
   * Reports are stored in the DB for admin review only.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async submit(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateBugReportDto) {
    const report = await this.prisma.bugReport.create({
      data: {
        reporterId: user.sub,
        description: dto.description,
        pageUrl: dto.page_url,
        screenshotBase64: dto.screenshot_base64 ?? null,
      },
    });
    // every admin who handles bug reports is told at once, on any day and at any hour: in the app, on their desktop and by email
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    const snippet = dto.description.trim().replace(/\s+/g, ' ').slice(0, 160);
    const handlers = await this.prisma.user.findMany({
      where: { isActive: true, id: { not: user.sub }, roles: { some: { role: { OR: [{ name: 'Admin' }, { permissions: { some: { permission: { key: 'bug_report.manage' } } } }] } } } },
      select: { id: true },
    });
    for (const h of handlers) {
      await this.notifications.notify(h.id, 'bug_reported', { reporterName: me?.fullName ?? user.email, snippet, pageUrl: dto.page_url, link: '/admin/bug-reports', reportId: report.id }, ['in_app', 'email']);
    }
    return { success: true, message: 'Bug report submitted. Thank you for your feedback!' };
  }

  /**
   * List all bug reports — admin only.
   * Returns reports in reverse chronological order with reporter info.
   */
  @Get()
  @RequirePermission('bug_report.manage')
  async list(@CurrentUser() _user: AccessTokenPayload) {
    const reports = await this.prisma.bugReport.findMany({
      orderBy: { createdAt: 'desc' },
      // the pictures are big, so they are left out here and load one at a time from GET :id/screenshot
      select: {
        id: true, description: true, pageUrl: true, createdAt: true, resolvedAt: true, reporterId: true,
        reporter: { select: { id: true, fullName: true, email: true, avatarUrl: true } },
      },
      take: 200,
    });
    const withPicture = new Set((await this.prisma.bugReport.findMany({ where: { id: { in: reports.map((r) => r.id) }, screenshotBase64: { not: null } }, select: { id: true } })).map((r) => r.id));
    return reports.map((r) => ({
      id: r.id,
      description: r.description,
      page_url: r.pageUrl,
      pageUrl: r.pageUrl,
      has_screenshot: withPicture.has(r.id),
      created_at: r.createdAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      resolved_at: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      is_resolved: r.resolvedAt !== null,
      reporter: r.reporter
        ? {
            id: r.reporter.id,
            full_name: r.reporter.fullName,
            fullName: r.reporter.fullName,
            email: r.reporter.email,
            avatar_url: r.reporter.avatarUrl,
            avatarUrl: r.reporter.avatarUrl,
          }
        : {
            id: r.reporterId,
            full_name: 'Anonymous User',
            fullName: 'Anonymous User',
            email: '—',
            avatar_url: null,
            avatarUrl: null,
          },
    }));
  }

  /** One report's picture, loaded only when an admin opens that report. */
  @Get(':id/screenshot')
  @RequirePermission('bug_report.manage')
  async screenshot(@Param('id') id: string) {
    const r = await this.prisma.bugReport.findUnique({ where: { id }, select: { screenshotBase64: true } });
    if (!r) throw new NotFoundException('Bug report not found');
    return { screenshot_base64: r.screenshotBase64 };
  }

  /** Mark a report as fixed (or reopen it) so the open list only shows what still needs attention. */
  @Patch(':id/resolve')
  @RequirePermission('bug_report.manage')
  async resolve(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: ResolveBugReportDto) {
    const existing = await this.prisma.bugReport.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Bug report not found');
    await this.prisma.bugReport.update({
      where: { id },
      data: dto.resolved ? { resolvedAt: new Date(), resolvedById: user.sub } : { resolvedAt: null, resolvedById: null },
    });
    return { success: true, resolved: dto.resolved };
  }
}
