import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type ActivityKind = 'click' | 'page' | 'api' | 'auth';

export interface ActivityInput {
  occurredAt?: Date;
  userId?: string | null;
  kind: ActivityKind;
  action: string;
  path?: string | null;
  target?: string | null;
  method?: string | null;
  status?: number | null;
  durationMs?: number | null;
  detail?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
  sessionId?: string | null;
}

export interface ActivityFilters {
  userId?: string;
  kind?: string;
  from?: Date;
  to?: Date;
  q?: string;
  path?: string;
  errorsOnly?: boolean;
  page?: number;
  limit?: number;
}

const cut = (v: unknown, n: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

/**
 * The activity log: every click, page, change and sign-in with its exact time. Writing it never blocks or fails what the person is doing.
 * Typed text and values are never stored.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  private names = new Map<string, { name: string; at: number }>();

  constructor(private readonly prisma: PrismaService) {}

  private async nameOf(userId: string | null | undefined): Promise<string | null> {
    if (!userId) return null;
    const hit = this.names.get(userId);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.name;
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } }).catch(() => null);
    if (u) this.names.set(userId, { name: u.fullName, at: Date.now() });
    return u?.fullName ?? null;
  }

  async record(input: ActivityInput) {
    try {
      await this.prisma.userActivity.create({ data: await this.row(input) });
    } catch (e) {
      this.logger.warn(`Could not write the activity log: ${(e as Error).message}`);
    }
  }

  async recordMany(inputs: ActivityInput[]) {
    if (inputs.length === 0) return 0;
    try {
      const rows = await Promise.all(inputs.map((i) => this.row(i)));
      const res = await this.prisma.userActivity.createMany({ data: rows });
      return res.count;
    } catch (e) {
      this.logger.warn(`Could not write the activity log: ${(e as Error).message}`);
      return 0;
    }
  }

  private async row(i: ActivityInput): Promise<Prisma.UserActivityCreateManyInput> {
    return {
      occurredAt: i.occurredAt ?? new Date(),
      userId: i.userId ?? null,
      userName: await this.nameOf(i.userId),
      kind: i.kind,
      action: cut(i.action, 300) ?? '(unknown)',
      path: cut(i.path, 400),
      target: cut(i.target, 300),
      method: cut(i.method, 10),
      status: typeof i.status === 'number' ? Math.round(i.status) : null,
      durationMs: typeof i.durationMs === 'number' ? Math.max(0, Math.round(i.durationMs)) : null,
      detail: i.detail ? (JSON.parse(JSON.stringify(i.detail)) as Prisma.InputJsonValue) : undefined,
      ip: cut(i.ip, 64),
      userAgent: cut(i.userAgent, 300),
      sessionId: cut(i.sessionId, 64),
    };
  }

  private where(f: ActivityFilters): Prisma.UserActivityWhereInput {
    const and: Prisma.UserActivityWhereInput[] = [];
    if (f.userId) and.push({ userId: f.userId });
    if (f.kind) and.push({ kind: { in: f.kind.split(',').map((k) => k.trim()).filter(Boolean) } });
    if (f.from || f.to) and.push({ occurredAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } });
    if (f.path) and.push({ path: { contains: f.path, mode: 'insensitive' } });
    if (f.errorsOnly) and.push({ status: { gte: 400 } });
    if (f.q) {
      const q = f.q.trim();
      and.push({ OR: [{ action: { contains: q, mode: 'insensitive' } }, { target: { contains: q, mode: 'insensitive' } }, { path: { contains: q, mode: 'insensitive' } }, { userName: { contains: q, mode: 'insensitive' } }] });
    }
    return and.length ? { AND: and } : {};
  }

  async list(f: ActivityFilters) {
    const limit = Math.min(Math.max(f.limit ?? 100, 1), 1000);
    const page = Math.max(f.page ?? 1, 1);
    const where = this.where(f);
    const [total, rows] = await Promise.all([
      this.prisma.userActivity.count({ where }),
      this.prisma.userActivity.findMany({ where, orderBy: { occurredAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
    ]);
    return {
      total,
      page,
      limit,
      items: rows.map((r) => ({
        id: r.id,
        occurred_at: r.occurredAt,
        user_id: r.userId,
        user_name: r.userName,
        kind: r.kind,
        action: r.action,
        path: r.path,
        target: r.target,
        method: r.method,
        status: r.status,
        duration_ms: r.durationMs,
        detail: r.detail,
        ip: r.ip,
        user_agent: r.userAgent,
      })),
    };
  }

  /** Who appears in the log, with how much, for the "Person" filter and the headline numbers. */
  async people() {
    const rows = await this.prisma.userActivity.groupBy({ by: ['userId', 'userName'], _count: { _all: true }, _max: { occurredAt: true }, where: { userId: { not: null } } });
    return rows
      .map((r) => ({ user_id: r.userId, name: r.userName ?? 'Unknown', events: r._count._all, last_seen: r._max.occurredAt }))
      .sort((a, b) => (b.last_seen?.getTime() ?? 0) - (a.last_seen?.getTime() ?? 0));
  }
}
