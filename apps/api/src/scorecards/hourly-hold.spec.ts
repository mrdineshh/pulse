import { WORKDAY_MINUTES, hoursText, workMinutesOnDay, workingDaysFor, holdDaysFor, holdMinutesUntilNextDay } from '@taskapp/shared-types';
import { holdMinutesInIntervals, isBusinessDay } from '../common/business-days.util';
import { computeCredits, type CreditContext, type CreditTask } from './task-credit';

const IST = 330 * 60_000;
const dayKey = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
const at = (day: string, time: string) => new Date(`${day}T${time}+05:30`);
const midnight = (day: string) => at(day, '00:00:00');
const minutesOn = (k: string, a: Date, b: Date) => workMinutesOnDay(k, a, b);

describe('working time by the hour', () => {
  it('a working day is 8 hours: 9:30 to 1:30 and 2:30 to 6:30, lunch never counts', () => {
    expect(WORKDAY_MINUTES).toBe(480);
    expect(workMinutesOnDay('2026-11-16', at('2026-11-16', '00:00:00'), at('2026-11-17', '00:00:00'))).toBe(480);
    expect(workMinutesOnDay('2026-11-16', at('2026-11-16', '10:30:00'), at('2026-11-16', '13:30:00'))).toBe(180);
    expect(workMinutesOnDay('2026-11-16', at('2026-11-16', '13:30:00'), at('2026-11-16', '14:30:00'))).toBe(0);
    expect(workMinutesOnDay('2026-11-16', at('2026-11-16', '12:00:00'), at('2026-11-16', '15:30:00'))).toBe(90 + 60);
    expect(workMinutesOnDay('2026-11-16', at('2026-11-16', '19:00:00'), at('2026-11-16', '23:00:00'))).toBe(0);
    expect(workMinutesOnDay('2026-11-16', at('2026-11-16', '06:00:00'), at('2026-11-16', '09:00:00'))).toBe(0);
  });

  it('the end date moves only for waiting of at least 3 hours a day: under 3 hours nothing, 3 to 10 hours one day, 11 hours two', () => {
    const h = (n: number) => Math.round(n * 60);
    expect(holdDaysFor(0)).toBe(0);
    expect(holdDaysFor(1)).toBe(0);
    expect(holdDaysFor(h(2.98))).toBe(0);
    expect(holdDaysFor(h(3))).toBe(1);
    expect(holdDaysFor(h(8))).toBe(1);
    expect(holdDaysFor(h(9))).toBe(1);
    expect(holdDaysFor(h(10.98))).toBe(1);
    expect(holdDaysFor(h(11))).toBe(2);
    expect(holdDaysFor(h(16))).toBe(2);
    expect(holdDaysFor(h(19))).toBe(3);
  });

  it('says how much more waiting moves the end date again', () => {
    expect(holdMinutesUntilNextDay(0)).toBe(180);
    expect(holdMinutesUntilNextDay(120)).toBe(60);
    expect(holdMinutesUntilNextDay(180)).toBe(480);
    expect(holdMinutesUntilNextDay(540)).toBe(120);
    expect(holdMinutesUntilNextDay(660)).toBe(480);
  });

  it('the old rounding helper is unchanged (still used for whole days elsewhere)', () => {
    expect(workingDaysFor(180)).toBe(1);
    expect(workingDaysFor(540)).toBe(2);
  });

  it('says hours in words', () => {
    expect(hoursText(180)).toBe('3 hours');
    expect(hoursText(90)).toBe('1 hour 30 minutes');
    expect(hoursText(45)).toBe('45 minutes');
  });

  it('counts only working time of working days (weekend and nights are free)', () => {
    // Friday 3 PM to Monday 11:30 AM: Friday 3:00-6:30 PM is 3.5h minus nothing (after lunch), Monday 9:30-11:30 is 2h
    const mins = holdMinutesInIntervals([[at('2026-11-13', '15:00:00'), at('2026-11-16', '11:30:00')]], new Set(), minutesOn);
    expect(mins).toBe(210 + 120);
  });

  it('counts time that is both on hold and on leave only once', () => {
    const mins = holdMinutesInIntervals(
      [[at('2026-11-16', '09:30:00'), at('2026-11-16', '13:30:00')], [at('2026-11-16', '10:00:00'), at('2026-11-16', '18:30:00')]],
      new Set(),
      minutesOn,
    );
    expect(mins).toBe(480);
  });

  it('a hold in the morning and a hold in the afternoon both cost the hours they really took', () => {
    const morning = holdMinutesInIntervals([[at('2026-11-16', '09:30:00'), at('2026-11-16', '13:30:00')]], new Set(), minutesOn);
    const afternoon = holdMinutesInIntervals([[at('2026-11-16', '14:30:00'), at('2026-11-16', '18:30:00')]], new Set(), minutesOn);
    expect(morning).toBe(240);
    expect(afternoon).toBe(240);
  });
});

const ctx: CreditContext = {
  memberIds: new Set(['A']),
  holidaysOf: () => new Set(),
  dayKey,
  isBusinessDay,
  nowKey: '2026-11-20',
  points: 5,
  basis: 'days',
  minEvidenceDays: 0.01,
  workMinutesOn: minutesOn,
};

function dayTask(o: Partial<CreditTask> & { done?: string }): CreditTask {
  return {
    id: 't',
    title: 't',
    assigneeId: 'A',
    collaboratorIds: [],
    dueDate: midnight('2026-11-20'),
    startDate: midnight('2026-11-16'),
    completedAt: o.done ? new Date(o.done) : null,
    createdAt: at('2026-11-16', '09:00:00'),
    estimateValue: 5,
    estimateUnit: 'days',
    category: o.done ? 'done' : 'in_progress',
    activeNow: !o.done,
    timeLogs: [],
    statusEvents: [],
    initialActive: false,
    ownerEvents: [],
    initialOwner: 'A',
    subtasks: [],
    parent: null,
    ...o,
  } as CreditTask;
}

describe('marks by the hour', () => {
  it('a day on hold for its first 4 hours earns half a day, and so does a day on hold for its last 4 hours', () => {
    const morningHold = dayTask({
      statusEvents: [
        { at: at('2026-11-16', '09:30:00'), toActive: true },
        { at: at('2026-11-17', '09:30:00'), toActive: false, paused: true },
        { at: at('2026-11-17', '13:30:00'), toActive: true },
      ],
    });
    const afternoonHold = dayTask({
      statusEvents: [
        { at: at('2026-11-16', '09:30:00'), toActive: true },
        { at: at('2026-11-17', '14:30:00'), toActive: false, paused: true },
        { at: at('2026-11-18', '09:30:00'), toActive: true },
      ],
    });
    const m = computeCredits([morningHold], ctx).credits.get('t')!.people.get('A')!.days;
    const a = computeCredits([afternoonHold], ctx).credits.get('t')!.people.get('A')!.days;
    expect(m.get('2026-11-17')).toBeCloseTo(0.5, 5);
    expect(a.get('2026-11-17')).toBeCloseTo(0.5, 5);
    expect(m.get('2026-11-16')).toBeCloseTo(1, 5);
  });

  it('every hour counts: 1 hour of work is an eighth of a day', () => {
    const t = dayTask({ statusEvents: [{ at: at('2026-11-17', '10:30:00'), toActive: true }, { at: at('2026-11-17', '11:30:00'), toActive: false }] });
    const days = computeCredits([t], ctx).credits.get('t')!.people.get('A')!.days;
    expect(days.get('2026-11-17')).toBeCloseTo(1 / 8, 5);
  });

  it('the day a task is finished counts as the whole 8 hours, less the hours it waited that day', () => {
    // started in the afternoon, finished at 4 PM the same day: the whole day
    const quick = dayTask({
      done: '2026-11-17T16:00:00+05:30',
      statusEvents: [{ at: at('2026-11-17', '15:00:00'), toActive: true }],
    });
    expect(computeCredits([quick], ctx).credits.get('t')!.people.get('A')!.days.get('2026-11-17')).toBeCloseTo(1, 5);
    // worked, then 3 hours in review in the morning of the finishing day (10:30 to 1:30), approved at 1:30 PM
    const reviewed = dayTask({
      done: '2026-11-17T13:30:00+05:30',
      statusEvents: [
        { at: at('2026-11-16', '10:00:00'), toActive: true },
        { at: at('2026-11-17', '10:30:00'), toActive: false, paused: true },
      ],
    });
    const d = computeCredits([reviewed], ctx).credits.get('t')!.people.get('A')!.days.get('2026-11-17')!;
    // 1 hour worked from 9:30 to 10:30 and 3 hours in review: 8 hours less 3 hours waited
    expect(d).toBeCloseTo(5 / 8, 5);
  });

  it('a task finished outside working hours earns the same day as one finished in the day, with no half-day shortcut', () => {
    // started and finished in the evening (7:00 to 7:10 PM): the whole finishing day, nothing extra
    const evening = dayTask({
      done: '2026-11-17T19:10:00+05:30',
      statusEvents: [{ at: at('2026-11-17', '19:00:00'), toActive: true }],
    });
    expect(computeCredits([evening], ctx).credits.get('t')!.people.get('A')!.days.get('2026-11-17')).toBeCloseTo(1, 5);
  });

  it('a day-based task created and finished entirely outside working hours earns just its hours: 10 minutes counts as 1 hour, an eighth of a day, and nothing more', () => {
    const t = dayTask({
      done: '2026-11-17T22:10:00+05:30',
      estimateValue: 3,
      offPiece: { person: 'A', day: '2026-11-17', hours: 1 },
      statusEvents: [{ at: at('2026-11-17', '22:00:00'), toActive: true }],
    });
    const credit = computeCredits([t], ctx).credits.get('t')!;
    expect(credit.load).toBeCloseTo(1 / 8, 5);
    expect(credit.early).toBe(0);
    expect(credit.budget).toBeCloseTo(1 / 8, 5); // the planned 3 days are not paid: only the hour
    expect(credit.people.get('A')!.days.get('2026-11-17')).toBeCloseTo(1 / 8, 5);
  });

  it('an hours-based task done entirely outside working hours earns exactly the time clocked', () => {
    const t = dayTask({ estimateUnit: 'hours', estimateValue: 2, done: '2026-11-21T15:00:00+05:30', offPiece: { person: 'A', day: '2026-11-21', hours: 1.5 } });
    const credit = computeCredits([t], ctx).credits.get('t')!;
    expect(credit.load).toBeCloseTo(1.5 / 8, 5);
  });
});
