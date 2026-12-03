import { Module } from '@nestjs/common';
import { BugReportsController } from './bug-reports.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [BugReportsController],
})
export class BugReportsModule {}
