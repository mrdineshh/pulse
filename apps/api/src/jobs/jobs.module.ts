import { HolidayCalendarsModule } from '../holiday-calendars/holiday-calendars.module';
import { Module } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module';
import { SLAModule } from '../sla/sla.module';
import { ReportsModule } from '../reports/reports.module';
import { RemindersModule } from '../reminders/reminders.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { JobsController } from './jobs.controller';

@Module({
  imports: [TasksModule, SLAModule, ReportsModule, HolidayCalendarsModule, RemindersModule, NotificationsModule],
  controllers: [JobsController],
})
export class JobsModule {}
