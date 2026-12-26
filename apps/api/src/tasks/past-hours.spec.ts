import { plannedDayList, countPlannedDays } from '@taskapp/shared-types';

describe('plannedDayList', () => {
  it('lists the working days and skips the weekend', () => {
    expect(plannedDayList('2026-12-17', '2026-12-22', new Set())).toEqual(['2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22']);
  });
  it('lists every day when the range holds only weekend days', () => {
    expect(plannedDayList('2026-12-19', '2026-12-20', new Set())).toEqual(['2026-12-19', '2026-12-20']);
  });
  it('is empty when the range is backwards, and as long as countPlannedDays otherwise', () => {
    expect(plannedDayList('2026-12-22', '2026-12-21', new Set())).toEqual([]);
    expect(plannedDayList('2026-12-14', '2026-12-24', new Set()).length).toBe(countPlannedDays('2026-12-14', '2026-12-24', new Set()));
  });
});
