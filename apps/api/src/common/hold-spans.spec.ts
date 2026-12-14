import { heldOnDay } from '@taskapp/shared-types';
import { holdSpans } from './hold-spans';

const at = (d: number) => new Date(Date.UTC(2026, 11, d, 5));
const to = (day: number, status: string) => ({ createdAt: at(day), metadata: { to: status } });
const hold = new Set(['hold']);

describe('when a task was on hold', () => {
  it('keeps each hold with its start and end, and leaves the current one open', () => {
    expect(holdSpans([to(1, 'doing'), to(3, 'hold'), to(5, 'doing'), to(14, 'hold')], hold, at(14), true))
      .toEqual([{ from: at(3), to: at(5) }, { from: at(14), to: null }]);
  });
  it('falls back to the day it was held when the history does not say', () => {
    expect(holdSpans([], hold, at(9), true)).toEqual([{ from: at(9), to: null }]);
    expect(holdSpans([], hold, null, false)).toEqual([]);
  });
});

describe('heldOnDay', () => {
  // times are India time (+05:30); 4 December 2026 is a Friday
  const span = (from: string, to: string | null) => [{ from: `2026-12-04T${from}:00+05:30`, to: to && `2026-12-04T${to}:00+05:30` }];
  const now = new Date('2026-12-10T12:00:00+05:30');

  it('is a held day when still waiting at 6:30 PM after 3 hours or more', () => expect(heldOnDay(span('15:00', null), '2026-12-04', now)).toBe(true));
  it('is a worked day when the hold began late in the day', () => expect(heldOnDay(span('17:00', null), '2026-12-04', now)).toBe(false));
  it('is a worked day when the task was resumed before 6:30 PM', () => expect(heldOnDay(span('09:30', '17:00'), '2026-12-04', now)).toBe(false));
});
