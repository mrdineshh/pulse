import { DevicePushService } from './device-push.service';

const ALERT = { title: 'A task needs you', body: 'Click to read it in Pulse.', url: '/notifications?open=n1', tag: 'n1' };

function make(devices: { id: string; token: string }[], responses: { success: boolean; error?: { code: string; message: string } }[] = []) {
  const prisma = {
    devicePushToken: {
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(devices.length),
      findMany: jest.fn().mockResolvedValue(devices),
    },
  };
  const sendEachForMulticast = jest.fn().mockResolvedValue({ responses });
  const service = new DevicePushService(prisma as never);
  const messaging = jest.spyOn(service as never, 'messaging' as never).mockResolvedValue({ sendEachForMulticast } as never);
  return { service, prisma, sendEachForMulticast, messaging };
}

describe('DevicePushService', () => {
  it('registers a phone, and the same token moving to another person changes hands', async () => {
    const { service, prisma } = make([]);
    await service.register('u1', { token: 'tok-'.repeat(10), platform: 'android', appVersion: '1.0.0' });
    expect(prisma.devicePushToken.upsert).toHaveBeenCalledWith({
      where: { token: 'tok-'.repeat(10) },
      create: { userId: 'u1', token: 'tok-'.repeat(10), platform: 'android', appVersion: '1.0.0' },
      update: { userId: 'u1', platform: 'android', appVersion: '1.0.0' },
    });
  });

  it('only lets a person remove their own phone', async () => {
    const { service, prisma } = make([]);
    await service.unregister('u1', 'tok');
    expect(prisma.devicePushToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', token: 'tok' } });
  });

  it('does not even load Firebase when the person has no phone registered', async () => {
    const { service, messaging } = make([]);
    expect(await service.sendToUser('u1', ALERT)).toBe(0);
    expect(messaging).not.toHaveBeenCalled();
  });

  it('sends to every phone with the page the tap should open', async () => {
    const { service, sendEachForMulticast } = make([{ id: 'a', token: 't1' }, { id: 'b', token: 't2' }], [{ success: true }, { success: true }]);
    expect(await service.sendToUser('u1', ALERT)).toBe(2);
    const sent = sendEachForMulticast.mock.calls[0][0];
    expect(sent.tokens).toEqual(['t1', 't2']);
    expect(sent.data).toEqual({ url: '/notifications?open=n1', tag: 'n1' });
    expect(sent.notification).toEqual({ title: 'A task needs you', body: 'Click to read it in Pulse.' });
  });

  it('removes phones Firebase says are gone, keeps the others, and counts only the delivered', async () => {
    const { service, prisma } = make(
      [{ id: 'a', token: 't1' }, { id: 'b', token: 't2' }, { id: 'c', token: 't3' }],
      [{ success: true }, { success: false, error: { code: 'messaging/registration-token-not-registered', message: 'gone' } }, { success: false, error: { code: 'messaging/internal-error', message: 'later' } }],
    );
    expect(await service.sendToUser('u1', ALERT)).toBe(1);
    expect(prisma.devicePushToken.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['b'] } } });
    expect(prisma.devicePushToken.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['a'] } }, data: { lastUsedAt: expect.any(Date) } });
  });

  it('never throws: a Firebase failure only means nobody was told by phone', async () => {
    const { service, sendEachForMulticast } = make([{ id: 'a', token: 't1' }]);
    sendEachForMulticast.mockRejectedValue(new Error('no credentials'));
    await expect(service.sendToUser('u1', ALERT)).resolves.toBe(0);
  });
});
