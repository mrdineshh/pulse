import { Body, Controller, Get, Headers, Param, Patch, Post, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ApiTags } from '@nestjs/swagger';
import { NotificationsService } from './notifications.service';
import { WebPushService } from './push/web-push.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';

class WebPushSubscribeDto {
  @IsString()
  @MaxLength(1000)
  endpoint!: string;

  @IsString()
  @MaxLength(300)
  p256dh!: string;

  @IsString()
  @MaxLength(300)
  auth!: string;
}

class WebPushUnsubscribeDto {
  @IsString()
  @MaxLength(1000)
  endpoint!: string;
}

class BroadcastDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  message!: string;

  /** An in-app path to open when the notification is clicked, e.g. /tasks?view=calls */
  @IsOptional()
  @Matches(/^\/[A-Za-z0-9/_\-?=&.#%]*$/, { message: 'link must be a path inside Pulse, such as /tasks?view=calls' })
  link?: string;

  @IsOptional()
  @IsBoolean()
  everyone?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  department_ids?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  user_ids?: string[];

  /** Also send it by email (in-app only by default). */
  @IsOptional()
  @IsBoolean()
  email?: boolean;
}

@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly prisma: PrismaService,
    private readonly webPush: WebPushService,
  ) {}

  /** The public key a browser needs to subscribe to push alerts. */
  @Get('web-push/key')
  async webPushKey() {
    return { public_key: await this.webPush.publicKey() };
  }

  @Post('web-push/subscribe')
  webPushSubscribe(@CurrentUser() user: AccessTokenPayload, @Body() dto: WebPushSubscribeDto, @Headers('user-agent') ua?: string) {
    return this.webPush.subscribe(user.sub, { endpoint: dto.endpoint, p256dh: dto.p256dh, auth: dto.auth }, ua);
  }

  @Post('web-push/unsubscribe')
  webPushUnsubscribe(@CurrentUser() user: AccessTokenPayload, @Body() dto: WebPushUnsubscribeDto) {
    return this.webPush.unsubscribe(user.sub, dto.endpoint);
  }

  /** Sends a test alert to every browser the caller has registered. */
  @Post('web-push/test')
  async webPushTest(@CurrentUser() user: AccessTokenPayload) {
    const delivered = await this.webPush.sendToUser(user.sub, { title: 'Pulse test alert', body: 'Alerts are working on this device.', url: '/notifications', tag: `test-${Date.now()}` });
    return { delivered, devices: await this.webPush.count(user.sub) };
  }

  /** Admin only: send a message to everyone, some departments, or chosen people. */
  @Post('broadcast')
  @RequirePermission('announcement.send')
  async broadcast(@CurrentUser() user: AccessTokenPayload, @Body() dto: BroadcastDto) {
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    return this.notifications.broadcast(
      { id: user.sub, name: me?.fullName ?? user.email },
      { title: dto.title.trim(), message: dto.message.trim(), link: dto.link, everyone: dto.everyone, departmentIds: dto.department_ids, userIds: dto.user_ids, email: dto.email },
    );
  }

  @Get()
  list(@CurrentUser() user: AccessTokenPayload, @Query('unread') unread?: string) {
    return this.notifications.list(user.sub, unread === 'true');
  }

  @Patch(':id/read')
  markRead(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.notifications.markRead(user.sub, id);
  }

  @Patch('clear-all')
  clearAll(@CurrentUser() user: AccessTokenPayload, @Query('only_read') onlyRead?: string) {
    return this.notifications.clearAll(user.sub, onlyRead === 'true');
  }

  @Patch(':id/clear')
  clear(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.notifications.clear(user.sub, id);
  }

  @Patch('read-all')
  markAllRead(@CurrentUser() user: AccessTokenPayload) {
    return this.notifications.markAllRead(user.sub);
  }
}
