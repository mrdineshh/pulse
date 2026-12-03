import { classifyPastEntry, isBeyondBackdateWindow } from './past-entry.util';

const DAY = 86_400_000;
const today = Date.UTC(2026, 10, 4); // 4 Nov 2026
const at = (daysFromToday: number) => new Date(today + daysFromToday * DAY);

describe('how a new entry is classified by its dates', () => {
  it('both dates already over (created now for last week): recorded, never overdue', () => {
    expect(classifyPastEntry({ startDate: at(-7), dueDate: at(-3), todayMidnight: today })).toBe('recorded');
    expect(classifyPastEntry({ startDate: at(-1), dueDate: at(-1), todayMidnight: today })).toBe('recorded');
  });

  it('started in the past but ends today or later: running, a normal task from here', () => {
    expect(classifyPastEntry({ startDate: at(-5), dueDate: at(0), todayMidnight: today })).toBe('running');
    expect(classifyPastEntry({ startDate: at(-5), dueDate: at(4), todayMidnight: today })).toBe('running');
  });

  it('starts today or later: an ordinary task', () => {
    expect(classifyPastEntry({ startDate: at(0), dueDate: at(2), todayMidnight: today })).toBe('none');
    expect(classifyPastEntry({ startDate: at(3), dueDate: at(9), todayMidnight: today })).toBe('none');
  });

  it('no dates at all: nothing to classify', () => {
    expect(classifyPastEntry({ startDate: null, dueDate: null, todayMidnight: today })).toBe('none');
  });
});

describe('the two-working-day window', () => {
  const noHolidays = new Set<string>();
  const mon = Date.UTC(2026, 10, 9); // Monday 9 Nov 2026
  const d = (day: number) => new Date(Date.UTC(2026, 10, day));
  it('on a Monday, Friday (1 back) and Thursday (2 back) can still be added; Wednesday cannot', () => {
    expect(isBeyondBackdateWindow(d(6), mon, 2, noHolidays)).toBe(false);
    expect(isBeyondBackdateWindow(d(5), mon, 2, noHolidays)).toBe(false);
    expect(isBeyondBackdateWindow(d(4), mon, 2, noHolidays)).toBe(true);
  });
  it('a holiday is not counted', () => {
    expect(isBeyondBackdateWindow(d(3), mon, 2, new Set(['2026-11-06']))).toBe(true);
    expect(isBeyondBackdateWindow(d(4), mon, 2, new Set(['2026-11-06']))).toBe(false);
  });
});
