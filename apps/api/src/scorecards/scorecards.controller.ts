import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { ScorecardsService } from './scorecards.service';
import { LeadershipService } from './leadership.service';
import { can } from '../common/permissions.util';
import { grantCoversPerson } from '../common/access-grants.util';
import { scorecardRangeQuerySchema, updateScorecardConfigSchema } from '@taskapp/shared-types';

/**
 * Employee scorecard + department leaderboard (docs/10-OPEN-DECISIONS.md §J). Viewing is
 * intentionally NOT department-scope-restricted like most resources — the user was explicit
 * that scorecards are visible to everyone ("the idea is to motivate everyone and create a
 * healthy competition... a transparent system"), gated only by `task.view` (every real role
 * holds it) rather than a dedicated view permission. Only the weighting config is Admin-only.
 */
@ApiTags('scorecards')
@Controller('scorecards')
export class ScorecardsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scorecards: ScorecardsService,
    private readonly leadership: LeadershipService,
  ) {}

  @Get('config')
  @RequirePermission('task.view')
  async getConfig() {
    return this.scorecards.getConfig();
  }

  @Patch('config')
  @RequirePermission('scorecard.manage')
  async updateConfig(@Body() body: unknown) {
    const parsed = updateScorecardConfigSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
    const input = parsed.data;
    return this.scorecards.updateConfig(input.weights, input.settings);
  }

  /** Admin: work whose result cannot be scored properly, and how to fix each. */
  @Get('gaps')
  @RequirePermission('scorecard.manage')
  async gaps() {
    return this.scorecards.gaps();
  }

  /** Managers and heads: how they are doing, judged on what their role is (answering requests, the team, activity) and not like an employee. */
  @Get('leadership')
  @RequirePermission('task.view')
  async leadershipBoard(@CurrentUser() user: AccessTokenPayload, @Query() query: Record<string, string>) {
    const { start, end } = scorecardRangeQuerySchema.parse(query);
    return this.leadership.list(user.sub, new Date(start), new Date(end));
  }

  @Get('me')
  @RequirePermission('task.view')
  async me(@CurrentUser() user: AccessTokenPayload, @Query() query: Record<string, string>) {
    const { start, end } = scorecardRangeQuerySchema.parse(query);
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.sub } });
    return this.scorecards.getUserScorecard(me.id, me.primaryDepartmentId, new Date(start), new Date(end));
  }

  @Get('users/:userId')
  @RequirePermission('task.view')
  async forUser(@CurrentUser() caller: AccessTokenPayload, @Param('userId') userId: string, @Query() query: Record<string, string>) {
    const { start, end } = scorecardRangeQuerySchema.parse(query);
    const target = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!target) throw new NotFoundException('User not found');
    // A full scorecard is for the person it belongs to and for the roles above them (managers, heads, management, admins).
    if (caller.sub !== target.id && !can(caller, 'report.view', target.primaryDepartmentId) && !(await grantCoversPerson(this.prisma, caller, 'scorecard', target.id))) {
      throw new ForbiddenException('Only this person and their managers can open the full scorecard.');
    }
    const scorecard = await this.scorecards.getUserScorecard(target.id, target.primaryDepartmentId, new Date(start), new Date(end));
    // managers and heads are not scored like employees: they have the leadership scorecard instead. A Viewer is not scored at all
    if (!scorecard) {
      const leads = await this.prisma.userRole.count({ where: { userId: target.id, role: { name: { in: ['Manager', 'Head', 'Management', 'Viewer'] } } } });
      if (leads > 0) return null;
      throw new NotFoundException('No scorecard available for this user/range');
    }
    return scorecard;
  }

  @Get('leaderboard')
  @RequirePermission('task.view')
  async leaderboard(@Query() query: Record<string, string>) {
    const { start, end } = scorecardRangeQuerySchema.parse(query);
    const departmentId = query.department_id;
    if (!departmentId) throw new BadRequestException('department_id is required');
    return this.scorecards.getLeaderboard(departmentId, new Date(start), new Date(end));
  }
}
