import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ScorecardsModule } from '../scorecards/scorecards.module';
import { RemindersService } from './reminders.service';
import { WeeklyService } from './weekly.service';

@Module({
  imports: [NotificationsModule, ScorecardsModule],
  providers: [RemindersService, WeeklyService],
  exports: [RemindersService],
})
export class RemindersModule {}
