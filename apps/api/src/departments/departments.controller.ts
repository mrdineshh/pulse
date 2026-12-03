import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CreateDepartmentDto, UpdateDepartmentDto } from './dto/department.dto';

@ApiTags('departments')
@Controller('departments')
export class DepartmentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @RequirePermission('department.view')
  list() {
    return this.prisma.department.findMany({ orderBy: { name: 'asc' } });
  }

  @Post()
  @RequirePermission('department.manage')
  create(@Body() dto: CreateDepartmentDto) {
    return this.prisma.department.create({ data: dto });
  }

  @Patch(':id')
  @RequirePermission('department.manage')
  async update(@Param('id') id: string, @Body() dto: UpdateDepartmentDto) {
    const existing = await this.prisma.department.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Department not found');

    const targetHeadUserId = dto.head_user_id === undefined ? undefined : (dto.head_user_id || null);

    if (targetHeadUserId !== undefined) {
      if (targetHeadUserId) {
        const head = await this.prisma.user.findUnique({ where: { id: targetHeadUserId } });
        if (!head) throw new BadRequestException('head_user_id does not match an existing user');
      }

      // One Head per department, but one person may head several; keeps the Head role in step.
      await this.access.setHead(id, targetHeadUserId);
    }

    // Switching a department off follows the same rules as removing it.
    if (dto.is_active === false && (await this.prisma.department.findUnique({ where: { id }, select: { isActive: true } }))?.isActive) {
      await this.assertCanRemove(id);
    }

    // Explicit field mapping, not `data: dto` — the DTO's snake_case keys (is_active,
    // head_user_id) don't match Prisma's camelCase field names, so passing dto straight
    // through silently no-ops those fields (Prisma rejects unknown keys at runtime; hit this
    // live as is_active never actually persisting through this endpoint). Note this is a
    // write-side issue only — reads are fine as-is, since SnakeCaseResponseInterceptor
    // (app.module.ts) already converts every response's camelCase keys to snake_case.
    return this.prisma.department.update({
      where: { id },
      data: {
        name: dto.name,
        slug: dto.slug,
        description: dto.description,
        isActive: dto.is_active,
        headUserId: targetHeadUserId === undefined ? undefined : targetHeadUserId,
      },
    });
  }

  /** A department can only be taken out of use once nobody is in it and no work is still open in it. */
  private async assertCanRemove(id: string) {
    const members = await this.prisma.user.count({ where: { isActive: true, ...AccessService.memberOf(id) } });
    if (members > 0) {
      throw new BadRequestException(`${members} active user(s) still belong to this department. Move them to another department first.`);
    }
    const openTasks = await this.prisma.task.count({ where: { departmentId: id, deletedAt: null, status: { category: { in: ['todo', 'in_progress'] } } } });
    if (openTasks > 0) {
      throw new BadRequestException(`${openTasks} open task(s) are still in this department. Finish, cancel or move them first.`);
    }
  }

  /** "Remove" a department: it is switched off (history, tasks and scores stay), and can be switched back on later. */
  @Delete(':id')
  @RequirePermission('department.manage')
  async deactivate(@Param('id') id: string) {
    const existing = await this.prisma.department.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Department not found');
    await this.assertCanRemove(id);
    await this.prisma.department.update({ where: { id }, data: { isActive: false } });
    return { success: true };
  }
}
