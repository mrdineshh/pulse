import { Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { MonitoringService } from '../monitoring/monitoring.service';
import { WHATS_NEW } from './whats-new.content';
import { FEATURE_GUIDE } from './features.content';

/** The "What's new" window: what changed since the person last looked, in plain words, for their role. */
@ApiTags('whats-new')
@Controller('whats-new')
export class WhatsNewController {
  constructor(private readonly prisma: PrismaService, private readonly monitoring: MonitoringService) {}

  @Get()
  @RequirePermission('task.view')
  async get(@CurrentUser() user: AccessTokenPayload) {
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { whatsNewSeen: true } });
    const manager = (await this.monitoring.scopeOf(user)).kind !== 'self';
    const releases = WHATS_NEW.map((r) => ({ ...r, items: r.items.filter((i) => i.audience === 'all' || manager) }));
    const seen = me?.whatsNewSeen ?? null;
    // the full guide to everything Pulse does, for the person's role
    const features = FEATURE_GUIDE.map((g) => ({ ...g, items: g.items.filter((i) => i.audience === 'all' || manager) })).filter((g) => g.items.length > 0);
    return { releases, features, seen, unread: releases.filter((r) => !seen || r.id > seen).map((r) => r.id) };
  }

  @Post('seen')
  @RequirePermission('task.view')
  async seen(@CurrentUser() user: AccessTokenPayload) {
    const latest = WHATS_NEW[0]?.id ?? null;
    await this.prisma.user.update({ where: { id: user.sub }, data: { whatsNewSeen: latest } });
    return { seen: latest };
  }
}
