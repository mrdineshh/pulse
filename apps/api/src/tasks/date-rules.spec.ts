import { countedFinishDay, markDay, timeLeftMinutes } from '@taskapp/shared-types';
import { plannedHourMinutes } from './planned-hours';
import { workedMinutes, type WorkedEvent, type WorkedTask } from './worked-time';

/** The owner's date and counting rules of 2026-11-27. 2026-11-27 is a Friday. */
const at = (day: string, time: string) => new Date(`${day}T${time}+05:30`);
const none = new Set<string>();

describe('which month a task belongs to', () => {
  it('end date in October: it is all in October, even if completed in November', () => {
    expect(countedFinishDay('2026-11-03', '2026-10-22')).toBe('2026-10-22');
    expect(markDay('2026-11-02', '2026-10-22')).toBe('2026-10-22');
  });

  it('started in October with its end date in November: marks stay on the days worked, counted in November', () => {
    expect(markDay('2026-10-29', '2026-11-01')).toBe('2026-10-29');
    expect(countedFinishDay('2026-11-01', '2026-11-01')).toBe('2026-11-01');
  });

  it('completed before the month of its end date: counted when it was completed', () => {
    expect(countedFinishDay('2026-10-28', '2026-11-13')).toBe('2026-10-28');
  });
});

describe('time left goes by the clock', () => {
  const left = (now: Date, o: { start?: string; end?: string; perDayMinutes?: number } = {}) =>
    timeLeftMinutes({ startKey: o.start ?? '2026-11-27', endKey: o.end ?? '2026-11-30', now, holidays: none, perDayMinutes: o.perDayMinutes }) / 60;

  it('counts what is left of today and a full day for each working day to the end date', () => {
    expect(left(at('2026-11-27', '09:00:00'))).toBe(16); // Friday and Monday: the weekend counts nothing
    expect(left(at('2026-11-27', '14:00:00'))).toBe(12); // 4 hours of today and Monday
    expect(left(at('2026-11-27', '19:00:00'))).toBe(8); // today is over
  });

  it('a task that starts later counts only its own days', () => {
    expect(left(at('2026-11-27', '09:00:00'), { start: '2026-11-30' })).toBe(8);
  });

  it('nothing is left after the end date', () => {
    expect(left(at('2026-12-01', '09:00:00'))).toBe(0);
  });

  it('a half-day task has 4 hours a day', () => {
    expect(left(at('2026-11-27', '09:00:00'), { perDayMinutes: 240 })).toBe(8);
  });
});

describe('the day a task is created counts whole once it is started that day', () => {
  const ctx = (now: Date) => ({ holidays: none, tz: 'Asia/Kolkata', now });
  const task = (o: Partial<WorkedTask> = {}): WorkedTask => ({ createdAt: at('2026-11-27', '15:00:00'), startDate: new Date('2026-11-27T00:00:00Z'), dueDate: new Date('2026-11-30T00:00:00Z'), completedAt: null, category: 'in_progress', ...o });
  const started = (when: Date): WorkedEvent => ({ at: when, from: false, to: true, paused: false });

  it('counts from 9:30, not from the time it was created or started', () => {
    // started at 3:05 PM, looked at 4:00 PM: 9:30 to 4:00 less lunch is 5.5 hours, shown as 6
    expect(workedMinutes(task(), [started(at('2026-11-27', '15:05:00'))], ctx(at('2026-11-27', '16:00:00')), { roundUp: true })).toBe(6 * 60);
  });

  it('does not count while it still waits in To Do', () => {
    expect(workedMinutes(task({ category: 'todo' }), [], ctx(at('2026-11-27', '16:00:00')), { roundUp: true })).toBeNull();
  });

  it('a task first started after 6:30 PM does not take the whole day', () => {
    expect(workedMinutes(task({ createdAt: at('2026-11-27', '22:50:00') }), [started(at('2026-11-27', '22:51:00'))], ctx(at('2026-11-27', '23:30:00')), { roundUp: true })).toBeNull();
  });

  it('cancelling a task that was never started does not give it its past days', () => {
    const t = task({ startDate: new Date('2026-11-25T00:00:00Z'), category: 'cancelled' });
    expect(workedMinutes(t, [{ at: at('2026-11-27', '16:00:00'), from: false, to: false, paused: false }], ctx(at('2026-11-27', '17:00:00')), { roundUp: true })).toBeNull();
  });

  it('a task started on a later day counts from when it was started', () => {
    const t = task({ createdAt: at('2026-11-26', '10:00:00'), startDate: new Date('2026-11-26T00:00:00Z') });
    expect(workedMinutes(t, [started(at('2026-11-27', '16:30:00'))], ctx(at('2026-11-27', '18:30:00')), { roundUp: true })).toBe(2 * 60);
  });
});

describe('hours-per-day tasks: the hours the plan counts without the clock', () => {
  const base = {
    startKey: '2026-11-25', createdKey: '2026-11-27', dueKey: '2026-11-30', finishKey: null as string | null, perDayMinutes: 180, started: true,
    isBusinessDay: (k: string) => ![0, 6].includes(new Date(`${k}T00:00:00Z`).getUTCDay()), clocked: new Map<string, number>(), nowKey: '2026-11-30',
  };

  it('the working days before it was typed in count the planned hours', () => {
    expect([...plannedHourMinutes(base)]).toEqual([['2026-11-25', 180], ['2026-11-26', 180]]);
  });

  it('nothing counts while it waits in To Do', () => {
    expect(plannedHourMinutes({ ...base, started: false }).size).toBe(0);
  });

  it('the finishing day counts the planned hours, or what was clocked if that is more', () => {
    expect(plannedHourMinutes({ ...base, finishKey: '2026-11-30' }).get('2026-11-30')).toBe(180);
    expect(plannedHourMinutes({ ...base, finishKey: '2026-11-30', clocked: new Map([['2026-11-30', 60]]) }).get('2026-11-30')).toBe(120);
    expect(plannedHourMinutes({ ...base, finishKey: '2026-11-30', clocked: new Map([['2026-11-30', 300]]) }).has('2026-11-30')).toBe(false);
  });

  it('dates already over: the planned days from start to end, once it is finished', () => {
    const over = { ...base, startKey: '2026-11-23', dueKey: '2026-11-24', createdKey: '2026-11-27' };
    expect(plannedHourMinutes(over).size).toBe(0);
    expect([...plannedHourMinutes({ ...over, finishKey: '2026-11-27' })]).toEqual([['2026-11-23', 180], ['2026-11-24', 180]]);
  });

  it('dates already over: time already typed in is part of the plan, never added on top', () => {
    const over = { ...base, startKey: '2026-11-23', dueKey: '2026-11-24', createdKey: '2026-11-27', finishKey: '2026-11-27' };
    expect(plannedHourMinutes({ ...over, clocked: new Map([['2026-11-27', 500]]) }).size).toBe(0);
    expect([...plannedHourMinutes({ ...over, clocked: new Map([['2026-11-27', 240]]) })]).toEqual([['2026-11-23', 120]]);
    // one of its days already typed in: the other day is still added
    expect([...plannedHourMinutes({ ...over, clocked: new Map([['2026-11-23', 180]]) })]).toEqual([['2026-11-24', 180]]);
  });
});
