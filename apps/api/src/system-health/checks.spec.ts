import { ChecksService } from './checks.service';
import { currentRelease } from './issue-sink';

const service = () => {
  const s = new ChecksService({} as never, {} as never, {} as never, {} as never);
  s.retryDelayMs = 1;
  return s;
};

describe('self-checks', () => {
  it('tries a failing check once more before saying it failed', async () => {
    let calls = 0;
    const r = await (service() as never as { timed: (...a: unknown[]) => Promise<{ status: string; detail: string }> }).timed('k', 'L', 'p', async () => {
      calls++;
      if (calls === 1) throw new Error('Timed out fetching a new connection from the connection pool');
      return { status: 'pass', detail: 'ok' };
    });
    expect(calls).toBe(2);
    expect(r.status).toBe('pass');
  });

  it('reports a check that fails both times', async () => {
    let calls = 0;
    const r = await (service() as never as { timed: (...a: unknown[]) => Promise<{ status: string; detail: string }> }).timed('k', 'L', 'p', async () => {
      calls++;
      throw new Error('still down');
    });
    expect(calls).toBe(2);
    expect(r).toMatchObject({ status: 'fail', detail: 'still down' });
  });

  it('runs straight away after an update, then only when 15 minutes have passed', async () => {
    const s = service();
    const triggers: string[] = [];
    jest.spyOn(s, 'run').mockImplementation(async (t) => { triggers.push(t ?? 'manual'); return { ok: true, trigger: t } as never; });
    const latest = jest.spyOn(s, 'latest');
    latest.mockResolvedValueOnce({ release: 'an-older-version', started_at: new Date() } as never);
    await s.runDue();
    latest.mockResolvedValueOnce({ release: currentRelease(), started_at: new Date() } as never);
    expect(await s.runDue()).toBeNull();
    latest.mockResolvedValueOnce({ release: currentRelease(), started_at: new Date(Date.now() - 20 * 60_000) } as never);
    await s.runDue();
    expect(triggers).toEqual(['startup', 'schedule']);
  });
});
