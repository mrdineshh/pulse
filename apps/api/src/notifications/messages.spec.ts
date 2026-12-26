import { NOTIFICATION_CATEGORIES } from '@taskapp/shared-types';
import { factsFor, messageFor, REQUEST_TYPES, WRITTEN_TYPES } from './messages';

const asked = { taskId: 't1', taskTitle: 'Billing export', requesterName: 'Ravi Kumar', assigneeName: 'Ravi Kumar', byName: 'Ravi Kumar' };

describe('what Pulse says', () => {
  it('every kind of notification has its own words', () => {
    const kinds = NOTIFICATION_CATEGORIES.flatMap((c) => c.types as string[]);
    expect(kinds.filter((k) => !WRITTEN_TYPES.includes(k))).toEqual([]);
  });

  it('never shows an empty value, a code name or a long dash', () => {
    const bad: string[] = [];
    for (const type of WRITTEN_TYPES) {
      for (const payload of [{}, asked]) {
        const m = messageFor(type, payload);
        const all = `${m.title} ${m.body} ${m.button} ${m.tag.text}`;
        if (!m.title || /undefined|\bnull\b|NaN|\[object|—|…|_/.test(all)) bad.push(`${type}: ${all}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('a request says who is asking and on which task, in the title and in the table under it', () => {
    for (const type of REQUEST_TYPES) {
      const m = messageFor(type, asked);
      expect({ type, title: m.title }).toEqual({ type, title: expect.stringContaining('Ravi Kumar') });
      expect(m.title).toContain('Billing export');
      expect(factsFor(type, asked)).toEqual(expect.arrayContaining([{ label: 'Asked by', value: 'Ravi Kumar' }]));
    }
  });

  it('a request says what is wanted and why', () => {
    const request = { taskTitle: 'Billing export', requesterName: 'Ravi Kumar', actionType: 'delete', reason: 'Made twice by mistake' };
    const m = messageFor('task_action_requested', request);
    expect(m.title).toBe('Ravi Kumar asks to delete a task: Billing export');
    expect(m.body).toBe('Ravi Kumar wants to delete this task for ever. Reason: Made twice by mistake. Open it and approve or decline.');
    expect(factsFor('task_action_requested', request)).toEqual([
      { label: 'Asked by', value: 'Ravi Kumar' },
      { label: 'Wants to', value: 'Delete this task for ever' },
      { label: 'Task', value: 'Billing export' },
      { label: 'Reason', value: 'Made twice by mistake' },
    ]);
    expect(messageFor('overtime_requested', { requesterName: 'Ravi Kumar', minutes: 180, day: '2026-11-28', note: 'Fixed the export' }).body)
      .toBe('Ravi Kumar says they worked 3h outside office hours on 28 Nov 2026. What they did: Fixed the export. Check it, then approve or decline. Marks are added only if you approve.');
  });

  it('a task about to end says to mark it complete as soon as possible', () => {
    const m = messageFor('due_soon', { taskTitle: 'Billing export', dueDate: '2026-12-01', dayLabel: 'tomorrow' });
    expect(m.title).toBe('Ends tomorrow: Billing export');
    expect(m.body).toContain('mark it complete as soon as possible');
    expect(messageFor('due_today', { taskTitle: 'Billing export' }).title).toBe('Ends today, mark it complete: Billing export');
  });
});
