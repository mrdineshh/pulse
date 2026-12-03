import { TasksService } from './tasks.service';
import { claimMinutes } from '../scorecards/overtime-credit';

/** The one-time catch-up after the hold rule changed: it counts every task with held days again, in batches, remembers where it got to, and stops when done. */
function world(taskCount: number, claims: { id: string; day: string; endDay: string | null; minutes: number }[] = [], opts: { shrinkTo?: number; subtaskEnds?: Record<string, string> } = {}) {
  const state = new Map<string, unknown>();
  const counted: string[] = [];
  const updated: { id: string; minutes: number }[] = [];
  const restored: string[] = [];
  const ids = Array.from({ length: taskCount }, (_, i) => `t${String(i).padStart(4, '0')}`);
  const held = new Map(ids.map((id) => [id, 1])); // every task had one held day under the old rule
  const fake: any = {
    prisma: {
      systemHealthState: {
        findUnique: async ({ where }: any) => (state.has(where.key) ? { value: state.get(where.key) } : null),
        upsert: async ({ where, create }: any) => { state.set(where.key, create.value); },
      },
      task: {
        findMany: async ({ where, take }: any) => {
          if (where.parentTaskId) return opts.subtaskEnds?.[where.parentTaskId] ? [{ dueDate: new Date(`${opts.subtaskEnds[where.parentTaskId]}T00:00:00Z`), heldDays: 0 }] : [];
          const after = where.id?.gt as string | undefined;
          return ids.filter((id) => !after || id > after).slice(0, take).map((id) => ({ id }));
        },
        findUnique: async ({ where }: any) => ({ dueDate: new Date('2026-11-24T00:00:00Z'), heldDays: held.get(where.id) ?? 0, heldMinutes: 2, heldHalves: 0 }),
        update: async ({ where, data }: any) => { held.set(where.id, data.heldDays); restored.push(where.id); },
      },
      overtimeRequest: {
        findMany: async () => claims,
        update: async ({ where, data }: any) => { updated.push({ id: where.id, minutes: data.minutes }); },
      },
    },
    // the real recount would write the new, smaller number
    recomputeHeldDays: async (id: string) => { counted.push(id); held.set(id, opts.shrinkTo ?? 0); },
    endWithHolds: (due: Date, days: number) => new Date(due.getTime() + (days ?? 0) * 86_400_000),
  };
  fake.alignOvertimeClaims = (TasksService.prototype as any).alignOvertimeClaims;
  const run = () => (TasksService.prototype as any).migrateHoldRule.call(fake);
  return { run, counted, updated, state, restored, held };
}

describe('the hold rule catch-up', () => {
  it('counts every task again, a hundred at a time, and finishes', async () => {
    const w = world(250);
    expect(await w.run()).toMatchObject({ recounted: 100, done: false });
    expect(await w.run()).toMatchObject({ recounted: 200, done: false });
    expect(await w.run()).toMatchObject({ recounted: 250, done: true });
    expect(w.counted).toHaveLength(250);
    expect(new Set(w.counted).size).toBe(250); // none counted twice
  });

  it('never runs again once it is done', async () => {
    const w = world(5);
    await w.run();
    expect(await w.run()).toBe('done');
    expect(w.counted).toHaveLength(5);
  });

  it('with nothing to count it still finishes', async () => {
    const w = world(0);
    expect(await w.run()).toMatchObject({ recounted: 0, done: true });
  });

  it('brings the hours stored on weekend claims of day-based tasks in line (8 hours a day), and leaves the rest alone', async () => {
    // 2026-11-14 is a Saturday, 15 a Sunday, 16 a Monday
    const w = world(0, [
      { id: 'weekend', day: '2026-11-14', endDay: '2026-11-15', minutes: 120 },
      { id: 'already', day: '2026-11-14', endDay: null, minutes: 480 },
      { id: 'mixed', day: '2026-11-15', endDay: '2026-11-16', minutes: 300 },
    ]);
    const r = await w.run();
    expect(r).toMatchObject({ done: true, overtime_claims_updated: 1 });
    expect(w.updated).toEqual([{ id: 'weekend', minutes: 960 }]);
  });
});

describe('a task with a part planned inside its old, longer end', () => {
  it('keeps its end date, so it is not put On Hold', async () => {
    const w = world(1, [], { subtaskEnds: { t0000: '2026-11-25' } }); // the part ends the day after the task's own end
    expect(await w.run()).toMatchObject({ done: true, kept_end_date: 1 });
    expect(w.held.get('t0000')).toBe(1); // the old day is put back
  });

  it('is counted afresh when nothing is planned inside it', async () => {
    const w = world(1);
    expect(await w.run()).toMatchObject({ done: true, kept_end_date: 0 });
    expect(w.held.get('t0000')).toBe(0);
  });
});

describe('what a claim is worth', () => {
  const off = (k: string) => ['2026-11-14', '2026-11-15'].includes(k);
  it('a whole day for each weekend day of a day-based task, the typed hours otherwise', () => {
    expect(claimMinutes({ day: '2026-11-14', endDay: '2026-11-15', minutes: 60 }, true, off)).toBe(960);
    expect(claimMinutes({ day: '2026-11-15', endDay: '2026-11-16', minutes: 600 }, true, off)).toBe(480 + 300);
    expect(claimMinutes({ day: '2026-11-14', endDay: '2026-11-15', minutes: 180 }, false, off)).toBe(180);
  });
});
