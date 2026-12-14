import { isWithinWorkingHours, workDayEndFor } from './time.util';
import { renderEmailHtml, toneForHeading } from '../notifications/mail/mail-template';

const IST = 'Asia/Kolkata';
/** An instant from an India wall-clock time. */
const ist = (iso: string) => new Date(`${iso}+05:30`);

describe('office hours (Monday to Friday, 9:30 AM to 6:30 PM)', () => {
  it('is open from 9:30 up to, not including, 6:30 PM on a weekday', () => {
    expect(isWithinWorkingHours(ist('2026-11-02T09:29:00'), IST)).toBe(false); // Monday, a minute early
    expect(isWithinWorkingHours(ist('2026-11-02T09:30:00'), IST)).toBe(true);
    expect(isWithinWorkingHours(ist('2026-11-02T18:29:00'), IST)).toBe(true);
    expect(isWithinWorkingHours(ist('2026-11-02T18:30:00'), IST)).toBe(false);
  });

  it('is closed on Saturday and Sunday', () => {
    expect(isWithinWorkingHours(ist('2026-11-07T11:00:00'), IST)).toBe(false);
    expect(isWithinWorkingHours(ist('2026-11-08T11:00:00'), IST)).toBe(false);
  });

  it('uses the organisation timezone, not the server clock', () => {
    // 04:30 UTC is 10:00 in India (open) but 20:30 the day before in Los Angeles (closed)
    const at = new Date('2026-11-02T04:30:00Z');
    expect(isWithinWorkingHours(at, IST)).toBe(true);
    expect(isWithinWorkingHours(at, 'America/Los_Angeles')).toBe(false);
  });

  it('ends a run at 6:30 PM of the day it started', () => {
    const end = workDayEndFor(ist('2026-11-02T14:10:30'), IST);
    expect(end?.toISOString()).toBe(ist('2026-11-02T18:30:00').toISOString());
  });

  it('does not cap a run that started outside office hours (an admin clocking in late)', () => {
    expect(workDayEndFor(ist('2026-11-02T20:00:00'), IST)).toBeNull();
    expect(workDayEndFor(ist('2026-11-07T10:00:00'), IST)).toBeNull();
  });
});

describe('email template', () => {
  it('renders the blue Pulse layout with the title, button and escaped text', () => {
    const html = renderEmailHtml({
      title: 'Review <now>',
      greeting: 'Hi Asha,',
      body: 'Two things need you.\n\n• First & foremost\n• Second',
      facts: [{ label: 'Task', value: 'Quote "Q4"' }],
      sections: [{ heading: 'Finish these', lines: ['• Report: due 5 Nov'] }],
      button: { label: 'Open in Pulse', url: 'https://pulse.example/tasks/1' },
      tag: { text: 'Review needed', tone: 'amber' },
    });
    expect(html).toContain('Pulse');
    expect(html).toContain('#3d5bff'); // the app's blue
    expect(html).toContain('Review &lt;now&gt;'); // never raw user text
    expect(html).toContain('First &amp; foremost');
    expect(html).toContain('Quote &quot;Q4&quot;');
    expect(html).toContain('href="https://pulse.example/tasks/1"');
    expect(html).toContain('Review needed');
    expect(html).not.toContain('<now>');
  });

  it('shows the Pulse logo image at the top, never a plain letter P', () => {
    const before = process.env.APP_BASE_URL;
    process.env.APP_BASE_URL = 'https://pulse.example';
    const html = renderEmailHtml({ title: 'Hello', body: 'Hi' });
    if (before === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = before;
    expect(html).toContain('<img src="https://pulse.example/pulse-logo.png"');
    expect(html).not.toContain('line-height:38px">P</td>');
  });

  it('leaves out the button and facts when there are none', () => {
    const before = process.env.APP_BASE_URL;
    delete process.env.APP_BASE_URL;
    delete process.env.ALLOWED_ORIGIN;
    const html = renderEmailHtml({ title: 'Hello', body: 'Plain message' });
    if (before !== undefined) process.env.APP_BASE_URL = before;
    expect(html).not.toContain('<a href');
    expect(html).toContain('Plain message');
  });

  it('draws number tiles, a bar chart, a meter and task cards with no images or scripts', () => {
    const html = renderEmailHtml({
      title: 'Your week',
      body: 'Here is how it went.',
      stats: [{ label: 'This week', value: '12.5', sub: 'marks earned', tone: 'green' }],
      chart: { title: 'Marks by week', unit: 'marks', bars: [{ label: '5 Oct', value: 4 }, { label: '12 Oct', value: 6 }, { label: '19 Oct', value: 9, current: true }] },
      meter: { title: 'Against your best', value: 9, max: 12, caption: 'nearly there' },
      bars: { title: 'Where it came from', unit: 'marks', items: [{ label: 'Calls', value: 6 }, { label: 'Tasks', value: 3, tone: 'green' }] },
      sections: [{ heading: 'Overdue', lines: ['• Report: due 3 Nov'] }, { heading: 'Finished', lines: ['• Plan: done 4 Nov'] }],
    });
    expect(html).toContain('12.5'); // a tile
    expect(html).toContain('Average'); // the chart's summary line
    expect(html).toContain('▲ +3'); // the change since the last bar
    expect(html).toContain('Against your best');
    expect(html).not.toContain('How it adds up'); // the tiles and headings already give the counts
    expect(html).toContain('#e2566c'); // the overdue list is red (coral)
    expect(html).not.toMatch(/<script|<canvas|<svg/i);
  });

  it('colours a list by what it says', () => {
    expect(toneForHeading('Overdue tasks')).toBe('red');
    expect(toneForHeading('Finished this week')).toBe('green');
    expect(toneForHeading('Waiting for your review')).toBe('amber');
  });
});
