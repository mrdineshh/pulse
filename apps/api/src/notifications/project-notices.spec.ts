import { mailActionUrl, signMailAction, verifyMailAction } from '../common/mail-action-token';
import { NotificationsService } from './notifications.service';

/** Notices on a group project: everyone hears, and a button in a mail only ever acts as the person who got it. */
describe('a notice about a group project', () => {
  const link = (userId: string) => mailActionUrl('https://pulse.example', 'complete', signMailAction({ taskId: 't', userId, action: 'complete' }));
  const signedFor = (url: string) => verifyMailAction(decodeURIComponent(url.split('?t=')[1]))?.userId;

  async function send(type: string, payload: Record<string, unknown>, workMode = 'group') {
    const got: { to: string; payload: Record<string, any> }[] = [];
    const fake = {
      prisma: { task: { findUnique: async () => ({ workMode, assigneeId: 'lead', collaborators: [{ userId: 'lead' }, { userId: 'second' }, { userId: 'third' }] }) } },
      notifyOne: async (to: string, _type: string, p: Record<string, any>) => void got.push({ to, payload: p }),
      alsoOnProject: (NotificationsService.prototype as any).alsoOnProject,
    };
    await NotificationsService.prototype.notify.call(fake as never, 'lead', type, payload as never);
    return got;
  }

  it('tells everyone on it, each with buttons signed for themselves', async () => {
    const got = await send('due_today', { taskId: 't', actions: [{ label: 'Mark as complete', url: link('lead') }] });
    expect(got.map((g) => g.to)).toEqual(['lead', 'second', 'third']);
    expect(got.map((g) => signedFor(g.payload.actions[0].url))).toEqual(['lead', 'second', 'third']);
  });

  it('does not tell the person who did it, and leaves other tasks alone', async () => {
    expect((await send('status_changed', { taskId: 't', actorId: 'second' })).map((g) => g.to)).toEqual(['lead', 'third']);
    expect((await send('status_changed', { taskId: 't' }, 'relay')).map((g) => g.to)).toEqual(['lead']);
  });
});
