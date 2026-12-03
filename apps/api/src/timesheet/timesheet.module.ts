import { Module } from '@nestjs/common';
import { TimesheetController } from './timesheet.controller';
import { TimesheetService } from './timesheet.service';
import { HolidayCalendarsModule } from '../holiday-calendars/holiday-calendars.module';
import { ScorecardsModule } from '../scorecards/scorecards.module';

@Module({
  imports: [HolidayCalendarsModule, ScorecardsModule],
  controllers: [TimesheetController],
  providers: [TimesheetService],
  exports: [TimesheetService],
})
export class TimesheetModule {}
