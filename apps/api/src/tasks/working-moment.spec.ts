import { TasksService } from './tasks.service';

/** The clock rule: office hours and not a public holiday of the person's region. */
function service(holidays: string[]) {
  const fake = {
    prisma: {
      organizationSettings: { findFirst: async () => ({ timezone: 'Asia/Kolkata' }) },
      user: { findUnique: async () => ({ workCountry: 'IN', workState: 'KA' }) },
    },
    holidayCalendars: { getHolidayDateKeys: async () => new Set(holidays) },
  };
  const isWorkingMoment = (TasksService.prototype as unknown as { isWorkingMoment: (u: string, at: Date) => Promise<boolean> }).isWorkingMoment;
  return (at: string) => isWorkingMoment.call(fake, 'u1', new Date(`${at}+05:30`));
}

describe('work clock on holidays', () => {
  it('runs on an ordinary weekday in office hours', async () => {
    expect(await service([])('2026-11-04T11:00:00')).toBe(true);
  });
  it('does not run on a public holiday, even in office hours', async () => {
    expect(await service(['2026-11-04'])('2026-11-04T11:00:00')).toBe(false);
  });
  it('a holiday only blocks its own day', async () => {
    expect(await service(['2026-11-04'])('2026-11-05T11:00:00')).toBe(true);
  });
  it('does not run after hours or at the weekend', async () => {
    const at = service([]);
    expect(await at('2026-11-04T19:00:00')).toBe(false);
    expect(await at('2026-11-07T11:00:00')).toBe(false);
  });
});
