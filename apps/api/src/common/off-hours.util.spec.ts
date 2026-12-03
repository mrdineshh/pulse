import { isShortOffPiece } from './off-hours.util';

// IST = UTC + 5:30. 2026-11-13 is a Friday, 2026-11-14 a Saturday, 2026-11-16 a Monday.
const ist = (day: string, hhmm: string) => new Date(Date.parse(`${day}T${hhmm}:00Z`) - 330 * 60_000);
const none = new Set<string>();

describe('work started and finished outside working time', () => {
  it('counts a task started and finished on a Saturday', () => {
    expect(isShortOffPiece(ist('2026-11-14', '11:00'), ist('2026-11-14', '17:00'), none)).toBe(true);
  });
  it('counts a task started and finished on a weekday evening', () => {
    expect(isShortOffPiece(ist('2026-11-13', '19:00'), ist('2026-11-13', '21:30'), none)).toBe(true);
  });
  it('does not count work started in office hours', () => {
    expect(isShortOffPiece(ist('2026-11-13', '16:00'), ist('2026-11-13', '17:00'), none)).toBe(false);
  });
  it('does not count work that ran on into the next working day', () => {
    expect(isShortOffPiece(ist('2026-11-13', '19:00'), ist('2026-11-16', '11:00'), none)).toBe(false);
  });
  it('does not count a task that is not finished', () => {
    expect(isShortOffPiece(ist('2026-11-14', '11:00'), null, none)).toBe(false);
  });
});
