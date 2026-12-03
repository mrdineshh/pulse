import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { TimesheetService } from './timesheet.service';

@ApiTags('timesheet')
@Controller('timesheet')
export class TimesheetController {
  constructor(private readonly timesheet: TimesheetService) {}

  /** Hours a day on average, for a list of people (see TimesheetService.averages). */
  @Get('averages')
  @RequirePermission('task.view')
  averages(@CurrentUser() user: AccessTokenPayload, @Query('ids') ids: string, @Query('from') from: string, @Query('to') to: string) {
    return this.timesheet.averages(user, String(ids ?? '').split(',').filter(Boolean), String(from ?? ''), String(to ?? ''));
  }

  /** The team page: hours on tasks and calls, days worked, hours a day and the longest and shortest tasks, for a list of people. */
  @Get('team')
  @RequirePermission('task.view')
  team(@CurrentUser() user: AccessTokenPayload, @Query('ids') ids: string, @Query('from') from: string, @Query('to') to: string) {
    return this.timesheet.team(user, String(ids ?? '').split(',').filter(Boolean), String(from ?? ''), String(to ?? ''));
  }

  /** One person's work day by day: tasks, hours on the clock, calls and the score for the period. */
  @Get('users/:userId')
  @RequirePermission('task.view')
  forUser(@CurrentUser() user: AccessTokenPayload, @Param('userId') userId: string, @Query('from') from: string, @Query('to') to: string) {
    return this.timesheet.forUser(user, userId, from, to);
  }
}
