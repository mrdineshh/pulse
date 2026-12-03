import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { RequestRemindersService, REQUEST_KINDS, type RequestKind } from './request-reminders.service';

class RemindDto {
  @IsIn(REQUEST_KINDS)
  kind!: RequestKind;

  @IsString()
  @MaxLength(64)
  id!: string;
}

@ApiTags('request-reminders')
@Controller('request-reminders')
export class RequestRemindersController {
  constructor(private readonly reminders: RequestRemindersService) {}

  /** Everything this person asked for that is still waiting, with when each can be reminded. */
  @Get('mine')
  @RequirePermission('task.view')
  mine(@CurrentUser() user: AccessTokenPayload) {
    return this.reminders.mine(user);
  }

  @Post()
  @RequirePermission('task.view')
  remind(@CurrentUser() user: AccessTokenPayload, @Body() dto: RemindDto) {
    return this.reminders.remind(user, dto.kind, dto.id);
  }
}
