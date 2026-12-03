import { Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { HolidayCalendarsService } from './holiday-calendars.service';
import { HolidaySyncService } from './holiday-sync.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { BulkCreateHolidaysDto, CreateHolidayCalendarDto, CreateHolidayDto } from './dto/holiday-calendar.dto';

/**
 * Admin-configurable holiday calendars, keyed by Country+State (docs/10-OPEN-DECISIONS.md §G2).
 * Every User's work_country/work_state picks which calendar governs their business-day/overdue
 * math — built here as plain CRUD; the actual business-day calculation is a later phase.
 */
@ApiTags('holiday-calendars')
@Controller('holiday-calendars')
export class HolidayCalendarsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly holidays: HolidayCalendarsService,
    private readonly sync: HolidaySyncService,
  ) {}

  /** Every active holiday date, for any signed-in user: date pickers and working-day maths use it. */
  @Get('org')
  async orgHolidays() {
    const rows = await this.prisma.holiday.findMany({
      where: { source: { not: 'removed' } },
      select: { date: true, name: true },
      orderBy: { date: 'asc' },
    });
    return rows.map((h) => ({ date: h.date.toISOString().slice(0, 10), name: h.name }));
  }

  /** Pull the latest Indian holiday calendar now (it also runs daily on its own). */
  @Post('sync')
  @RequirePermission('holiday_calendar.manage')
  syncNow() {
    return this.sync.sync();
  }

  @Get()
  @RequirePermission('holiday_calendar.view')
  list() {
    return this.prisma.holidayCalendar.findMany({
      include: { holidays: { where: { source: { not: 'removed' } }, orderBy: { date: 'asc' } } },
      orderBy: [{ country: 'asc' }, { state: 'asc' }],
    });
  }

  @Post()
  @RequirePermission('holiday_calendar.manage')
  create(@Body() dto: CreateHolidayCalendarDto) {
    return this.prisma.holidayCalendar.create({ data: dto });
  }

  @Delete(':id')
  @RequirePermission('holiday_calendar.manage')
  async remove(@Param('id') id: string) {
    const existing = await this.prisma.holidayCalendar.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Holiday calendar not found');
    // No `onDelete: Restrict` guard against in-use calendars — a calendar going away just means
    // its users' overdue math falls back to weekends-only until an Admin picks a new one for
    // them, not a dangling reference (User.workCountry/workState is a plain string pair, not a
    // foreign key into this table).
    await this.prisma.holidayCalendar.delete({ where: { id } });
    await this.holidays.refreshOrgHolidays();
    return { success: true };
  }

  @Post(':id/holidays')
  @RequirePermission('holiday_calendar.manage')
  async addHoliday(@Param('id') calendarId: string, @Body() dto: CreateHolidayDto) {
    const calendar = await this.prisma.holidayCalendar.findUnique({ where: { id: calendarId } });
    if (!calendar) throw new NotFoundException('Holiday calendar not found');
    const date = new Date(dto.date);
    const existing = await this.prisma.holiday.findUnique({ where: { calendarId_date: { calendarId, date } } });
    if (existing && existing.source !== 'removed') {
      throw new ConflictException(`${existing.name} is already a holiday on that date`);
    }
    const saved = existing
      ? await this.prisma.holiday.update({ where: { id: existing.id }, data: { name: dto.name, source: 'custom' } })
      : await this.prisma.holiday.create({ data: { calendarId, date, name: dto.name, source: 'custom' } });
    await this.holidays.refreshOrgHolidays();
    return saved;
  }

  @Post(':id/holidays/bulk')
  @RequirePermission('holiday_calendar.manage')
  async bulkAddHolidays(@Param('id') calendarId: string, @Body() dto: BulkCreateHolidaysDto) {
    const calendar = await this.prisma.holidayCalendar.findUnique({ where: { id: calendarId } });
    if (!calendar) throw new NotFoundException('Holiday calendar not found');
    // skipDuplicates relies on the (calendarId, date) unique constraint — re-uploading the same
    // CSV (or one with overlapping dates) is a safe no-op for the overlap, not a 500.
    const result = await this.prisma.holiday.createMany({
      data: dto.holidays.map((h) => ({ calendarId, date: new Date(h.date), name: h.name, source: 'custom' })),
      skipDuplicates: true,
    });
    await this.holidays.refreshOrgHolidays();
    return { created: result.count, submitted: dto.holidays.length };
  }

  @Delete(':id/holidays/:holidayId')
  @RequirePermission('holiday_calendar.manage')
  async removeHoliday(@Param('id') calendarId: string, @Param('holidayId') holidayId: string) {
    const holiday = await this.prisma.holiday.findUnique({ where: { id: holidayId } });
    if (!holiday || holiday.calendarId !== calendarId || holiday.source === 'removed') {
      throw new NotFoundException('Holiday not found in this calendar');
    }
    if (holiday.source === 'auto') {
      // Switched off rather than deleted, so the next sync does not bring it back.
      await this.prisma.holiday.update({ where: { id: holidayId }, data: { source: 'removed' } });
    } else {
      await this.prisma.holiday.delete({ where: { id: holidayId } });
    }
    await this.holidays.refreshOrgHolidays();
    return { success: true };
  }
}
