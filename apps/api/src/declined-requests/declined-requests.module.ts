import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { TasksModule } from '../tasks/tasks.module';
import { CallsModule } from '../calls/calls.module';
import { DeclinedRequestsController } from './declined-requests.controller';
import { DeclinedRequestsService } from './declined-requests.service';

@Module({
  imports: [NotificationsModule, TasksModule, CallsModule],
  controllers: [DeclinedRequestsController],
  providers: [DeclinedRequestsService],
})
export class DeclinedRequestsModule {}
