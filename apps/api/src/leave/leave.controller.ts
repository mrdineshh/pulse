import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { LeaveService } from './leave.service';

class TellLeaveDto {
  @IsString() from_date!: string;
  @IsString() to_date!: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

@ApiTags('leave')
@Controller('leave')
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get('mine')
  @RequirePermission('task.view')
  mine(@CurrentUser() user: AccessTokenPayload) {
    return this.leave.list(user.sub);
  }

  @Post()
  @RequirePermission('task.view')
  tell(@CurrentUser() user: AccessTokenPayload, @Body() dto: TellLeaveDto) {
    return this.leave.tell(user, dto);
  }

  @Delete(':id')
  @RequirePermission('task.view')
  cancel(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.leave.cancel(user, id);
  }
}
