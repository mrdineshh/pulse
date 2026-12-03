import { effectiveSendMinutes, isMailTime, nextMailTime } from './mail-window';

const IST = 'Asia/Kolkata';
const ist = (iso: string) => new Date(`${iso}+05:30`);

describe('the email window (8:00 AM to 8:00 PM, organisation time)', () => {
  it('is open from 8:00 up to, not including, 20:00', () => {
    expect(isMailTime(ist('2026-11-05T07:59:00'), IST)).toBe(false);
    expect(isMailTime(ist('2026-11-05T08:00:00'), IST)).toBe(true);
    expect(isMailTime(ist('2026-11-05T19:59:00'), IST)).toBe(true);
    expect(isMailTime(ist('2026-11-05T20:00:00'), IST)).toBe(false);
  });

  it('holds the 5:30 AM mail until 8:00 AM the same day', () => {
    expect(nextMailTime(ist('2026-11-05T05:30:00'), IST).toISOString()).toBe(ist('2026-11-05T08:00:00').toISOString());
  });

  it('holds an evening mail until 8:00 AM the next day', () => {
    expect(nextMailTime(ist('2026-11-05T21:15:00'), IST).toISOString()).toBe(ist('2026-11-06T08:00:00').toISOString());
    expect(nextMailTime(ist('2026-11-05T20:00:00'), IST).toISOString()).toBe(ist('2026-11-06T08:00:00').toISOString());
  });

  it('sends straight away inside the window', () => {
    const at = ist('2026-11-05T10:00:30');
    expect(nextMailTime(at, IST).getTime()).toBe(at.getTime());
  });

  it('uses the organisation clock, not the server clock', () => {
    // 02:00 UTC is 07:30 in India (closed) but 18:00 the day before in Los Angeles (open)
    const at = new Date('2026-11-05T02:00:00Z');
    expect(isMailTime(at, IST)).toBe(false);
    expect(isMailTime(at, 'America/Los_Angeles')).toBe(true);
  });
});

describe('scheduled mails (reports) are moved inside the window', () => {
  it('keeps a time that is already inside it', () => {
    expect(effectiveSendMinutes('09:00')).toBe(9 * 60);
    expect(effectiveSendMinutes('19:30')).toBe(19 * 60 + 30);
  });
  it('moves an early time to 8:00 AM', () => {
    expect(effectiveSendMinutes('06:00')).toBe(8 * 60);
  });
  it('moves a late time to just before 8:00 PM', () => {
    expect(effectiveSendMinutes('21:00')).toBe(19 * 60 + 59);
    expect(effectiveSendMinutes('20:00')).toBe(19 * 60 + 59);
  });
});

describe('the Friday summary time', () => {
  // imported lazily so the existing imports above stay untouched
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { isWeeklySummaryTime } = require('./mail-window');
  it('waits until 6:30 PM on a Friday', () => {
    expect(isWeeklySummaryTime('Fri', 17 * 60)).toBe(false);
    expect(isWeeklySummaryTime('Fri', 18 * 60 + 29)).toBe(false);
    expect(isWeeklySummaryTime('Fri', 18 * 60 + 30)).toBe(true);
  });
  it('closes with the mail window at 8:00 PM', () => {
    expect(isWeeklySummaryTime('Fri', 19 * 60 + 59)).toBe(true);
    expect(isWeeklySummaryTime('Fri', 20 * 60)).toBe(false);
  });
  it('is only on Fridays', () => {
    expect(isWeeklySummaryTime('Thu', 19 * 60)).toBe(false);
    expect(isWeeklySummaryTime('Mon', 19 * 60)).toBe(false);
  });
});
