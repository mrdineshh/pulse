import { countPlannedDays, estimateTotalMinutes } from '@taskapp/shared-types';

/** A 2 day piece of work is 2 days on every screen, weekend or not (owner, 30 Nov 2026). */
describe('the days a piece of work is planned over', () => {
  const none = new Set<string>();
  it('counts working days', () => {
    expect(countPlannedDays('2026-11-12', '2026-11-13', none)).toBe(2);
    expect(countPlannedDays('2026-11-27', '2026-11-30', none)).toBe(2); // Friday to Monday
  });
  it('counts every day of work planned only on a weekend or holiday', () => {
    expect(countPlannedDays('2026-11-28', '2026-11-29', none)).toBe(2); // Saturday and Sunday
    expect(countPlannedDays('2026-11-28', '2026-11-28', none)).toBe(1);
    expect(countPlannedDays('2026-11-09', '2026-11-10', new Set(['2026-11-09', '2026-11-10']))).toBe(2);
  });
  it('never gives less than a day, and hours a day follow the same count', () => {
    expect(countPlannedDays('2026-11-20', '2026-11-19', none)).toBe(1);
    expect(estimateTotalMinutes({ value: 2, unit: 'hours', startDate: '2026-11-28', dueDate: '2026-11-29' })).toBe(240);
  });
});
