import { isBusinessDay } from '../common/business-days.util';
import { computeCredits, type CreditContext, type CreditTask } from './task-credit';

const IST = 330 * 60_000;
const dayKey = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
const at = (day: string, time = '10:00:00') => new Date(`${day}T${time}+05:30`);
const midnight = (day: string) => at(day, '00:00:00');
const ctx: CreditContext = { memberIds: new Set(['A']), holidaysOf: () => new Set(), dayKey, isBusinessDay, nowKey: '2026-11-05', points: 5, basis: 'days', minEvidenceDays: 0.25 };

function finishedWithoutWork(o: Partial<CreditTask> = {}): CreditTask {
  return {
    id: 'x', title: 'x', assigneeId: 'A', collaboratorIds: [], dueDate: midnight('2026-11-03'), startDate: midnight('2026-11-02'), completedAt: at('2026-11-03'), createdAt: at('2026-11-03'),
    estimateValue: 2, estimateUnit: 'days', category: 'done', activeNow: false, timeLogs: [], statusEvents: [{ at: at('2026-11-03'), toActive: false }], initialActive: false,
    ownerEvents: [], initialOwner: 'A', subtasks: [], parent: null, ...o,
  } as CreditTask;
}

describe('marks approval in the credit engine', () => {
  it('a task waiting for approval earns nothing and is marked as held', () => {
    const t = finishedWithoutWork({ marks: { state: 'pending', awarded: null, creditDate: null } });
    const c = computeCredits([t], ctx).credits.get('x')!;
    expect(c.held).toBe('pending');
    expect(c.load).toBe(0);
    expect(c.people.size).toBe(0);
  });

  it('a refused task earns nothing', () => {
    const t = finishedWithoutWork({ marks: { state: 'rejected', awarded: null, creditDate: null } });
    expect(computeCredits([t], ctx).credits.get('x')!.held).toBe('rejected');
  });

  it('exact marks from a manager replace the day-by-day calculation', () => {
    const t = finishedWithoutWork({ marks: { state: 'approved', awarded: 7, creditDate: midnight('2026-11-03') } });
    const c = computeCredits([t], ctx).credits.get('x')!;
    expect(c.lump).toBe(7);
    expect(c.load).toBe(0);
  });

  it('an approved task with no number is paid by its planned days even though it was never in progress', () => {
    const t = finishedWithoutWork({ marks: { state: 'approved', awarded: null, creditDate: null } });
    const c = computeCredits([t], ctx).credits.get('x')!;
    expect(c.load).toBeGreaterThan(0);
    expect(c.lump).toBeUndefined();
  });

  it('an approved hours task with no time logged is paid by its planned days; an unapproved one is not', () => {
    const base = { estimateUnit: 'hours', estimateValue: 6, statusEvents: [] };
    const approved = finishedWithoutWork({ ...base, marks: { state: 'approved', awarded: null, creditDate: null } });
    expect(computeCredits([approved], ctx).credits.get('x')!.load).toBeGreaterThan(0);
    // typed in on its start day, so it is not an entry for past dates
    const plain = finishedWithoutWork({ ...base, createdAt: at('2026-11-02') });
    expect(computeCredits([plain], ctx).credits.get('x')!.load).toBe(0);
  });

  it('an hours task entered for dates already started counts its planned hours with no approval', () => {
    const late = finishedWithoutWork({ estimateUnit: 'hours', estimateValue: 6, statusEvents: [] });
    const c = computeCredits([late], ctx).credits.get('x')!;
    // the day before it was typed in: 6 planned hours; the finishing day counts only what was clocked (nothing here)
    expect(c.load).toBeGreaterThan(0);
    expect([...c.auto.get('A')!.values()]).toEqual([360]);
  });

  it('planned hours of several late entries on one day share its 8 hours', () => {
    const late = (id: string) => finishedWithoutWork({ id, title: id, estimateUnit: 'hours', estimateValue: 6, statusEvents: [] });
    const { credits } = computeCredits([late('x'), late('y')], ctx);
    for (const day of ['2026-11-02']) {
      const shown = ['x', 'y'].reduce((sum, id) => sum + (credits.get(id)!.auto.get('A')?.get(day) ?? 0), 0);
      expect(shown).toBe(480);
    }
  });

  it('a task with real work is unaffected by an approval with no number', () => {
    const worked = finishedWithoutWork({ statusEvents: [{ at: at('2026-11-02'), toActive: true }, { at: at('2026-11-03'), toActive: false }], marks: { state: 'approved', awarded: null, creditDate: null } });
    const plain = { ...worked, marks: undefined } as CreditTask;
    expect(computeCredits([worked], ctx).credits.get('x')!.load).toBe(computeCredits([plain], ctx).credits.get('x')!.load);
  });
});
