import { countBusinessDaysBetween, isOverdueOnBusinessDay } from './business-days.util';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const none = new Set<string>();

describe('the day of grace after an end date', () => {
  it('is not overdue on the end date or on the first working day after it', () => {
    expect(isOverdueOnBusinessDay(d('2026-11-02'), d('2026-11-02'), none)).toBe(false);
    expect(isOverdueOnBusinessDay(d('2026-11-02'), new Date('2026-11-03T10:00:00Z'), none)).toBe(false); // Tuesday: the day of grace
  });
  it('is overdue from the second working day', () => {
    expect(isOverdueOnBusinessDay(d('2026-11-02'), new Date('2026-11-04T05:00:00Z'), none)).toBe(true); // Wednesday
  });
  it('does not count a weekend: a Friday end date is still in grace on Monday', () => {
    expect(countBusinessDaysBetween(d('2026-11-06'), new Date('2026-11-09T05:00:00Z'), none)).toBe(1);
    expect(isOverdueOnBusinessDay(d('2026-11-06'), new Date('2026-11-09T05:00:00Z'), none)).toBe(false);
    expect(isOverdueOnBusinessDay(d('2026-11-06'), new Date('2026-11-10T05:00:00Z'), none)).toBe(true);
  });
});

describe('the grace day is given once per task', () => {
  it('a task whose end date was reset has no grace day', () => {
    // Monday end date, Tuesday: with a grace day it is not overdue, without one it is
    expect(isOverdueOnBusinessDay(d('2026-11-02'), new Date('2026-11-03T10:00:00Z'), none, 1)).toBe(false);
    expect(isOverdueOnBusinessDay(d('2026-11-02'), new Date('2026-11-03T10:00:00Z'), none, 0)).toBe(true);
  });
});
