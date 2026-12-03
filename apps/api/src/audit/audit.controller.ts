import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { AuditService, type ActivityInput } from './audit.service';

const KINDS = new Set(['click', 'page']);
const date = (v?: string) => {
  if (!v) return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new BadRequestException(`"${v}" is not a valid date`);
  return d;
};

/** Receives what people click and the pages they open (sent in small batches by the app), and lets admins read the whole log. */
@ApiExcludeController()
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  /** The app sends what it saw in batches. Every person may send, but only about themselves. */
  @Post('events')
  @SkipThrottle()
  @HttpCode(202)
  async events(@CurrentUser() user: AccessTokenPayload, @Req() req: Request, @Body() body: { events?: unknown[]; session_id?: string }) {
    const list = Array.isArray(body?.events) ? body.events.slice(0, 100) : [];
    const now = Date.now();
    const inputs: ActivityInput[] = [];
    for (const raw of list) {
      const e = (raw ?? {}) as Record<string, unknown>;
      if (typeof e.kind !== 'string' || !KINDS.has(e.kind) || typeof e.action !== 'string') continue;
      // the person's own clock, but never from the future and never older than a day (a wrong clock must not scramble the log)
      let at = typeof e.at === 'string' ? new Date(e.at).getTime() : now;
      if (!Number.isFinite(at) || at > now + 60_000 || at < now - 86_400_000) at = now;
      inputs.push({
        occurredAt: new Date(at),
        userId: user.sub,
        kind: e.kind as 'click' | 'page',
        action: e.action,
        path: typeof e.path === 'string' ? e.path : null,
        target: typeof e.target === 'string' ? e.target : null,
        detail: e.detail && typeof e.detail === 'object' ? (e.detail as Record<string, unknown>) : null,
        ip: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
        sessionId: typeof body.session_id === 'string' ? body.session_id : null,
      });
    }
    const saved = await this.audit.recordMany(inputs);
    return { saved };
  }

  @Get('activity')
  @RequirePermission('audit.view')
  list(
    @Query('user_id') userId?: string,
    @Query('kind') kind?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
    @Query('path') path?: string,
    @Query('errors_only') errorsOnly?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.audit.list({ userId: userId || undefined, kind: kind || undefined, from: date(from), to: date(to), q: q || undefined, path: path || undefined, errorsOnly: errorsOnly === 'true', page: Number(page) || 1, limit: Number(limit) || 100 });
  }

  @Get('people')
  @RequirePermission('audit.view')
  people() {
    return this.audit.people();
  }
}
