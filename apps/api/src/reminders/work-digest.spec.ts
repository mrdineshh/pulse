import { RemindersService } from './reminders.service';

const DAY = 86_400_000;
const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
const inDays = (n: number) => new Date(today.getTime() + n * DAY);

type Row = { id: string; title: string; assigneeId: string; dueDate: Date | null; startDate: Date | null; onHoldSince: Date | null; onHoldReason: { label: string } | null; status: { category: string; requiresHoldReason: boolean }; parentTask: { title: string; isGroup: boolean } | null; subtasks: { id: string }[] };
const row = (o: Partial<Row> & { title: string }): Row => ({ id: o.title, assigneeId: 'u1', dueDate: null, startDate: null, onHoldSince: null, onHoldReason: null, status: { category: 'in_progress', requiresHoldReason: false }, parentTask: null, subtasks: [], ...o });

async function digestFor(rows: Row[]) {
  const sent: { type: string; payload: Record<string, unknown> }[] = [];
  const fake = {
    prisma: { task: { findMany: async () => rows }, reminderLog: { findFirst: async () => null, create: async () => ({}) } },
    notifications: { notify: async (_u: string, type: string, payload: Record<string, unknown>) => void sent.push({ type, payload }) },
    once: async () => true,
  };
  const proto = RemindersService.prototype as unknown as { workDigest: () => Promise<number> };
  await proto.workDigest.call(fake);
  return sent;
}
const lines = (p: Record<string, unknown>) => (p.sections as { heading: string; lines: string[] }[]).flatMap((s) => s.lines).join('\n');

describe('the daily work reminder', () => {
  it('does not mention a long main task whose end date is far away, even though it is in progress', async () => {
    const sent = await digestFor([row({ title: 'Pulse Integration', dueDate: inDays(26), subtasks: [{ id: 's' }] })]);
    expect(sent).toHaveLength(0);
  });

  it('mentions a subtask whose end date is in 2 days, together with its main task', async () => {
    const sent = await digestFor([
      row({ title: 'Pulse Integration', dueDate: inDays(26), subtasks: [{ id: 's' }] }),
      row({ title: 'Integrating mail', dueDate: inDays(2), parentTask: { title: 'Pulse Integration', isGroup: false } }),
    ]);
    expect(sent).toHaveLength(1);
    expect(lines(sent[0].payload)).toContain('Pulse Integration › Integrating mail');
    expect(lines(sent[0].payload)).toContain('in 2 days');
    expect(lines(sent[0].payload)).not.toContain('Pulse Integration: due');
  });

  it('says nothing about holding tasks unless a task is on hold, and lists late work first', async () => {
    const late = await digestFor([row({ title: 'Late one', dueDate: inDays(-3) }), row({ title: 'Soon', dueDate: inDays(1) })]);
    expect(String(late[0].payload.summary)).not.toMatch(/hold/i);
    expect(lines(late[0].payload).indexOf('Late one')).toBeLessThan(lines(late[0].payload).indexOf('Soon'));
    expect(late[0].payload.overdue).toBe(1);
    const held = await digestFor([row({ title: 'Paused', status: { category: 'in_progress', requiresHoldReason: true }, onHoldSince: inDays(-4), onHoldReason: { label: 'Other' } })]);
    expect(String(held[0].payload.summary)).toMatch(/hold/i);
    expect(lines(held[0].payload)).toContain('has been on hold for 4 days (Other)');
    expect(lines(held[0].payload)).toContain('send it for review, or cancel it');
    const fresh = await digestFor([row({ title: 'Just paused', status: { category: 'in_progress', requiresHoldReason: true }, onHoldSince: inDays(-1) })]);
    expect(lines(fresh[0].payload)).toContain('on hold for 1 day');
    expect(lines(fresh[0].payload)).not.toContain('cancel it');
  });

  it('reminds about a task whose start date has passed and is still in To Do', async () => {
    const sent = await digestFor([row({ title: 'Not started', status: { category: 'todo', requiresHoldReason: false }, startDate: inDays(-2), dueDate: inDays(10) })]);
    expect(lines(sent[0].payload)).toContain('Not started: start date passed');
  });
});
