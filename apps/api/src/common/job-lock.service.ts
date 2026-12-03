import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Cross-instance mutual exclusion for background jobs (every Cloud Run instance runs the same
 * code, so without this each job would execute N times per tick).
 *
 * Uses a Postgres *transaction-level* advisory lock. The earlier session-level
 * pg_try_advisory_lock / pg_advisory_unlock pair was unsafe with Prisma's connection pool: the
 * unlock could run on a different connection than the lock, leaving the lock held forever on the
 * first one and silently disabling the job on every instance. A transaction-scoped lock is
 * released automatically when the transaction ends, on the same connection, no matter what.
 */
@Injectable()
export class JobLockService {
  private readonly logger = new Logger(JobLockService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Runs `fn` only if no other instance currently holds `key`. Resolves undefined when skipped. */
  async runExclusive<T>(key: number, fn: () => Promise<T>, label = String(key)): Promise<T | undefined> {
    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${key}::bigint) AS locked`;
        if (!rows[0]?.locked) {
          this.logger.debug(`Job "${label}" skipped — another instance holds the lock`);
          return undefined;
        }
        return fn();
      },
      { maxWait: 5_000, timeout: 10 * 60_000 },
    );
  }
}
