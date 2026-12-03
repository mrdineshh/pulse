import { Module } from '@nestjs/common';
import { RbacService } from './rbac.service';
import { RolesController } from './roles.controller';
import { UserAccessController } from './user-access.controller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [RolesController, UserAccessController],
  providers: [RbacService],
  exports: [RbacService],
})
export class RbacModule {}
