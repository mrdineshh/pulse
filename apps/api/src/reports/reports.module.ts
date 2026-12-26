import { Module } from '@nestjs/common';
import { RbacModule } from '../rbac/rbac.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TaskStatsModule } from '../stats/task-stats.module';
import { ScorecardsModule } from '../scorecards/scorecards.module';
import { ReportAggregationService } from './report-aggregation.service';
import { ReportMetricsController } from './report-metrics.controller';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ReportSchedulesController } from './report-schedules.controller';
import { ReportSchedulesService } from './report-schedules.service';
import { ReportScheduleDeliveryService } from './report-schedule-delivery.service';

@Module({
  imports: [RbacModule, NotificationsModule, TaskStatsModule, ScorecardsModule],
  controllers: [ReportMetricsController, ReportsController, ReportSchedulesController],
  providers: [ReportAggregationService, ReportsService, ReportSchedulesService, ReportScheduleDeliveryService],
  exports: [ReportAggregationService, ReportScheduleDeliveryService],
})
export class ReportsModule {}
