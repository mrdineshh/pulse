import { NotificationsService } from './notifications.service';

/** The bell asks every few seconds: the answer is kept for a moment, and forgotten the moment anything about that person changes. */
function make() {
  const findMany = jest.fn().mockResolvedValue([]);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = { notification: { findMany, updateMany }, task: { findMany: jest.fn().mockResolvedValue([]) } };
  const service = new NotificationsService(prisma as never, {} as never, {} as never, {} as never, {} as never);
  return { service, findMany };
}

describe('NotificationsService.list cache', () => {
  it('answers a second question from the same person without asking the database again', async () => {
    const { service, findMany } = make();
    await Promise.all([service.list('u1', false), service.list('u1', false)]);
    await service.list('u1', false);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('keeps people apart', async () => {
    const { service, findMany } = make();
    await service.list('u1', false);
    await service.list('u2', false);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('forgets the answer when the person reads or clears something', async () => {
    const { service, findMany } = make();
    await service.list('u1', false);
    await service.markRead('u1', 'n1');
    await service.list('u1', false);
    await service.clearAll('u1', false);
    await service.list('u1', false);
    expect(findMany).toHaveBeenCalledTimes(3);
  });

  it('never keeps a failed answer', async () => {
    const { service, findMany } = make();
    findMany.mockRejectedValueOnce(new Error('database busy'));
    await expect(service.list('u1', false)).rejects.toThrow('database busy');
    await service.list('u1', false);
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
