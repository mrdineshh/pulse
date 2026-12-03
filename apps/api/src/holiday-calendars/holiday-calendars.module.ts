import { Module } from '@nestjs/common';
import { HolidayCalendarsController } from './holiday-calendars.controller';
import { HolidayCalendarsService } from './holiday-calendars.service';
import { HolidaySyncService } from './holiday-sync.service';

@Module({
  controllers: [HolidayCalendarsController],
  providers: [HolidayCalendarsService, HolidaySyncService],
  exports: [HolidayCalendarsService, HolidaySyncService],
})
export class HolidayCalendarsModule {}
