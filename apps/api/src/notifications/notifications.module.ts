import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { MailService } from './mail/mail.service';
import { PushService } from './push/push.service';
import { WebPushService } from './push/web-push.service';

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, MailService, PushService, WebPushService],
  exports: [NotificationsService, MailService, PushService, WebPushService],
})
export class NotificationsModule {}
