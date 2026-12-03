import { autoOffDays, overtimeDayCap, overtimeDayCredit, countedByItsDates } from './overtime-credit';

describe('an approved overtime day', () => {
  it('is a whole 8-hour day on a day-based task when it is a weekend or a holiday, whatever hours were typed', () => {
    for (const typed of [60, 120, 480, 1500]) {
      expect(overtimeDayCredit({ dayBased: true, offDay: true, claimedMinutes: typed, claimDays: 2 })).toEqual({ minutes: 480, whole: true });
    }
  });

  it('is counted by the hours given for an ordinary working day, even on a day-based task', () => {
    expect(overtimeDayCredit({ dayBased: true, offDay: false, claimedMinutes: 120, claimDays: 1 })).toEqual({ minutes: 120, whole: false });
    expect(overtimeDayCredit({ dayBased: true, offDay: false, claimedMinutes: 240, claimDays: 2 })).toEqual({ minutes: 120, whole: false });
  });

  it('is counted by the hours given on an hours-per-day task, weekend or not', () => {
    expect(overtimeDayCredit({ dayBased: false, offDay: true, claimedMinutes: 180, claimDays: 1 })).toEqual({ minutes: 180, whole: false });
    expect(overtimeDayCredit({ dayBased: false, offDay: false, claimedMinutes: 90, claimDays: 1 })).toEqual({ minutes: 90, whole: false });
  });

  it('a claim of three weekend days on a day-based task is three whole days', () => {
    const per = overtimeDayCredit({ dayBased: true, offDay: true, claimedMinutes: 60, claimDays: 3 });
    expect(per.minutes * 3).toBe(24 * 60);
  });

  it('the daily limit is a whole day for a whole-day claim and 4 hours otherwise', () => {
    expect(overtimeDayCap(true, false)).toBe(480);
    expect(overtimeDayCap(false, true)).toBe(480);
    expect(overtimeDayCap(false, false)).toBe(240);
  });
});

describe('a task planned entirely on weekend or holiday days', () => {
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const off = (k: string) => new Date(`${k}T00:00:00Z`).getUTCDay() % 6 === 0;
  const task = (start: string, due: string, extra: Partial<{ estimateUnit: string; category: string; hasSubtasks: boolean }> = {}) => ({ startDate: new Date(`${start}T00:00:00Z`), dueDate: new Date(`${due}T00:00:00Z`), estimateUnit: 'days', category: 'done', hasSubtasks: false, ...extra });

  it('counts every weekend day that has come as overtime by itself, with nothing to ask', () => {
    expect(autoOffDays(task('2026-11-21', '2026-11-22'), key, off, '2026-11-23')).toEqual(['2026-11-21', '2026-11-22']);
  });
  it('counts only the days that have already come', () => {
    expect(autoOffDays(task('2026-11-21', '2026-11-22', { category: 'in_progress' }), key, off, '2026-11-21')).toEqual(['2026-11-21']);
  });
  it('does nothing when one of the days is a working day, when the work was never started, or for tasks counted in hours', () => {
    expect(autoOffDays(task('2026-11-20', '2026-11-22'), key, off, '2026-11-23')).toEqual([]);
    expect(autoOffDays(task('2026-11-21', '2026-11-22', { category: 'todo' }), key, off, '2026-11-23')).toEqual([]);
    expect(autoOffDays(task('2026-11-21', '2026-11-22', { estimateUnit: 'hours' }), key, off, '2026-11-23')).toEqual([]);
  });
});

describe('a short piece outside working hours never cuts down a task counted by its dates', () => {
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const weekend = (k: string) => [0, 6].includes(new Date(`${k}T00:00:00Z`).getUTCDay());
  const task = (start: string, due: string, unit = 'days') => ({ startDate: new Date(`${start}T00:00:00Z`), dueDate: new Date(`${due}T00:00:00Z`), estimateUnit: unit, category: 'done', hasSubtasks: false });
  // 2026-11-28 is a Saturday, 29 a Sunday, 27 a Friday, 30 a Monday
  it('Saturday to Sunday, ticked off on Sunday evening: both days count', () => {
    expect(countedByItsDates(task('2026-11-28', '2026-11-29'), '2026-11-29', key, weekend, '2026-11-29')).toBe(true);
  });
  it('a single weekend day done that evening counts as the weekend day', () => {
    expect(countedByItsDates(task('2026-11-29', '2026-11-29'), '2026-11-29', key, weekend, '2026-11-29')).toBe(true);
  });
  it('started on an earlier working day: those days count in full', () => {
    expect(countedByItsDates(task('2026-11-27', '2026-11-30'), '2026-11-30', key, weekend, '2026-11-30')).toBe(true);
    expect(countedByItsDates(task('2026-11-27', '2026-11-28', 'hours'), '2026-11-28', key, weekend, '2026-11-28')).toBe(true);
  });
  it('a working day piece done in the evening is still paid by the time it took', () => {
    expect(countedByItsDates(task('2026-11-30', '2026-11-30'), '2026-11-30', key, weekend, '2026-11-30')).toBe(false);
  });
  it('an hours task on one weekend day keeps its clock', () => {
    expect(countedByItsDates(task('2026-11-29', '2026-11-29', 'hours'), '2026-11-29', key, weekend, '2026-11-29')).toBe(false);
  });
});
