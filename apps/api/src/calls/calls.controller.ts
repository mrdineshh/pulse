import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { CallsService } from './calls.service';
import { CallChangeRequestDto, CallOvertimeDto, DecideCallOvertimeDto, ConvertTasksToCallsDto, CreateCallDto, DecideCallChangeDto, UpdateCallDto } from './dto/call.dto';

@ApiTags('calls')
@Controller('calls')
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Get()
  list(
    @CurrentUser() user: AccessTokenPayload,
    @Query('department_id') department_id?: string,
    @Query('owner_id') owner_id?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('pending_details') pending_details?: string,
    @Query('q') q?: string,
  ) {
    return this.calls.list(user, { department_id, owner_id, from, to, pending_details, q });
  }

  /** Calls per person and per day for a period: shown in the timesheet and the timeline. */
  @Get('summary')
  summary(@CurrentUser() user: AccessTokenPayload, @Query('department_id') department_id?: string, @Query('owner_id') owner_id?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('team') team?: string) {
    return this.calls.summary(user, { department_id, owner_id, from, to, team: team === '1' });
  }

  // Declared before ':id' so "change-requests" is not read as an id.
  @Get('change-requests/pending')
  pending(@CurrentUser() user: AccessTokenPayload) {
    return this.calls.pendingRequests(user);
  }

  @Get('overtime/pending')
  pendingOvertime(@CurrentUser() user: AccessTokenPayload) {
    return this.calls.pendingOvertime(user);
  }

  @Post('change-requests/:requestId/decide')
  decide(@CurrentUser() user: AccessTokenPayload, @Param('requestId') requestId: string, @Body() dto: DecideCallChangeDto) {
    return this.calls.decide(user, requestId, dto.decision, dto.note);
  }

  @Post('overtime/:requestId/decide')
  decideOvertime(@CurrentUser() user: AccessTokenPayload, @Param('requestId') requestId: string, @Body() dto: DecideCallOvertimeDto) {
    return this.calls.decideOvertime(user, requestId, dto.decision, dto.note);
  }

  @Post('convert')
  convert(@CurrentUser() user: AccessTokenPayload, @Body() dto: ConvertTasksToCallsDto) {
    return this.calls.convertTasks(user, dto.task_ids);
  }

  @Post()
  create(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateCallDto) {
    return this.calls.create(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.calls.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: UpdateCallDto) {
    return this.calls.update(user, id, dto);
  }

  @Get(':id/overtime')
  listOvertime(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.calls.listOvertime(user, id);
  }

  @Post(':id/overtime')
  requestOvertime(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: CallOvertimeDto) {
    return this.calls.requestOvertime(user, id, dto);
  }

  @Post(':id/change-requests')
  requestChange(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: CallChangeRequestDto) {
    return this.calls.requestChange(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.calls.remove(user, id);
  }
}
