import { countWorkingDays, estimateTotalMinutes, WORK_DAY_MINUTES } from '@taskapp/shared-types';
import { plannedSpan } from './marks-span';

const ymd = (d: Date) => d.toISOString().slice(0, 10);
// holidays on weekdays all over the calendar, including a Monday in the middle of a 6 day task (the case that made 5 and 6 days look the same)
const HOLIDAYS = new Set(['2030-01-14', '2030-01-26', '2030-02-12', '2026-11-20', '2026-12-25', '2027-01-26']);

describe('a task of n working days really spans n working days', () => {
  it.each(['2030-01-07', '2030-01-10', '2030-01-12', '2026-11-19', '2026-11-21'])('from %s, for every n up to 40', (from) => {
    for (let n = 1; n <= 40; n++) {
      const { start, due } = plannedSpan(n, HOLIDAYS, new Date(`${from}T00:00:00Z`));
      expect(countWorkingDays(ymd(start), ymd(due), HOLIDAYS)).toBe(n);
    }
  });

  it('5 and 6 days are different tasks even when a holiday falls on the sixth day', () => {
    const five = plannedSpan(5, HOLIDAYS, new Date('2030-01-07T00:00:00Z'));
    const six = plannedSpan(6, HOLIDAYS, new Date('2030-01-07T00:00:00Z'));
    expect(ymd(five.due)).toBe('2030-01-11');
    expect(ymd(six.due)).toBe('2030-01-15'); // the Monday holiday is skipped
    const minutes = (n: number) => { const s = plannedSpan(n, HOLIDAYS, new Date('2030-01-07T00:00:00Z')); return estimateTotalMinutes({ value: 1, unit: 'hours', startDate: s.start, dueDate: s.due }); };
    // (the planned time of an hours task counts the working days between its dates: here with no holidays known to the shared maths, the weekday count)
    expect(minutes(6)!).toBeGreaterThan(minutes(5)!);
  });

  it('a day-based task is its number of days, whatever the dates', () => {
    for (let n = 1; n <= 30; n++) expect(estimateTotalMinutes({ value: n, unit: 'days', startDate: null, dueDate: null })).toBe(n * WORK_DAY_MINUTES);
  });
});
