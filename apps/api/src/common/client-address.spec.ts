import { trustedClientAddress } from './client-address';

const run = (secret: string | undefined, headers: Record<string, string>) => {
  const req: any = { headers };
  trustedClientAddress(secret)(req, {} as any, () => undefined);
  return req.headers['x-forwarded-for'];
};

describe('trustedClientAddress', () => {
  it('keeps the first entry when the web server vouches with the secret', () => {
    expect(run('s3', { 'x-pulse-proxy': 's3', 'x-forwarded-for': '1.1.1.1, 9.9.9.9' })).toBe('1.1.1.1');
  });
  it('keeps only the last entry for a caller without the secret (fake first entries are dropped)', () => {
    expect(run('s3', { 'x-forwarded-for': '6.6.6.6, 2.2.2.2' })).toBe('2.2.2.2');
    expect(run('s3', { 'x-pulse-proxy': 'wrong!', 'x-forwarded-for': '6.6.6.6, 2.2.2.2' })).toBe('2.2.2.2');
  });
  it('changes nothing when no secret is set', () => {
    expect(run(undefined, { 'x-forwarded-for': '6.6.6.6, 2.2.2.2' })).toBe('6.6.6.6, 2.2.2.2');
  });
});
