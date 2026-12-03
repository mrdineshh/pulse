import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { RecognitionService } from './recognition.service';

class GiveKudosDto {
  @IsUUID()
  to_user_id!: string;

  @IsString()
  @MaxLength(400)
  message!: string;

  @IsOptional()
  @IsUUID()
  task_id?: string;
}

@ApiTags('recognition')
@Controller('recognition')
export class RecognitionController {
  constructor(private readonly recognition: RecognitionService) {}

  @Post('kudos')
  @RequirePermission('recognition.give')
  give(@CurrentUser() user: AccessTokenPayload, @Body() dto: GiveKudosDto) {
    return this.recognition.give(user, dto.to_user_id, dto.message, dto.task_id);
  }

  @Get(':userId')
  @RequirePermission('task.view')
  forUser(@CurrentUser() user: AccessTokenPayload, @Param('userId') userId: string, @Query('start') start?: string, @Query('end') end?: string) {
    const s = start ? new Date(start) : null;
    const e = end ? new Date(end) : null;
    return this.recognition.forUser(user, userId, s && e && !Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) ? { start: s, end: e } : undefined);
  }
}
