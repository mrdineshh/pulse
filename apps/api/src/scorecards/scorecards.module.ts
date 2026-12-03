import { Module } from '@nestjs/common';
import { ScorecardsController } from './scorecards.controller';
import { ScorecardsService } from './scorecards.service';
import { LeadershipService } from './leadership.service';
import { HolidayCalendarsModule } from '../holiday-calendars/holiday-calendars.module';

@Module({
  imports: [HolidayCalendarsModule],
  controllers: [ScorecardsController],
  providers: [ScorecardsService, LeadershipService],
  exports: [ScorecardsService, LeadershipService],
})
export class ScorecardsModule {}
