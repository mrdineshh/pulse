import { workedMinutes, workedMinutesByDay, type WorkedEvent, type WorkedTask } from './worked-time';

const at = (day: string, time: string) => new Date(`${day}T${time}+05:30`);
const ctx = (now: Date) => ({ holidays: new Set<string>(), tz: 'Asia/Kolkata', now });
const task = (o: Partial<WorkedTask> = {}): WorkedTask => ({ createdAt: at('2026-11-16', '09:00:00'), startDate: null, dueDate: null, completedAt: null, category: 'in_progress', ...o });
const go = (at_: Date, to: boolean, paused = false, from = !to): WorkedEvent => ({ at: at_, from, to, paused });

describe('hours used by a task counted in days', () => {
  it('counts started hours as whole hours: 5.1 hours is 6', () => {
    // moved to In Progress today at 9:30, now 2:36 PM: 4h (to 1:30) + 1h6m (2:30 to 3:36 is not reached)... 9:30 to 13:30 is 4h, 14:30 to 14:36 is 6 min
    const m = workedMinutes(task({ createdAt: at('2026-11-18', '09:00:00') }), [go(at('2026-11-18', '09:30:00'), true)], ctx(at('2026-11-18', '15:36:00')), { roundUp: true });
    expect(m).toBe(6 * 60); // 4h + 1h06m = 5.1h -> 6h
  });

  it('a task entered with a start date of yesterday counts yesterday as a full 8 hours, then today in real hours', () => {
    // start 17-11 (yesterday), entered and moved to In Progress today at 9:30; now 3:36 PM today
    const t = task({ createdAt: at('2026-11-18', '09:20:00'), startDate: new Date('2026-11-17T00:00:00Z') });
    const days = workedMinutesByDay(t, [go(at('2026-11-18', '09:30:00'), true)], ctx(at('2026-11-18', '15:36:00')), { roundUp: true });
    expect(days.get('2026-11-17')).toBe(480);
    expect(days.get('2026-11-18')).toBe(360);
    expect(workedMinutes(t, [go(at('2026-11-18', '09:30:00'), true)], ctx(at('2026-11-18', '15:36:00')), { roundUp: true })).toBe(840); // 14 hours
  });

  it('every earlier working day counts in full for a start date several days back, but not weekends', () => {
    // start Thursday 12-11, entered Monday 16-11
    const t = task({ createdAt: at('2026-11-16', '10:00:00'), startDate: new Date('2026-11-12T00:00:00Z') });
    const days = workedMinutesByDay(t, [go(at('2026-11-16', '10:00:00'), true)], ctx(at('2026-11-16', '18:30:00')), { roundUp: true });
    expect([...days.keys()]).toEqual(['2026-11-12', '2026-11-13', '2026-11-16']);
    expect(days.get('2026-11-12')).toBe(480);
    expect(days.get('2026-11-13')).toBe(480);
  });

  it('a task that simply sat in To Do does not get those days', () => {
    const t = task({ createdAt: at('2026-11-10', '10:00:00'), startDate: new Date('2026-11-17T00:00:00Z') });
    const days = workedMinutesByDay(t, [go(at('2026-11-18', '09:30:00'), true)], ctx(at('2026-11-18', '10:30:00')), { roundUp: true });
    expect([...days.keys()]).toEqual(['2026-11-18']);
    expect(days.get('2026-11-18')).toBe(60);
  });

  it('time on hold is not used time', () => {
    const t = task({ createdAt: at('2026-11-17', '09:00:00') });
    const m = workedMinutes(t, [go(at('2026-11-17', '09:30:00'), true), go(at('2026-11-17', '14:30:00'), false, true), go(at('2026-11-18', '09:30:00'), true)], ctx(at('2026-11-18', '18:30:00')), { roundUp: true });
    expect(m).toBe(240 + 480);
  });

  it('a finished task counts only the hours worked on its finishing day, rounded up', () => {
    const t = task({ createdAt: at('2026-11-17', '09:00:00'), completedAt: at('2026-11-17', '13:30:00'), category: 'done' });
    const m = workedMinutes(t, [go(at('2026-11-17', '09:30:00'), true), go(at('2026-11-17', '10:30:00'), false, true)], ctx(at('2026-11-18', '10:00:00')), { roundUp: true });
    // worked 1h (9:30 to 10:30), then waited: 1 hour, not a whole day
    expect(m).toBe(60);
  });

  it.each([['5.4h', '15:54:00', 360], ['5.9h', '16:24:00', 360], ['6.0h', '16:30:00', 360], ['6.1h', '16:36:00', 420]])('completing after %s of work counts the rounded-up hours, not a whole day', (_l, end, minutes) => {
    const t = task({ createdAt: at('2026-11-18', '09:00:00'), completedAt: at('2026-11-18', end), category: 'done' });
    expect(workedMinutes(t, [go(at('2026-11-18', '09:30:00'), true), go(at('2026-11-18', end), false)], ctx(at('2026-11-18', end)), { roundUp: true })).toBe(minutes);
  });

  it('a half-day task counts 4 hours a day at most', () => {
    const t = task({ createdAt: at('2026-11-17', '09:00:00'), halfDay: true });
    expect(workedMinutes(t, [go(at('2026-11-17', '09:30:00'), true)], ctx(at('2026-11-17', '18:30:00')), { roundUp: true })).toBe(240);
  });

  it('nothing to count for a task that was never worked', () => {
    expect(workedMinutes(task({ category: 'todo' }), [], ctx(at('2026-11-18', '10:00:00')), { roundUp: true })).toBeNull();
  });
});
