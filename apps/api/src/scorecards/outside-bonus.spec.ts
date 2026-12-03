import { scoreCalls } from './call-credit';
import { DEFAULT_SCORECARD_SETTINGS } from '@taskapp/shared-types';

/** Weekend, holiday and outside-hours work earns its normal marks and a bonus on top (owner, 30 Nov 2026). */
describe('the outside hours bonus', () => {
  const call = { id: 'c', person: 'u', customer: 'x', day: '2026-11-28', minutes: 30, outside: true };
  it('is 10 percent unless an admin changes it', () => {
    expect(DEFAULT_SCORECARD_SETTINGS.outside_hours_bonus_pct).toBe(10);
  });
  it('is added on top of the normal marks of a call approved as outside hours', () => {
    const [normal] = scoreCalls([{ ...call, outside: false }], 5, 30);
    expect(scoreCalls([call], 5, 30)[0].marks).toBeCloseTo(normal.marks * 1.1, 2);
    expect(scoreCalls([call], 5, 30, 25)[0].marks).toBeCloseTo(normal.marks * 1.25, 2);
    expect(scoreCalls([call], 5, 30, 0)[0].marks).toBeCloseTo(normal.marks, 2);
  });
});
