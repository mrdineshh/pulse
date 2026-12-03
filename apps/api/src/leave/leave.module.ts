import { Module } from '@nestjs/common';
import { LeaveController } from './leave.controller';
import { LeaveService } from './leave.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { TasksModule } from '../tasks/tasks.module';

@Module({
  imports: [NotificationsModule, TasksModule],
  controllers: [LeaveController],
  providers: [LeaveService],
})
export class LeaveModule {}
