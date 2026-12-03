import { endAsOf, lastWorkingDayOf, monthState, type DateNote, type MonthContext } from './month-share';

const D = (s: string) => new Date(`${s}T00:00:00Z`);
const weekday = (k: string) => D(k).getUTCDay() % 6 !== 0;
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const note = (kind: string, from: string | null, createdAt: string, days = 0): DateNote => ({ kind, fromDate: from ? D(from) : null, toDate: null, days, createdAt: D(createdAt) });

const ctx = (o: Partial<MonthContext> = {}): MonthContext => ({ nowKey: '2026-11-15', endedKey: null, endMonthAsOf: () => '2026-11', isWorkingDay: weekday, ...o });

describe('the last working day of a month', () => {
  it('steps back over a weekend and holidays', () => {
    expect(lastWorkingDayOf('2026-10', weekday)).toBe('2026-10-30'); // 31 October 2026 is a Saturday
    expect(lastWorkingDayOf('2026-11', weekday)).toBe('2026-11-30');
    expect(lastWorkingDayOf('2026-10', (k) => weekday(k) && k !== '2026-10-30')).toBe('2026-10-29');
  });
});

describe('what a month is to a task that runs on', () => {
  it('is given its finishing share once its last working day arrives with the task planned past it', () => {
    expect(monthState('2026-10', ctx({ nowKey: '2026-10-29' }))).toBe('open');
    expect(monthState('2026-10', ctx({ nowKey: '2026-10-30' }))).toBe('given');
    expect(monthState('2026-10', ctx())).toBe('given');
  });
  it('gets nothing early when the work ended inside it', () => {
    expect(monthState('2026-10', ctx({ endedKey: '2026-10-28' }))).toBe('open');
  });
  it('is only closed when the task was still planned to end inside it', () => {
    expect(monthState('2026-10', ctx({ endMonthAsOf: () => '2026-10' }))).toBe('closed');
  });
});

describe('the end date as it stood then', () => {
  it('ignores changes made afterwards', () => {
    const notes = [note('edited', '2026-10-30', '2026-11-04')];
    expect(dayOf(endAsOf(D('2026-11-20'), 0, notes, '2026-10-30', dayOf).due)).toBe('2026-10-30');
    expect(dayOf(endAsOf(D('2026-11-20'), 0, notes, '2026-11-05', dayOf).due)).toBe('2026-11-20');
  });
  it('leaves out days that were waited afterwards', () => {
    const notes = [note('hold', null, '2026-10-20', 2), note('hold', null, '2026-11-03', 3)];
    expect(endAsOf(D('2026-10-28'), 5, notes, '2026-10-30', dayOf).heldDays).toBe(2);
  });
});
