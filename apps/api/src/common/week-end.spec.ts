import { weekEndMs } from './time.util';

const end = (day: string) => new Date(weekEndMs(Date.parse(`${day}T00:00:00Z`))).toISOString().slice(0, 10);

describe('this week ends on Sunday', () => {
  it('from a Monday, a Friday and the Sunday itself', () => {
    expect(end('2026-12-14')).toBe('2026-12-20');
    expect(end('2026-12-18')).toBe('2026-12-20');
    expect(end('2026-12-20')).toBe('2026-12-20');
  });
});
