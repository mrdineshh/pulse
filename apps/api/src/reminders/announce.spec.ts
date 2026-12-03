import { RemindersService } from './reminders.service';

describe('the one-time announcement', () => {
  it('goes to every active person once, in the app only, and never again', async () => {
    const sentTo: { id: string; type: string; channels: string[] }[] = [];
    const told = new Set<string>();
    const fake = {
      prisma: { user: { findMany: async () => [{ id: 'a' }, { id: 'b' }] } },
      notifications: { notify: async (id: string, type: string, _p: unknown, channels: string[]) => void sentTo.push({ id, type, channels }) },
      // the real "once" remembers who already has it
      once: async (_k: string, _s: string, id: string) => { if (told.has(id)) return false; told.add(id); return true; },
    };
    const announce = (RemindersService.prototype as unknown as { announceOnce: (k: string, t: string, m: string) => Promise<number> }).announceOnce;
    expect(await announce.call(fake, 'k', 'Title', 'Message')).toBe(2);
    expect(sentTo.map((s) => s.id)).toEqual(['a', 'b']);
    expect(sentTo.every((s) => s.type === 'announcement' && s.channels.length === 1 && s.channels[0] === 'in_app')).toBe(true);
    expect(await announce.call(fake, 'k', 'Title', 'Message')).toBe(0); // second run: nobody is told again
    expect(sentTo).toHaveLength(2);
  });
});
