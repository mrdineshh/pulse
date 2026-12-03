import { addBusinessDays } from '../common/business-days.util';
import { countHeldDays } from './held-days';

/** 2026-11-27 is a Friday. */
const at = (day: string, time = '10:00:00') => new Date(`${day}T${time}+05:30`);
const none = new Set<string>();

function run(due: string, waits: [Date, Date][], o: { openNow?: boolean; typedAt?: Date } = {}) {
  const dueDate = new Date(`${due}T00:00:00Z`);
  const steps = countHeldDays({ dueDate, waits, openNow: o.openNow ?? false, typedAt: o.typedAt ?? null, graceDays: 1, holidays: none, tz: 'Asia/Kolkata' });
  const days = steps[steps.length - 1]?.days ?? 0;
  return { days, end: addBusinessDays(dueDate, days, none).toISOString().slice(0, 10), steps };
}

describe('how far the end date of a waiting task moves', () => {
  it('an end date typed by hand covers only the waiting before it: the wait after it counts in full', () => {
    const r = run('2026-11-20', [[at('2026-11-04', '16:53:00'), at('2026-11-16', '17:36:00')], [at('2026-11-19', '11:36:00'), at('2026-11-27', '15:00:00')]], { openNow: true, typedAt: at('2026-11-19', '11:35:00') });
    expect(r.steps[0]).toEqual({ days: 0, floor: 0, absorbed: true });
    // 19, 20, 23, 24, 25 and 26 were waited out; the 27th is not over yet
    expect(r.days).toBe(6);
    expect(r.end).toBe('2026-11-30');
  });

  it('a task held on its end day too late to count that day still never shows a past end date', () => {
    const r = run('2026-11-25', [[at('2026-11-25', '17:00:00'), at('2026-11-27', '11:00:00')]], { openNow: true });
    expect(r.end).toBe('2026-11-27');
  });

  it('once such a wait is over, the end date is not before the day it ended', () => {
    const r = run('2026-11-25', [[at('2026-11-25', '17:00:00'), at('2026-11-27', '11:00:00')]]);
    expect(r.end).toBe('2026-11-27');
  });

  it('a task put on hold in its day of grace is not overdue, so it never shows a past date', () => {
    const r = run('2026-11-23', [[at('2026-11-24', '16:30:00'), at('2026-11-27', '11:00:00')]], { openNow: true });
    expect(r.end).toBe('2026-11-27');
  });

  it('a task already overdue when it was put on hold keeps its past date', () => {
    const r = run('2026-11-16', [[at('2026-11-25', '10:00:00'), at('2026-11-27', '11:00:00')]], { openNow: true });
    expect(r.days).toBe(2);
    expect(r.end).toBe('2026-11-18');
  });

  it('a few hours on hold in the day of grace, over before 6:30 PM, move nothing', () => {
    const r = run('2026-11-26', [[at('2026-11-27', '10:00:00'), at('2026-11-27', '14:00:00')]]);
    expect(r.days).toBe(0);
  });
});
