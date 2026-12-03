import { Global, Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { VertexClient } from '../assistant/vertex.client';
import { IssuesService } from './issues.service';
import { ChecksService } from './checks.service';
import { TriageService } from './triage.service';
import { RouteStatsService } from './route-stats.service';
import { DigestService } from './digest.service';
import { AliasesService } from './aliases.service';
import { AssistantLogService } from './assistant-log.service';
import { SystemHealthController } from './system-health.controller';

/**
 * Watches the whole app: records every problem (also the ones nobody reports), groups and explains them with the AI model, runs self-checks,
 * times every call, and tells admins. Global so the scheduler, the assistant and the request pipeline can use it without wiring.
 */
@Global()
@Module({
  imports: [NotificationsModule],
  controllers: [SystemHealthController],
  providers: [VertexClient, IssuesService, ChecksService, TriageService, RouteStatsService, DigestService, AliasesService, AssistantLogService],
  exports: [IssuesService, ChecksService, TriageService, RouteStatsService, DigestService, AliasesService, AssistantLogService, VertexClient],
})
export class SystemHealthModule {}
