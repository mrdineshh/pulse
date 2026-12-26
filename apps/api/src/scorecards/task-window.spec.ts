import { inTaskWindow } from '../common/business-days.util';

/** Marks and hours count from the start date to the end date, never after the finish day (from 1 October 2026). */
describe('inTaskWindow', () => {
  const fri = '2026-10-30', mon = '2026-11-02';
  it('ends on the Friday end date when Completed is marked on Monday', () => {
    expect(inTaskWindow(fri, '2026-10-26', fri, mon)).toBe(true);
    expect(inTaskWindow(mon, '2026-10-26', fri, mon)).toBe(false);
  });
  it('stops at the finish day when that is earlier than the end date, and starts at the start date', () => {
    expect(inTaskWindow(mon, '2026-10-26', '2026-11-06', fri)).toBe(false);
    expect(inTaskWindow('2026-10-23', '2026-10-26', fri, null)).toBe(false);
  });
  it('keeps the finishing day of work done before its planned start', () => {
    expect(inTaskWindow(fri, mon, '2026-11-06', fri)).toBe(true);
  });
  it('has no end for a task without an end date, and leaves September as it was', () => {
    expect(inTaskWindow(mon, fri, null, null)).toBe(true);
    expect(inTaskWindow('2026-09-30', '2026-09-01', '2026-09-10', null)).toBe(true);
  });
});
