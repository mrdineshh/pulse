import {
  BadRequestException,
  Controller,
  Injectable,
  Query,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Public } from '../common/decorators/public.decorator';
import { UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { assertMayOpen } from '../common/task-open.util';
import { assertDepartmentScope } from '../common/scope.util';
import { StorageService } from '../storage/storage.service';
import { isDoer } from '../common/team.util';

/** True for Admin/Management/Head/Manager — the same dividing line TasksService uses (task.delete). */
function isManagerOrAbove(user: AccessTokenPayload): boolean {
  return user.permissions.includes('task.delete');
}

/** Strips path separators and control characters so a filename is safe in headers and GCS paths. */
function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  return base.replace(/[^\w.\- ()]/g, '_').slice(0, 200) || 'file';
}

type FileKind = 'attachment' | 'review' | 'overtime';
const FILE_TOKEN_TTL = '15m';

/**
 * Short-lived signed download links. The list endpoints (which are authenticated and
 * scope-checked) embed one per file, so a plain <a href> or <img src> can fetch the bytes
 * without needing to attach an Authorization header, yet the link stops working after 15 minutes
 * and only ever unlocks the one file it was minted for.
 */
@Injectable()
export class FileTokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private secret(): string {
    return this.config.get<string>('JWT_ACCESS_SECRET') ?? '';
  }

  async downloadUrl(kind: FileKind, id: string): Promise<string> {
    const token = await this.jwt.signAsync({ purpose: 'file', kind, id }, { secret: this.secret(), expiresIn: FILE_TOKEN_TTL });
    return `/api/v1/files/${kind}/${id}?t=${encodeURIComponent(token)}`;
  }

  async verify(kind: FileKind, id: string, token: string | undefined): Promise<void> {
    if (!token) throw new UnauthorizedException('Missing download token');
    try {
      const payload = await this.jwt.verifyAsync<{ purpose?: string; kind?: string; id?: string }>(token, { secret: this.secret() });
      if (payload.purpose !== 'file' || payload.kind !== kind || payload.id !== id) throw new Error('mismatch');
    } catch {
      throw new UnauthorizedException('Invalid or expired download link');
    }
  }
}

@ApiTags('tasks')
@Controller('tasks/:taskId/attachments')
export class TaskAttachmentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly fileTokens: FileTokenService,
  ) {}

  private async loadTask(user: AccessTokenPayload, taskId: string) {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: { id: true, departmentId: true, assigneeId: true, createdById: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    assertDepartmentScope(user, task.departmentId, task.assigneeId);
    await assertMayOpen(this.prisma, user, task);
    return task;
  }

  @Get()
  @RequirePermission('task.view')
  async list(@CurrentUser() user: AccessTokenPayload, @Param('taskId') taskId: string) {
    await this.loadTask(user, taskId);
    const attachments = await this.prisma.taskAttachment.findMany({
      where: { taskId },
      orderBy: { createdAt: 'desc' },
      include: { uploadedBy: { select: { id: true, fullName: true } } },
    });
    return Promise.all(
      attachments.map(async (a) => ({
        id: a.id,
        task_id: a.taskId,
        file_name: a.fileName,
        mime_type: a.mimeType,
        size_bytes: Number(a.sizeBytes),
        created_at: a.createdAt,
        uploaded_by: a.uploadedBy ? { id: a.uploadedBy.id, full_name: a.uploadedBy.fullName } : null,
        download_url: await this.fileTokens.downloadUrl('attachment', a.id),
      })),
    );
  }

  /** Multipart upload (field name "file"). Streams through the API into GCS. */
  @Post()
  @RequirePermission('task.edit')
  @UseInterceptors(
    FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: StorageService.MAX_SIZE_BYTES, files: 1 } }),
  )
  async upload(
    @CurrentUser() user: AccessTokenPayload,
    @Param('taskId') taskId: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file received (send multipart field "file").');
    const task = await this.loadTask(user, taskId);
    if (!isManagerOrAbove(user) && task.createdById !== user.sub && !(await isDoer(this.prisma, task, user.sub))) {
      throw new ForbiddenException('Only the assignee, the creator, or a manager can attach files to this task.');
    }

    const fileName = safeFileName(file.originalname);
    const storagePath = `attachments/${taskId}/${Date.now()}-${fileName}`;
    await this.storage.putObject(storagePath, file.buffer, file.mimetype);

    const attachment = await this.prisma.taskAttachment.create({
      data: {
        taskId,
        uploadedById: user.sub,
        fileName,
        storagePath,
        mimeType: file.mimetype,
        sizeBytes: BigInt(file.size),
      },
    });
    await this.prisma.activityLogEntry.create({
      data: { taskId, actorId: user.sub, action: 'attachment_added', metadata: { fileName, attachmentId: attachment.id } },
    });

    return {
      id: attachment.id,
      task_id: taskId,
      file_name: attachment.fileName,
      mime_type: attachment.mimeType,
      size_bytes: file.size,
      created_at: attachment.createdAt,
      uploaded_by: { id: user.sub },
      download_url: await this.fileTokens.downloadUrl('attachment', attachment.id),
    };
  }
}

/** An optional file kept as the proof of an overtime request (only the person who asked, while it is still waiting). */
@ApiTags('tasks')
@Controller('tasks/overtime')
export class OvertimeProofController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly fileTokens: FileTokenService,
  ) {}

  @Post(':id/proof')
  @RequirePermission('task.view')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: StorageService.MAX_SIZE_BYTES, files: 1 } }))
  async upload(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file received (send multipart field "file").');
    const req = await this.prisma.overtimeRequest.findUnique({ where: { id }, include: { task: { select: { deletedAt: true, id: true, departmentId: true, assigneeId: true } } } });
    if (!req || req.task.deletedAt) throw new NotFoundException('Request not found');
    assertDepartmentScope(user, req.task.departmentId, req.task.assigneeId);
    await assertMayOpen(this.prisma, user, req.task);
    if (req.userId !== user.sub) throw new ForbiddenException('Only the person who asked can add a file to this request.');
    if (req.status !== 'pending') throw new BadRequestException('This request has already been decided, so a file cannot be added.');
    const fileName = safeFileName(file.originalname);
    const storagePath = `overtime/${req.taskId}/${Date.now()}-${fileName}`;
    await this.storage.putObject(storagePath, file.buffer, file.mimetype);
    if (req.proofStoragePath) await this.storage.softDelete(req.proofStoragePath).catch(() => undefined);
    await this.prisma.overtimeRequest.update({ where: { id }, data: { proofFileName: fileName, proofStoragePath: storagePath, proofMimeType: file.mimetype, proofSizeBytes: BigInt(file.size) } });
    return { name: fileName, size_bytes: file.size, download_url: await this.fileTokens.downloadUrl('overtime', id) };
  }
}

@ApiTags('tasks')
@Controller('attachments')
export class AttachmentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  private async loadAttachment(user: AccessTokenPayload, id: string) {
    const attachment = await this.prisma.taskAttachment.findUnique({
      where: { id },
      include: { task: { select: { id: true, departmentId: true, assigneeId: true, deletedAt: true } } },
    });
    if (!attachment || attachment.task.deletedAt) throw new NotFoundException('Attachment not found');
    assertDepartmentScope(user, attachment.task.departmentId, attachment.task.assigneeId);
    await assertMayOpen(this.prisma, user, attachment.task);
    return attachment;
  }

  @Delete(':id')
  @RequirePermission('task.edit')
  async remove(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    const attachment = await this.loadAttachment(user, id);
    if (!isManagerOrAbove(user) && attachment.uploadedById !== user.sub) {
      throw new ForbiddenException('Only the uploader or a manager can remove this attachment.');
    }
    await this.storage.softDelete(attachment.storagePath);
    await this.prisma.taskAttachment.delete({ where: { id } });
    await this.prisma.activityLogEntry.create({
      data: { taskId: attachment.taskId, actorId: user.sub, action: 'attachment_removed', metadata: { fileName: attachment.fileName } },
    });
    return { success: true };
  }
}

/**
 * Serves files for a signed download link (see FileTokenService). Public at the guard level —
 * the signed token is the credential, and it is only minted by scope-checked list endpoints.
 */
@ApiTags('tasks')
@Controller('files')
export class FilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly fileTokens: FileTokenService,
  ) {}

  @Public()
  @Get(':kind/:id')
  async serve(
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Query('t') token: string | undefined,
    @Res() res: Response,
  ) {
    if (kind !== 'attachment' && kind !== 'review' && kind !== 'overtime') throw new NotFoundException('Unknown file type');
    await this.fileTokens.verify(kind, id, token);

    let file: { storagePath: string; mimeType: string; sizeBytes: bigint | number; fileName: string } | null;
    if (kind === 'overtime') {
      const o = await this.prisma.overtimeRequest.findUnique({ where: { id } });
      file = o?.proofStoragePath ? { storagePath: o.proofStoragePath, mimeType: o.proofMimeType ?? 'application/octet-stream', sizeBytes: o.proofSizeBytes ?? 0, fileName: o.proofFileName ?? 'proof' } : null;
    } else {
      file = kind === 'attachment' ? await this.prisma.taskAttachment.findUnique({ where: { id } }) : await this.prisma.taskReviewAttachment.findUnique({ where: { id } });
    }
    if (!file) throw new NotFoundException('Attachment not found');

    const stream = await this.storage.openReadStream(file.storagePath);
    res.set({
      'Content-Type': file.mimeType,
      'Content-Length': file.sizeBytes.toString(),
      // Images render inline (previews); everything else is forced to download.
      'Content-Disposition': `${file.mimeType.startsWith('image/') ? 'inline' : 'attachment'}; filename="${encodeURIComponent(file.fileName)}"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }
}
