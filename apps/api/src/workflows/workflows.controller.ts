import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { SEED_WORKFLOW_STATUSES, STANDARD_TRANSITION_PAIRS } from '../prisma/standard-workflow';
import {
  CreateWorkflowDto,
  CreateWorkflowStatusDto,
  CreateWorkflowTransitionDto,
  UpdateWorkflowDto,
  UpdateWorkflowStatusDto,
  UpdateWorkflowTransitionDto,
} from './dto/workflow.dto';

/** Workflow builder — statuses & transitions, fully admin-editable (docs/04-API-SPEC.md §7). */
@ApiTags('workflows')
@Controller()
export class WorkflowsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('workflows')
  @RequirePermission('workflow.view')
  list() {
    return this.prisma.workflowDefinition.findMany({ orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] });
  }

  /**
   * Creates a workflow pre-loaded with the standard statuses (Todo → In Progress → In Review →
   * Done, plus Blocked / On Hold / Cancelled) and their transitions, so it is immediately usable.
   * Admins then rename, add, or remove from there. Without this a new workflow had no statuses
   * and every task created on it failed with "Workflow has no statuses defined".
   */
  @Post('workflows')
  @RequirePermission('workflow.manage')
  async create(@Body() dto: CreateWorkflowDto) {
    return this.prisma.$transaction(async (tx) => {
      if (dto.is_default) {
        await tx.workflowDefinition.updateMany({
          where: { departmentId: dto.department_id ?? null, isDefault: true },
          data: { isDefault: false },
        });
      }
      const workflow = await tx.workflowDefinition.create({
        data: { name: dto.name.trim(), departmentId: dto.department_id ?? null, isDefault: dto.is_default ?? false },
      });
      const idByKey = new Map<string, string>();
      for (const status of SEED_WORKFLOW_STATUSES) {
        const created = await tx.workflowStatus.create({
          data: {
            workflowId: workflow.id,
            key: status.key,
            label: status.label,
            category: status.category,
            displayOrder: status.display_order,
            color: status.color,
            requiresHoldReason: status.requires_hold_reason,
            requiresEstimateBeforeEntry: status.requires_estimate_before_entry,
            isReviewStatus: status.is_review_status,
          },
        });
        idByKey.set(status.key, created.id);
      }
      await tx.workflowTransition.createMany({
        data: STANDARD_TRANSITION_PAIRS.flatMap(([from, to]) => {
          const fromStatusId = idByKey.get(from);
          const toStatusId = idByKey.get(to);
          return fromStatusId && toStatusId ? [{ workflowId: workflow.id, fromStatusId, toStatusId }] : [];
        }),
      });
      return workflow;
    });
  }

  @Patch('workflows/:id')
  @RequirePermission('workflow.manage')
  async update(@Param('id') id: string, @Body() dto: UpdateWorkflowDto) {
    const existing = await this.prisma.workflowDefinition.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Workflow not found');
    const departmentId = dto.department_id === undefined ? existing.departmentId : dto.department_id;

    if (dto.is_active === false && existing.isDefault) {
      throw new BadRequestException('Make another workflow the default before deactivating this one.');
    }

    return this.prisma.$transaction(async (tx) => {
      // Exactly one default per scope (org-wide, or one department).
      if (dto.is_default) {
        await tx.workflowDefinition.updateMany({
          where: { id: { not: id }, departmentId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.workflowDefinition.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          departmentId: dto.department_id === undefined ? undefined : dto.department_id,
          isDefault: dto.is_default,
          isActive: dto.is_active,
        },
      });
    });
  }

  @Get('workflows/:id/statuses')
  @RequirePermission('workflow.view')
  statuses(@Param('id') id: string) {
    return this.prisma.workflowStatus.findMany({
      where: { workflowId: id },
      orderBy: { displayOrder: 'asc' },
    });
  }

  @Post('workflows/:id/statuses')
  @RequirePermission('workflow.manage')
  async addStatus(@Param('id') workflowId: string, @Body() dto: CreateWorkflowStatusDto) {
    const workflow = await this.prisma.workflowDefinition.findUnique({ where: { id: workflowId } });
    if (!workflow) throw new NotFoundException('Workflow not found');
    const clash = await this.prisma.workflowStatus.findUnique({ where: { workflowId_key: { workflowId, key: dto.key } } });
    if (clash) throw new ConflictException(`A status with key "${dto.key}" already exists in this workflow.`);
    return this.prisma.workflowStatus.create({
      data: {
        workflowId,
        key: dto.key,
        label: dto.label.trim(),
        category: dto.category,
        displayOrder: dto.display_order,
        color: dto.color,
        requiresHoldReason: dto.requires_hold_reason ?? false,
        requiresEstimateBeforeEntry: dto.requires_estimate_before_entry ?? false,
        isReviewStatus: dto.is_review_status ?? false,
      },
    });
  }

  @Patch('statuses/:id')
  @RequirePermission('workflow.manage')
  async updateStatus(@Param('id') id: string, @Body() dto: UpdateWorkflowStatusDto) {
    const existing = await this.prisma.workflowStatus.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Status not found');

    // Changing a status' category re-buckets every task already in it (open/done counts,
    // overdue, scorecards) — refuse to leave a workflow without a way to finish a task.
    if (dto.category && dto.category !== existing.category && existing.category === 'done') {
      const otherDone = await this.prisma.workflowStatus.count({
        where: { workflowId: existing.workflowId, category: 'done', id: { not: id } },
      });
      if (otherDone === 0) throw new BadRequestException('A workflow needs at least one status in the "done" category.');
    }

    return this.prisma.workflowStatus.update({
      where: { id },
      data: {
        label: dto.label?.trim(),
        category: dto.category,
        displayOrder: dto.display_order,
        color: dto.color,
        requiresHoldReason: dto.requires_hold_reason,
        requiresEstimateBeforeEntry: dto.requires_estimate_before_entry,
        isReviewStatus: dto.is_review_status,
      },
    });
  }

  @Delete('statuses/:id')
  @RequirePermission('workflow.manage')
  async removeStatus(@Param('id') id: string) {
    const existing = await this.prisma.workflowStatus.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Status not found');

    // Archived tasks still point at their status, so count them too (deleting would otherwise
    // hit a foreign-key error) — they'd be unrestorable into a deleted status anyway.
    const inUse = await this.prisma.task.count({ where: { statusId: id } });
    if (inUse > 0) {
      throw new BadRequestException(
        `${inUse} task(s) (including archived ones) are in this status. Move them to another status before removing it.`,
      );
    }
    const remaining = await this.prisma.workflowStatus.count({ where: { workflowId: existing.workflowId, id: { not: id } } });
    if (remaining === 0) throw new BadRequestException('A workflow must keep at least one status.');
    if (existing.category === 'done') {
      const otherDone = await this.prisma.workflowStatus.count({
        where: { workflowId: existing.workflowId, category: 'done', id: { not: id } },
      });
      if (otherDone === 0) throw new BadRequestException('A workflow needs at least one status in the "done" category.');
    }
    await this.prisma.workflowStatus.delete({ where: { id } });
    return { success: true };
  }

  @Get('workflows/:id/transitions')
  @RequirePermission('workflow.view')
  transitions(@Param('id') id: string) {
    return this.prisma.workflowTransition.findMany({ where: { workflowId: id } });
  }

  @Post('workflows/:id/transitions')
  @RequirePermission('workflow.manage')
  async addTransition(@Param('id') workflowId: string, @Body() dto: CreateWorkflowTransitionDto) {
    if (dto.from_status_id === dto.to_status_id) {
      throw new BadRequestException('A transition must connect two different statuses.');
    }
    const statuses = await this.prisma.workflowStatus.findMany({
      where: { workflowId, id: { in: [dto.from_status_id, dto.to_status_id] } },
      select: { id: true },
    });
    if (statuses.length !== 2) throw new BadRequestException('Both statuses must belong to this workflow.');
    const clash = await this.prisma.workflowTransition.findFirst({
      where: { workflowId, fromStatusId: dto.from_status_id, toStatusId: dto.to_status_id },
    });
    if (clash) throw new ConflictException('That transition already exists.');
    return this.prisma.workflowTransition.create({
      data: {
        workflowId,
        fromStatusId: dto.from_status_id,
        toStatusId: dto.to_status_id,
        requiredPermission: dto.required_permission ?? null,
        requiresApproval: dto.requires_approval ?? false,
      },
    });
  }

  @Patch('transitions/:id')
  @RequirePermission('workflow.manage')
  async updateTransition(@Param('id') id: string, @Body() dto: UpdateWorkflowTransitionDto) {
    const existing = await this.prisma.workflowTransition.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Transition not found');
    return this.prisma.workflowTransition.update({
      where: { id },
      data: {
        requiredPermission: dto.required_permission === undefined ? undefined : dto.required_permission || null,
        requiresApproval: dto.requires_approval,
      },
    });
  }

  @Delete('transitions/:id')
  @RequirePermission('workflow.manage')
  async removeTransition(@Param('id') id: string) {
    const existing = await this.prisma.workflowTransition.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Transition not found');
    const pending = await this.prisma.approvalStep.count({ where: { transitionId: id, status: 'pending' } });
    if (pending > 0) throw new BadRequestException('This transition has pending approvals — resolve them first.');
    // Decided approval steps keep a reference to the transition for the audit trail.
    const referenced = await this.prisma.approvalStep.count({ where: { transitionId: id } });
    if (referenced > 0) {
      throw new BadRequestException('This transition has approval history and cannot be deleted. Require a permission that nobody holds to disable it instead.');
    }
    await this.prisma.workflowTransition.delete({ where: { id } });
    return { success: true };
  }
}
