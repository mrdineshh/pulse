import { TasksService } from './tasks.service';

/**
 * Runs the real recomputeHeldDays() against a fake database: a task with a history of status changes, and what it writes back
 * (the days its end date moves, the exact working minutes, and the notes shown when the Updated end date is hovered).
 */
const at = (day: string, time: string) => new Date(`${day}T${time}+05:30`);

const HOLD = { id: 'hold', requiresHoldReason: true, isReviewStatus: false, key: 'on_hold', label: 'On Hold' };
const REVIEW = { id: 'review', requiresHoldReason: false, isReviewStatus: true, key: 'in_review', label: 'In Review' };
const WORKING = { id: 'prog', requiresHoldReason: false, isReviewStatus: false, key: 'in_progress', label: 'In Progress' };

async function run(events: { at: Date; to: typeof HOLD; reason?: string }[], opts: { current: typeof HOLD; due?: string } = { current: WORKING }) {
  const box: { value: { heldDays: number; heldMinutes: number } | null } = { value: null };
  const notes: { reason: string; days: number }[] = [];
  const fake: any = {
    prisma: {
      organizationSettings: { findFirst: async () => ({ timezone: 'Asia/Kolkata' }) },
      task: {
        findUnique: async () => ({ dueDate: new Date(`${opts.due ?? '2026-12-04'}T00:00:00Z`), startDate: new Date('2026-11-16T00:00:00Z'), completedAt: null, assigneeId: null, heldDays: 0, heldMinutes: null, assignee: null, status: opts.current }),
        update: async ({ data }: any) => { box.value = { heldDays: data.heldDays, heldMinutes: data.heldMinutes }; },
      },
      taskDateNote: {
        findFirst: async () => null,
        findMany: async () => [],
        count: async () => 0,
        deleteMany: async () => ({}),
        create: async ({ data }: any) => { notes.push({ reason: data.reason, days: data.days }); },
      },
      activityLogEntry: { findMany: async () => events.map((e) => ({ createdAt: e.at, metadata: { to: e.to.id, ...(e.to === HOLD ? { on_hold: true, on_hold_reason: e.reason ?? 'Waiting for customer' } : {}) } })) },
      workflowStatus: { findMany: async () => [HOLD, REVIEW, WORKING] },
      userLeave: { findMany: async () => [] },
      $transaction: async (fn: any) => fn(fake.prisma),
    },
    holidayCalendars: { getHolidayDateKeys: async () => new Set<string>() },
    isReviewStatus: (s: any) => Boolean(s.isReviewStatus || s.key === 'in_review'),
  };
  await (TasksService.prototype as any).recomputeHeldDays.call(fake, 'task-1');
  return { written: box.value, notes };
}

describe('hold and review are counted by the hour', () => {
  it('still waiting at 6:30 PM after 3 hours or more adds a working day, and the note says exactly how long and why', async () => {
    const { written, notes } = await run([{ at: at('2026-11-17', '14:30:00'), to: HOLD }, { at: at('2026-11-18', '09:00:00'), to: WORKING }]);
    expect(written).toEqual({ heldDays: 1, heldMinutes: 240 });
    expect(notes).toHaveLength(1);
    expect(notes[0].reason).toContain('On Hold (Waiting for customer)');
    expect(notes[0].reason).toContain('4 hours of working time');
    expect(notes[0].reason).toContain('1 working day later');
  });

  it('a long wait that is over before 6:30 PM moves nothing', async () => {
    const { written, notes } = await run([{ at: at('2026-11-17', '09:30:00'), to: HOLD }, { at: at('2026-11-17', '18:00:00'), to: WORKING }]);
    expect(written!.heldDays).toBe(0);
    expect(notes[0].reason).toContain('does not move');
  });

  it('8 hours in review give one day (review counts like hold)', async () => {
    const { written, notes } = await run([{ at: at('2026-11-17', '09:30:00'), to: REVIEW }, { at: at('2026-11-17', '18:30:00'), to: WORKING }]);
    expect(written).toEqual({ heldDays: 1, heldMinutes: 480 });
    expect(notes[0].reason).toContain('In Review');
  });

  it('a hold of 1 minute, or under 3 hours, does not move the end date at all', async () => {
    const tiny = await run([{ at: at('2026-11-17', '17:07:00'), to: HOLD }, { at: at('2026-11-17', '17:09:00'), to: WORKING }]);
    expect(tiny.written).toEqual({ heldDays: 0, heldMinutes: 2 });
    expect(tiny.notes[0].reason).toContain('does not move');
    expect(tiny.notes[0].reason).toContain('3 hours');
    const almost = await run([{ at: at('2026-11-17', '10:30:00'), to: HOLD }, { at: at('2026-11-17', '13:29:00'), to: WORKING }]);
    expect(almost.written).toEqual({ heldDays: 0, heldMinutes: 179 });
  });

  it('each day is judged on its own: held at 6:30 PM with 3 hours or more of that day; hours of different days never add up to a day', async () => {
    const { written, notes } = await run([
      { at: at('2026-11-17', '14:30:00'), to: HOLD }, { at: at('2026-11-18', '09:00:00'), to: WORKING }, // 4 hours to the end of the 17th: a day
      { at: at('2026-11-18', '09:30:00'), to: REVIEW }, { at: at('2026-11-18', '13:30:00'), to: WORKING }, // 4 hours, over before 6:30 PM: nothing
      { at: at('2026-11-19', '16:30:00'), to: HOLD }, { at: at('2026-11-20', '09:00:00'), to: WORKING }, // 2 hours to the end of the 19th: too short
      { at: at('2026-11-20', '10:30:00'), to: HOLD }, { at: at('2026-11-23', '09:00:00'), to: WORKING }, // 7 hours to the end of the 20th: a day
    ]);
    expect(written).toEqual({ heldDays: 2, heldMinutes: 1020 });
    expect(notes.map((n) => n.days)).toEqual([1, 0, 0, 1]);
    expect(notes[1].reason).toContain('4 hours of working time (8 hours in all)');
    expect(notes[2].reason).toContain('(10 hours in all)');
  });

  it('time outside working hours, at lunch, or on a weekend is never counted', async () => {
    const { written, notes } = await run([
      { at: at('2026-11-13', '19:00:00'), to: HOLD }, // Friday evening
      { at: at('2026-11-16', '09:00:00'), to: WORKING }, // Monday before the day starts
    ]);
    expect(written).toEqual({ heldDays: 0, heldMinutes: 0 });
    expect(notes).toHaveLength(0);
    const lunch = await run([{ at: at('2026-11-17', '13:30:00'), to: HOLD }, { at: at('2026-11-17', '14:30:00'), to: WORKING }]);
    expect(lunch.written).toEqual({ heldDays: 0, heldMinutes: 0 });
  });

  it('a task that is waiting right now counts the time up to now', async () => {
    const now = Date.now();
    const { written } = await run([{ at: new Date(now - 30 * 86_400_000), to: REVIEW }], { current: REVIEW });
    expect(written!.heldMinutes).toBeGreaterThan(480 * 10); // a month of waiting is many working days
    expect(written!.heldDays).toBeGreaterThan(10);
  });
});
