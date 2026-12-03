import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { countPlannedDays } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { HolidayCalendarsService } from './holiday-calendars.service';
import { FALLBACK_HOLIDAYS } from './holiday-fallback';

/** Office location: Bangalore, Karnataka, India. */
export const OFFICE_COUNTRY = 'India';
export const OFFICE_STATE = 'Karnataka';

const FEED_URL =
  process.env.HOLIDAY_FEED_URL ??
  'https://calendar.google.com/calendar/ical/en.indian%23holiday%40group.v.calendar.google.com/public/basic.ics';

/** Festivals the public feed lists only as "observances" but that are gazetted holidays in Karnataka. */
const KARNATAKA_OBSERVANCES = [
  /makar sankranti/i,
  /^ugadi/i,
  /ganesh chaturthi/i,
  /maha navami/i,
  /maha shivaratri/i,
  /valmiki jayanti/i,
  /govardhan puja/i,
  /basava jayanti/i,
  /kanaka jayanti/i,
];
/** National holidays in the feed that Karnataka offices do not observe. */
const NOT_OBSERVED = [/^holi$/i, /janmashtami/i, /buddha purnima/i, /guru nanak/i, /guru tegh/i];

interface FeedHoliday {
  date: string;
  name: string;
}

function unescapeIcs(v: string) {
  return v.replace(/\\n/g, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\').trim();
}

/** Minimal iCalendar reader — only all-day VEVENTs (DTSTART;VALUE=DATE:YYYYMMDD) matter here. */
export function parseHolidayIcs(ics: string): FeedHoliday[] {
  const text = ics.replace(/\r?\n[ \t]/g, ''); // unfold continuation lines
  const out: FeedHoliday[] = [];
  for (const block of text.split('BEGIN:VEVENT').slice(1)) {
    const body = block.split('END:VEVENT')[0];
    const date = /DTSTART(?:;[^:\n]*)?:(\d{4})(\d{2})(\d{2})/.exec(body);
    const summary = /SUMMARY(?:;[^:\n]*)?:(.*)/.exec(body);
    const desc = /DESCRIPTION(?:;[^:\n]*)?:(.*)/.exec(body);
    if (!date || !summary) continue;
    const name = unescapeIcs(summary[1]).replace(/\s*\(tentative\)\s*$/i, '');
    const isPublic = /^public holiday/i.test(unescapeIcs(desc?.[1] ?? ''));
    const keep = !NOT_OBSERVED.some((r) => r.test(name)) && (isPublic || KARNATAKA_OBSERVANCES.some((r) => r.test(name)));
    if (keep) out.push({ date: `${date[1]}-${date[2]}-${date[3]}`, name });
  }
  return out;
}

/** Fixed-date holidays every Bangalore office observes, for years the feed does not cover. */
function fixedHolidays(fromYear: number, toYear: number): FeedHoliday[] {
  const out: FeedHoliday[] = [];
  for (let y = fromYear; y <= toYear; y++) {
    out.push(
      { date: `${y}-01-26`, name: 'Republic Day' },
      { date: `${y}-05-01`, name: 'May Day' },
      { date: `${y}-08-15`, name: 'Independence Day' },
      { date: `${y}-10-02`, name: 'Gandhi Jayanti' },
      { date: `${y}-11-01`, name: 'Kannada Rajyotsava' },
      { date: `${y}-12-25`, name: 'Christmas' },
    );
  }
  return out;
}

/**
 * Keeps the Bangalore, India holiday calendar in step with the public Indian holiday calendar,
 * so nobody maintains dates by hand. Synced holidays are tagged `auto`; leaves an admin adds are
 * `custom` and never touched. An admin can switch an auto holiday off (it becomes `removed`, which
 * the next sync leaves alone).
 */
@Injectable()
export class HolidaySyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HolidaySyncService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly holidays: HolidayCalendarsService,
  ) {}

  async onModuleInit() {
    // Don't hold up startup: load whatever is stored, then top it up in the background.
    this.holidays.refreshOrgHolidays().catch((e) => this.logger.warn(`Holiday load failed: ${e.message}`));
    this.sync().catch((e) => this.logger.warn(`Initial holiday sync failed: ${e.message}`));
    this.timer = setInterval(() => this.holidays.refreshOrgHolidays().catch(() => undefined), 2 * 60_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async ensureOfficeCalendar() {
    return this.prisma.holidayCalendar.upsert({
      where: { country_state: { country: OFFICE_COUNTRY, state: OFFICE_STATE } },
      update: {},
      create: { country: OFFICE_COUNTRY, state: OFFICE_STATE },
    });
  }

  private async fetchFeed(): Promise<FeedHoliday[]> {
    const res = await fetch(FEED_URL, {
      signal: AbortSignal.timeout(20_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PulseHolidaySync/1.0)', Accept: 'text/calendar' },
    });
    if (!res.ok) throw new Error(`feed responded ${res.status}`);
    return parseHolidayIcs(await res.text());
  }

  /** Pulls the Indian calendar into the office calendar. Safe to run repeatedly. */
  async sync(): Promise<{ added: number; updated: number; source: string }> {
    const calendar = await this.ensureOfficeCalendar();
    const thisYear = new Date().getUTCFullYear();
    let feed: FeedHoliday[] = [];
    let source = 'feed';
    try {
      feed = await this.fetchFeed();
    } catch (e) {
      source = 'bundled-snapshot';
      this.logger.warn(`Holiday feed unavailable (${(e as Error).message}); using the bundled snapshot`);
    }
    // Layers, lowest to highest priority: fixed national/state days, the bundled snapshot, the live feed.
    const merged = new Map<string, FeedHoliday>();
    for (const h of fixedHolidays(thisYear - 1, thisYear + 5)) merged.set(h.date, h);
    for (const [date, name] of FALLBACK_HOLIDAYS) merged.set(date, { date, name });
    for (const h of feed) merged.set(h.date, h);

    const existing = await this.prisma.holiday.findMany({ where: { calendarId: calendar.id } });
    const byDate = new Map(existing.map((h) => [h.date.toISOString().slice(0, 10), h]));
    let updated = 0;
    const toCreate: { calendarId: string; date: Date; name: string; source: string }[] = [];
    for (const h of merged.values()) {
      const row = byDate.get(h.date);
      if (!row) {
        toCreate.push({ calendarId: calendar.id, date: new Date(h.date), name: h.name, source: 'auto' });
      } else if (row.source === 'auto' && row.name !== h.name) {
        await this.prisma.holiday.update({ where: { id: row.id }, data: { name: h.name } });
        updated++;
      }
    }
    let added = 0;
    if (toCreate.length) {
      added = (await this.prisma.holiday.createMany({ data: toCreate, skipDuplicates: true })).count;
    }
    await this.holidays.refreshOrgHolidays();
    const rebased = await this.rebaseDayEstimates();
    this.logger.log(`Holiday sync (${source}): ${added} added, ${updated} renamed, ${rebased} day estimates corrected`);
    return { added, updated, source };
  }

  /**
   * Day-based tasks used to store their allocation as calendar days (weekends included). Where the
   * stored number is exactly that old calendar count, rewrite it as working days so existing tasks
   * match new ones. Estimates a person typed in themselves (anything else) are left alone, and once
   * corrected a task no longer matches, so this is safe to run on every sync.
   */
  async rebaseDayEstimates(): Promise<number> {
    const tasks = await this.prisma.task.findMany({
      where: { estimateUnit: 'days', estimateValue: { not: null }, startDate: { not: null }, dueDate: { not: null } },
      select: { id: true, estimateValue: true, startDate: true, dueDate: true },
    });
    let fixed = 0;
    for (const t of tasks) {
      const start = t.startDate!;
      const due = t.dueDate!;
      const calendarDays = Math.round((due.getTime() - start.getTime()) / 86_400_000) + 1;
      const workingDays = countPlannedDays(start, due);
      if (t.estimateValue === calendarDays && calendarDays !== workingDays) {
        await this.prisma.task.update({ where: { id: t.id }, data: { estimateValue: workingDays } });
        fixed++;
      }
    }
    return fixed;
  }
}
