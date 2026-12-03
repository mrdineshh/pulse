import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { DeclinedRequestsService, type DeclinedKind } from './declined-requests.service';

class ApproveDeclinedDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

@ApiTags('declined-requests')
@Controller('declined-requests')
export class DeclinedRequestsController {
  constructor(private readonly declined: DeclinedRequestsService) {}

  /** Admin only: every request that was declined and could still be approved. */
  @Get()
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.declined.list(user);
  }

  @Post(':kind/:id/approve')
  approve(@CurrentUser() user: AccessTokenPayload, @Param('kind') kind: DeclinedKind, @Param('id') id: string, @Body() dto: ApproveDeclinedDto) {
    return this.declined.approve(user, kind, id, dto?.note);
  }
}
