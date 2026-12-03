import { buildTips, trendText, WeeklyService } from './weekly.service';
import { renderEmailHtml } from '../notifications/mail/mail-template';

const base = { mine: { calls: 0, finished: 0, flags: [], marksThisWeek: 6 }, peers: { calls: [4, 6, 8], finishedSubtasks: 0 }, callPoints: 5, longTasksWithoutSubtasks: [] as string[] };

describe('trend text (a person is only ever compared with their own earlier week)', () => {
  it('says up, down or the same, with the earlier number', () => {
    expect(trendText(12, 8)).toBe('You earned 12 marks this week, up from 8 the week before.');
    expect(trendText(5, 9.5)).toBe('You earned 5 marks this week, down from 9.5 the week before.');
    expect(trendText(7, 7)).toBe('You earned 7 marks this week, the same as the week before.');
    expect(trendText(4, 0)).toBe('You earned 4 marks this week.');
    expect(trendText(0, 0)).toBe('No marks were earned this week.');
  });
});

describe('ideas for next week', () => {
  it('suggests logging calls when teammates log them and this person does not, without naming anyone', () => {
    const tips = buildTips(base);
    expect(tips).toHaveLength(1);
    expect(tips[0]).toContain('Teammates logged about 6 customer calls');
    expect(tips[0]).toContain('earns 5 marks');
  });

  it('says nothing about calls when teammates log none, or when this person logs a fair number', () => {
    expect(buildTips({ ...base, peers: { calls: [0, 0, 0], finishedSubtasks: 0 }, mine: { ...base.mine } }).join(' ')).not.toContain('calls');
    expect(buildTips({ ...base, mine: { ...base.mine, calls: 6 } }).join(' ')).not.toContain('Teammates logged');
  });

  it('suggests splitting a long task into subtasks, and mentions how many subtasks teammates finished', () => {
    const tips = buildTips({ ...base, peers: { calls: [], finishedSubtasks: 7 }, longTasksWithoutSubtasks: ['Econz CRM'] });
    expect(tips[0]).toContain('"Econz CRM" is a long task with no subtasks');
    expect(tips[0]).toContain('Teammates finished 7 subtasks');
  });

  it('turns the manager flags into friendly advice and gives a start when nothing was earned', () => {
    const flagged = buildTips({ ...base, peers: { calls: [], finishedSubtasks: 0 }, mine: { ...base.mine, flags: [{ key: 'idle', text: '' }] } });
    expect(flagged.join(' ')).toContain('still in To Do');
    expect(buildTips({ ...base, peers: { calls: [], finishedSubtasks: 0 }, mine: { ...base.mine, marksThisWeek: 0 } })[0]).toContain('Nothing was earned this week');
  });

  it('gives a friendly line when there is nothing to fix', () => {
    const tips = buildTips({ ...base, peers: { calls: [], finishedSubtasks: 0 } });
    expect(tips).toHaveLength(1);
    expect(tips[0]).toContain('steady week');
  });

  it('gives at most four ideas', () => {
    const flags = ['idle', 'no_time', 'no_evidence', 'estimate'].map((key) => ({ key, text: '' }));
    expect(buildTips({ ...base, mine: { ...base.mine, flags }, longTasksWithoutSubtasks: ['A'] }).length).toBeLessThanOrEqual(4);
  });
});

describe('the Monday warm-up', () => {
  const DAY = 86_400_000;
  const monday = '2026-11-02';
  const at = (n: number) => new Date(Date.parse(`${monday}T00:00:00Z`) + n * DAY);
  const row = (o: Record<string, unknown>) => ({ title: 'T', assigneeId: 'u1', dueDate: null, startDate: null, onHoldSince: null, onHoldReason: null, status: { category: 'in_progress', requiresHoldReason: false }, parentTask: null, ...o });

  async function warmUp(rows: unknown[]) {
    const sent: { type: string; payload: Record<string, unknown> }[] = [];
    const fake = {
      prisma: { task: { findMany: async () => rows }, userRole: { findMany: async () => [] }, reminderLog: { findFirst: async () => null, create: async () => ({}) } },
      notifications: { notify: async (_u: string, type: string, payload: Record<string, unknown>) => void sent.push({ type, payload }) },
      once: async () => true,
      exemptUsers: async () => new Set<string>(),
    };
    await (WeeklyService.prototype as unknown as { mondayWarmUp: (d: string) => Promise<number> }).mondayWarmUp.call(fake, monday);
    return sent;
  }
  const text = (p: Record<string, unknown>) => (p.sections as { heading: string; lines: string[] }[]).map((s) => `${s.heading}\n${s.lines.join('\n')}`).join('\n');

  it('lists what is due this week, what carried over, what is on hold and what is ready to start', async () => {
    const sent = await warmUp([
      row({ title: 'Due Wednesday', dueDate: at(2) }),
      row({ title: 'Old one', dueDate: at(-3) }),
      row({ title: 'Paused', status: { category: 'in_progress', requiresHoldReason: true }, onHoldReason: { label: 'Other' } }),
      row({ title: 'Soon to start', status: { category: 'todo', requiresHoldReason: false }, startDate: at(1), dueDate: at(20) }),
      row({ title: 'Far away', dueDate: at(30) }),
    ]);
    expect(sent).toHaveLength(1);
    const out = text(sent[0].payload);
    expect(out).toContain('Ending this week\n• Due Wednesday: Wednesday');
    expect(out).toContain('Still open from before\n• Old one');
    expect(out).toContain('Paused: Other');
    expect(out).toContain('Soon to start: starts');
    expect(out).not.toContain('Far away');
    expect(sent[0].payload.count).toBe(4);
  });

  it('shows a subtask with its main task and sends nothing when there is nothing to plan', async () => {
    const sub = await warmUp([row({ title: 'Mail', dueDate: at(3), parentTask: { title: 'Pulse Integration', isGroup: false } })]);
    expect(text(sub[0].payload)).toContain('Pulse Integration › Mail');
    expect(await warmUp([row({ title: 'Far away', dueDate: at(30) })])).toHaveLength(0);
  });
});

describe('the weekly email chart', () => {
  it('draws one bar per week, marks the current one and shows only values', () => {
    const html = renderEmailHtml({
      title: 'Your week in Pulse: 12 marks',
      body: 'You earned 12 marks this week.',
      chart: { title: 'Your marks, week by week', unit: 'marks', bars: [{ label: '5 Oct', value: 4 }, { label: '12 Oct', value: 0 }, { label: '19 Oct', value: 12, current: true }] },
    });
    expect(html).toContain('Your marks, week by week');
    expect(html).toContain('5 Oct');
    expect(html).toContain('19 Oct');
    expect((html.match(/border-radius:8px 8px 3px 3px/g) ?? []).length).toBe(3);
    expect(html).toContain('The dark blue bar is the latest period');
  });
});
