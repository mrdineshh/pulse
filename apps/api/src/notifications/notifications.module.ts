import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { MailService } from './mail/mail.service';
import { WebPushService } from './push/web-push.service';
import { DevicePushService } from './push/device-push.service';

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, MailService, WebPushService, DevicePushService],
  exports: [NotificationsService, MailService, WebPushService, DevicePushService],
})
export class NotificationsModule {}
