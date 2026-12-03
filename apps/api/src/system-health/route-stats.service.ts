import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { issueSink } from './issue-sink';
import { normaliseRoute } from './scrub';

/** A response slower than this is worth a look. Routes that are slow by nature (the assistant thinks, exports build files) get their own limit. */
const SLOW_MS = 3_000;
const SLOW_BY_NATURE: { match: RegExp; ms: number }[] = [
  { match: /\/assistant\/chat/, ms: 45_000 },
  { match: /\/reports\/|\/export|\/download/, ms: 15_000 },
  // sending a file takes as long as the person's connection and the file size allow
  { match: /\/attachments|\/proof|\/avatar$/, ms: 30_000 },
  { match: /\/system-health\/(issues\/[^/]+\/analyze|checks\/run|digest)/, ms: 40_000 },
];
const QUIET = /\/internal\/jobs|\/health|\/system-health\/client-errors|\/auth\/refresh/;

interface Bucket {
  hour: Date;
  route: string;
  calls: number;
  errors: number;
  slow: number;
  totalMs: number;
  maxMs: number;
}

/**
 * Times every API call and keeps a count per route per hour (calls, failures, slow ones, total time). The counts are held in memory and
 * written once a minute, so measuring costs nothing on the request itself.
 */
@Injectable()
export class RouteStatsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RouteStatsService.name);
  private buckets = new Map<string, Bucket>();
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.flush(), 60_000);
    this.timer.unref?.();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  /** Express middleware: wired once in main.ts. */
  middleware = (req: Request, res: Response, next: NextFunction) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      try {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        const pattern = (req.route?.path as string | undefined) ?? normaliseRoute(req.originalUrl ?? req.url);
        const route = `${req.method} ${normaliseRoute(typeof pattern === 'string' ? pattern : String(pattern))}`;
        if (QUIET.test(route)) return;
        this.observe(route, res.statusCode, ms);
        const limit = SLOW_BY_NATURE.find((s) => s.match.test(route))?.ms ?? SLOW_MS;
        if (ms > limit && res.statusCode < 500) {
          const user = (req as unknown as { user?: { sub?: string } }).user;
          issueSink.report({
            source: 'slow',
            message: `Slow response: ${route} took more than ${Math.round(limit / 1000)} seconds`,
            route,
            userId: user?.sub ?? null,
            requestId: String(req.headers['x-request-id'] ?? ''),
            statusCode: res.statusCode,
            durationMs: ms,
          });
        }
      } catch {
        /* measuring must never break a response */
      }
    });
    next();
  };

  observe(route: string, status: number, ms: number) {
    const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
    const key = `${hour.toISOString()}|${route}`;
    const b = this.buckets.get(key) ?? { hour, route, calls: 0, errors: 0, slow: 0, totalMs: 0, maxMs: 0 };
    b.calls++;
    if (status >= 500) b.errors++;
    if (ms > (SLOW_BY_NATURE.find((s) => s.match.test(route))?.ms ?? SLOW_MS)) b.slow++;
    b.totalMs += ms;
    b.maxMs = Math.max(b.maxMs, ms);
    this.buckets.set(key, b);
  }

  async flush(): Promise<number> {
    if (this.buckets.size === 0) return 0;
    const batch = [...this.buckets.values()];
    this.buckets = new Map();
    let written = 0;
    for (const b of batch) {
      try {
        await this.prisma.$executeRaw`INSERT INTO system_route_stats (id, hour, route, calls, errors, slow, total_ms, max_ms)
          VALUES (gen_random_uuid()::text, ${b.hour}, ${b.route}, ${b.calls}, ${b.errors}, ${b.slow}, ${Math.round(b.totalMs)}, ${Math.round(b.maxMs)})
          ON CONFLICT (hour, route) DO UPDATE SET calls = system_route_stats.calls + EXCLUDED.calls, errors = system_route_stats.errors + EXCLUDED.errors,
            slow = system_route_stats.slow + EXCLUDED.slow, total_ms = system_route_stats.total_ms + EXCLUDED.total_ms, max_ms = GREATEST(system_route_stats.max_ms, EXCLUDED.max_ms)`;
        written++;
      } catch (e) {
        this.logger.warn(`Could not save route statistics: ${(e as Error).message}`);
        break; // the database is struggling: drop this batch rather than pile up
      }
    }
    return written;
  }

  /** The slowest and the most failing routes over the last day, for the Performance tab. */
  async summary(hours = 24) {
    await this.flush();
    const since = new Date(Date.now() - hours * 3_600_000);
    const rows = await this.prisma.$queryRaw<{ route: string; calls: bigint; errors: bigint; slow: bigint; total_ms: bigint; max_ms: number }[]>`
      SELECT route, sum(calls) AS calls, sum(errors) AS errors, sum(slow) AS slow, sum(total_ms) AS total_ms, max(max_ms) AS max_ms
      FROM system_route_stats WHERE hour >= ${since} GROUP BY route HAVING sum(calls) > 0 ORDER BY sum(total_ms) DESC LIMIT 200`;
    const routes = rows.map((r) => ({
      route: r.route,
      calls: Number(r.calls),
      errors: Number(r.errors),
      slow: Number(r.slow),
      average_ms: Math.round(Number(r.total_ms) / Math.max(1, Number(r.calls))),
      slowest_ms: r.max_ms,
    }));
    const calls = routes.reduce((s, r) => s + r.calls, 0);
    const errors = routes.reduce((s, r) => s + r.errors, 0);
    const hourly = await this.prisma.$queryRaw<{ hour: Date; calls: bigint; errors: bigint; total_ms: bigint }[]>`
      SELECT hour, sum(calls) AS calls, sum(errors) AS errors, sum(total_ms) AS total_ms FROM system_route_stats WHERE hour >= ${since} GROUP BY hour ORDER BY hour`;
    return {
      hours,
      calls,
      errors,
      error_rate_pct: calls ? Math.round((errors / calls) * 1000) / 10 : 0,
      average_ms: calls ? Math.round(routes.reduce((s, r) => s + r.average_ms * r.calls, 0) / calls) : 0,
      slowest: [...routes].sort((a, b) => b.average_ms - a.average_ms).slice(0, 10),
      failing: routes.filter((r) => r.errors > 0).sort((a, b) => b.errors - a.errors).slice(0, 10),
      busiest: [...routes].sort((a, b) => b.calls - a.calls).slice(0, 10),
      hourly: hourly.map((h) => ({ hour: h.hour.toISOString(), calls: Number(h.calls), errors: Number(h.errors), average_ms: Math.round(Number(h.total_ms) / Math.max(1, Number(h.calls))) })),
    };
  }

  /** Server errors in the last N minutes, for the self-checks. */
  async recentErrors(minutes: number): Promise<{ calls: number; errors: number }> {
    await this.flush();
    const since = new Date(Date.now() - minutes * 60_000);
    const hourStart = new Date(Math.floor(since.getTime() / 3_600_000) * 3_600_000);
    const [r] = await this.prisma.$queryRaw<{ calls: bigint | null; errors: bigint | null }[]>`SELECT sum(calls) AS calls, sum(errors) AS errors FROM system_route_stats WHERE hour >= ${hourStart}`;
    return { calls: Number(r?.calls ?? 0), errors: Number(r?.errors ?? 0) };
  }
}
