import { Module } from '@nestjs/common';
import { HolidayCalendarsModule } from '../holiday-calendars/holiday-calendars.module';
import { TaskStatsService } from './task-stats.service';

@Module({
  imports: [HolidayCalendarsModule],
  providers: [TaskStatsService],
  exports: [TaskStatsService],
})
export class TaskStatsModule {}
