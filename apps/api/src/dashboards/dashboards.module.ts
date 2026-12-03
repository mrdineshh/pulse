import { Module } from '@nestjs/common';
import { DashboardsController } from './dashboards.controller';
import { TaskStatsModule } from '../stats/task-stats.module';
import { HolidayCalendarsModule } from '../holiday-calendars/holiday-calendars.module';
import { RbacModule } from '../rbac/rbac.module';
import { ScorecardsModule } from '../scorecards/scorecards.module';

@Module({
  imports: [TaskStatsModule, HolidayCalendarsModule, RbacModule, ScorecardsModule],
  controllers: [DashboardsController],
})
export class DashboardsModule {}
