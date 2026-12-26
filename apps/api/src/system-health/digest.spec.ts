import { buildDigest, reportKeys, type DigestFacts } from './digest.service';
import { IssuesService } from './issues.service';

const check = (label: string, status: 'pass' | 'warn' | 'fail') => ({ key: label, label, proves: '', status, ms: 1, detail: `${label} detail` });
const issue = (title: string, severity = 'medium') => ({ title, severity, occurrences: 2, usersAffected: 2, lastSeenAt: new Date('2026-12-02T05:57:00Z') });
const base = (over: Partial<DigestFacts> = {}): DigestFacts => ({
  newIssues: [], back: [], serious: [], checks: [check('Database', 'pass'), check('Jobs', 'pass')], misses: 0, calls: 71521, errors: 0, errorRatePct: 0,
  when: () => '2 Dec 11:27', ...over,
});

describe('the daily System health mail', () => {
  it('says all clear only when there is nothing to report, and is then not sent', () => {
    const d = buildDigest(base());
    expect(d.quiet).toBe(true);
    expect(d.headline).toBe('all clear');
    expect(d.tone).toBe('green');
    expect(d.sections).toHaveLength(0);
  });

  it('never says all clear when a fixed problem came back (the mail that said "all quiet" above "1 fixed problem has come back")', () => {
    const d = buildDigest(base({ back: [issue('Slow response: GET /api/v1/notifications took more than 3 seconds')] }));
    expect(d.quiet).toBe(false);
    expect(d.headline).toBe('1 problem came back');
    expect(d.tone).toBe('amber');
    expect(d.sections[0].heading).toBe('Came back');
    expect(d.sections[0].lines[0]).toBe('• Slow response · GET /api/v1/notifications took more than 3 seconds: last seen 2 Dec 11:27 · 2 times · 2 people');
    expect(d.next).toMatch(/Fixed or Ignored/);
  });

  it('gives the headline to the most serious thing and colours the mail red for it', () => {
    const d = buildDigest(base({ checks: [check('Database', 'fail'), check('Jobs', 'warn')], back: [issue('x')] }));
    expect(d.headline).toBe('1 check failing');
    expect(d.tone).toBe('red');
    expect(d.sections.map((s) => s.heading)).toEqual(['Checks failing', 'Came back', 'Checks with a warning']);
  });

  it('counts warnings and a high error rate, which the old headline left out', () => {
    expect(buildDigest(base({ checks: [check('Mail', 'warn')] })).headline).toBe('1 check with a warning');
    expect(buildDigest(base({ errors: 900, errorRatePct: 1.3 })).headline).toBe('1.3% of calls failed');
  });

  it('shows four number tiles', () => {
    const d = buildDigest(base({ back: [issue('x')] }));
    expect(d.stats.map((s) => [s.label, s.value])).toEqual([['Checks', '2/2'], ['Problems', '1'], ['Server calls', '72k'], ['Failed calls', '0']]);
  });

  it('a serious problem first seen today makes the mail red and is counted once', () => {
    const critical = issue('Database refused connections', 'critical');
    const d = buildDigest(base({ serious: [critical] }));
    expect(d.tone).toBe('red');
    expect(d.headline).toBe('1 serious problem open');
    expect(d.sections.map((s) => s.heading)).toEqual(['Serious and still open']);
    expect(d.stats[1].value).toBe('1');
  });
});

describe('the same problem is mailed once', () => {
  const open = { ...issue('Database refused connections', 'critical'), id: 'a1' };
  const facts = (over: Partial<DigestFacts> = {}) => base({ serious: [open], checks: [check('Database', 'pass'), check('Jobs', 'fail')], ...over });

  it('says nothing about a problem or failing check an earlier mail already reported', () => {
    const known = new Set(reportKeys(facts()));
    const d = buildDigest(facts({ known }));
    expect(d.quiet).toBe(true);
    expect(d.sections).toHaveLength(0);
  });

  it('a new problem brings a mail that lists only the new one', () => {
    const known = new Set(reportKeys(facts()));
    const fresh = { ...issue('Another failure', 'critical'), id: 'b2' };
    const d = buildDigest(facts({ serious: [open, fresh], known }));
    expect(d.quiet).toBe(false);
    expect(d.sections.map((s) => s.lines.length)).toEqual([1]);
    expect(d.sections[0].lines[0]).toMatch(/Another failure/);
  });

  it('a problem that went away and came back is news again', () => {
    const gone = new Set(reportKeys(facts({ serious: [], checks: [check('Jobs', 'pass')] })));
    expect(buildDigest(facts({ known: gone })).quiet).toBe(false);
  });
});

describe('housekeeping closes a "came back" slow report that stayed quiet', () => {
  it('only touches medium-or-lower slow or connection reports that came back and were not seen for two days', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma: any = {
      systemIssue: { updateMany, deleteMany },
      systemIssueEvent: { deleteMany },
      systemRouteStat: { deleteMany },
      systemCheckRun: { deleteMany },
      assistantInteraction: { deleteMany },
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    const svc = new IssuesService(prisma, {} as any);
    const before = Date.now();
    const out = await svc.housekeeping();
    const settle = updateMany.mock.calls.map((c) => c[0]).find((a) => a.where.regressed === true);
    expect(settle.where).toMatchObject({ status: 'new', regressed: true, severity: { in: ['low', 'medium'] }, source: { in: ['slow', 'request'] } });
    expect(before - settle.where.lastSeenAt.lt.getTime()).toBeGreaterThanOrEqual(2 * 86_400_000 - 1000);
    expect(settle.data).toMatchObject({ status: 'fixed', regressed: false });
    expect(out.one_off_closed).toBe(2);
    // a few slow answers that stayed quiet for five days close whatever weight they were given
    const quiet = updateMany.mock.calls.map((c) => c[0]).find((a) => a.where.source === 'slow');
    expect(quiet.where).toMatchObject({ status: 'new', occurrences: { lte: 5 } });
    expect(before - quiet.where.lastSeenAt.lt.getTime()).toBeGreaterThanOrEqual(5 * 86_400_000 - 1000);
    // a short burst of 'too many database connections' errors that stayed quiet for a day closes too
    const burst = updateMany.mock.calls.map((c) => c[0]).find((a) => a.where.sampleStack);
    expect(burst.where).toMatchObject({ status: 'new', source: 'server' });
  });
});
