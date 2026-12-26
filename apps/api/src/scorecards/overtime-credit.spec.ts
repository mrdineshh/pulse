import { autoOffDays, overtimeDayCap, overtimeDayCredit, countedByItsDates, offDayMinutes, shareWholeHours } from './overtime-credit';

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

describe('a full-day task on a weekend counts from 9:30 until it is completed', () => {
  const key = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const at = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`);
  const sat = '2026-12-26';
  type Ev = [Date, 'go' | 'hold' | 'done'];
  const run = (events: Ev[], now: Date, completedAt: Date | null = null, day = sat, createdAt = at(sat, '15:12')) =>
    offDayMinutes({ createdAt, completedAt, statusEvents: events.map(([when, k]) => ({ at: when, toActive: k === 'go', paused: k === 'hold' })) }, day, now, key);

  it('open: from 9:30 until now, lunch left out, whatever time it was created', () => {
    expect(run([[at(sat, '15:12'), 'go']], at(sat, '15:13'))).toBe(300);
    expect(run([[at(sat, '10:00'), 'go']], at(sat, '23:00'))).toBe(480);
  });
  it('completed: from 9:30 until then, and nothing on later days', () => {
    expect(run([[at(sat, '10:00'), 'go']], at('2026-12-28', '10:00'), at(sat, '11:10'))).toBe(120);
    expect(run([], at('2026-12-28', '10:00'), at(sat, '11:10'), '2026-12-27')).toBe(0);
  });
  it('an earlier day of an open task counts whole', () => {
    expect(run([[at(sat, '10:00'), 'go']], at('2026-12-27', '11:00'))).toBe(480);
  });
  it('a day before the work was started earns nothing', () => {
    expect(run([[at('2026-12-27', '10:00'), 'go']], at('2026-12-27', '12:00'), at('2026-12-27', '12:00'), sat)).toBe(0);
  });
  it('working on past 9:30 never pays less than stopping there', () => {
    expect(run([[at(sat, '06:00'), 'go']], at(sat, '12:00'), at(sat, '09:45'), sat, at(sat, '06:00'))).toBe(240);
  });
  it('time on hold is left out', () => {
    expect(run([[at(sat, '09:30'), 'go'], [at(sat, '10:30'), 'hold'], [at(sat, '12:30'), 'go']], at(sat, '13:30'))).toBe(120);
  });
  it('started in the evening, it still counts from 9:30; all done before 9:30, it counts the time it took', () => {
    expect(run([[at(sat, '20:00'), 'go']], at(sat, '21:10'))).toBe(480);
    expect(run([[at(sat, '07:00'), 'go']], at(sat, '12:00'), at(sat, '08:15'), sat, at(sat, '07:00'))).toBe(120);
  });
  it.each<[string, string, string | null, number]>([
    ['created at 5:00 PM, still open at 7:30 PM: only up to 7:00 PM', '17:00', null, 120],
    ['created at 5:30 PM, completed at 9:30 PM that day', '17:30', '21:30', 240],
    ['created a minute before 5:00 PM counts from 9:30', '16:59', '19:30', 480],
    ['created at 8:00 PM, completed at 9:10 PM', '20:00', '21:10', 120],
    ['completed within the minute', '20:00', '20:00', 60],
  ])('%s', (_, created, done, minutes) => {
    const c = at(sat, created);
    expect(run([[c, 'go']], at(sat, done ?? '19:30'), done ? at(sat, done) : null, sat, c)).toBe(minutes);
  });
  it('created after 5 PM and not completed that day: up to 7:00 PM only, nothing when created later, and the next day is normal', () => {
    const sun = '2026-12-27';
    const open = (created: string, day: string) => run([[at(sat, created), 'go']], at(sun, '23:00'), at(sun, '23:00'), day, at(sat, created));
    expect(open('17:00', sat)).toBe(120);
    expect(open('19:30', sat)).toBe(0);
    expect(open('19:30', sun)).toBe(480);
  });
  it('created in the evening: time on hold is left out, and the next day counts from 9:30 again', () => {
    const c = at(sat, '18:00');
    expect(run([[c, 'go'], [at(sat, '19:00'), 'hold'], [at(sat, '21:00'), 'go']], at(sat, '22:00'), at(sat, '22:00'), sat, c)).toBe(120);
    expect(run([[c, 'go']], at('2026-12-27', '11:30'), at('2026-12-27', '11:30'), '2026-12-27', c)).toBe(120);
  });
  it('created in the evening with a claimed finish day (stored as 12:00 UTC): the click on Completed is the end', () => {
    const c = at(sat, '20:00');
    expect(run([[c, 'go'], [at(sat, '22:00'), 'done']], at(sat, '23:00'), new Date(`${sat}T12:00:00.000Z`), sat, c)).toBe(120);
  });
});

describe('several tasks on one day share its limit in whole hours', () => {
  it('adds up to the limit exactly', () => {
    expect(shareWholeHours([300, 300, 300], 480)).toEqual([180, 180, 120]);
    expect(shareWholeHours([480, 240], 480)).toEqual([300, 180]);
    expect(shareWholeHours([480, 480, 60], 480)).toEqual([240, 180, 60]);
    expect(shareWholeHours([60, 480], 480)).toEqual([60, 420]);
  });
});
