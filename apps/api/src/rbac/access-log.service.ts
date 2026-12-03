import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Writes the access history (roles, departments, manager, active state). Never blocks the change itself. */
@Injectable()
export class AccessLogService {
  private readonly logger = new Logger(AccessLogService.name);
  constructor(private readonly prisma: PrismaService) {}

  async record(actorId: string | null, targetId: string, action: string, detail?: string) {
    try {
      const people = await this.prisma.user.findMany({
        where: { id: { in: [targetId, ...(actorId ? [actorId] : [])] } },
        select: { id: true, fullName: true },
      });
      const name = (id: string | null) => people.find((p) => p.id === id)?.fullName ?? null;
      await this.prisma.accessChangeLog.create({
        data: { actorId, actorName: name(actorId), targetId, targetName: name(targetId), action, detail: detail ?? null },
      });
    } catch (e) {
      this.logger.warn(`Could not write access log: ${(e as Error).message}`);
    }
  }
}
