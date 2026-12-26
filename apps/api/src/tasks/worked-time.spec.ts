import { workedMinutes } from './worked-time';

const at = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`);
const D = (s: string) => new Date(`${s}T00:00:00Z`);

it('a half day task claimed finished on its own day stays 4 hours, however many days later Completed was clicked', () => {
  const minutes = workedMinutes(
    { createdAt: at('2026-12-21', '17:00'), startDate: D('2026-12-21'), dueDate: D('2026-12-21'), completedAt: new Date('2026-12-21T12:00:00.000Z'), category: 'done', halfDay: true },
    [{ at: at('2026-12-21', '17:00'), from: false, to: true, paused: false }, { at: at('2026-12-23', '09:22'), from: true, to: false, paused: false }],
    { holidays: new Set(), tz: 'Asia/Kolkata', now: at('2026-12-26', '10:00') },
    { roundUp: true },
  );
  expect(minutes).toBe(240);
});
