import { Injectable } from '@nestjs/common';
import { setOrgHolidays } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';

/** Shared lookup for business-day calculations (docs/10-OPEN-DECISIONS.md §I1). Also keeps the
 * process-wide organisation holiday set (used by effort budgets and progress math) current. */
@Injectable()
export class HolidayCalendarsService {
  constructor(private readonly prisma: PrismaService) {}

  private cache = new Map<string, { dates: Set<string>; expiresAt: number }>();
  private readonly ttlMs = 2 * 60_000; // holiday lists change rarely; short TTL avoids a query per task

  /** Reload every active holiday into the shared set that effort/working-day math reads. */
  async refreshOrgHolidays(): Promise<number> {
    const rows = await this.prisma.holiday.findMany({ where: { source: { not: 'removed' } }, select: { date: true } });
    const keys = rows.map((h) => h.date.toISOString().slice(0, 10));
    setOrgHolidays(keys);
    this.cache.clear();
    return keys.length;
  }

  /** One calendar for the whole organisation: every active holiday the admin has added, whoever the person is. (country and state are kept only so old callers still compile.) */
  async getHolidayDateKeys(_country?: string, _state?: string): Promise<Set<string>> {
    const cacheKey = 'org';
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.dates;

    const rows = await this.prisma.holiday.findMany({ where: { source: { not: 'removed' } }, select: { date: true } });
    const dates = new Set(rows.map((h) => h.date.toISOString().slice(0, 10)));
    this.cache.set(cacheKey, { dates, expiresAt: Date.now() + this.ttlMs });
    return dates;
  }
}
