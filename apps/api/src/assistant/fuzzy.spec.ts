import { bestMatches, editDistance, matchScore, normalise } from './fuzzy';

const people = ['Sujeeth K', 'demo.emp1', 'Demo Employee Two', 'Demo Manager', 'Pardhesh Maddala', 'Sales Person One', 'Ananya Venkataraman'];
const top = (q: string, list = people) => bestMatches(q, list, (p) => p, { threshold: 0.6 })[0]?.item;

describe('assistant fuzzy matching', () => {
  it('cleans text', () => {
    expect(normalise('  Sujeeth.K  ')).toBe('sujeeth k');
    expect(normalise('Ánanya')).toBe('ananya');
  });

  it('counts a swapped pair of letters as one slip', () => {
    expect(editDistance('sujeeth', 'sujeeht')).toBe(1);
    expect(editDistance('kitten', 'sitting')).toBe(3);
  });

  it.each([
    ['sujeet', 'Sujeeth K'],
    ['sujith k', 'Sujeeth K'],
    ['SUJEETH', 'Sujeeth K'],
    ['k sujeeth', 'Sujeeth K'],
    ['sujeethk', 'Sujeeth K'],
    ['demo emp1', 'demo.emp1'],
    ['demoemp1', 'demo.emp1'],
    ['dmeo emp1', 'demo.emp1'],
    ['employe two', 'Demo Employee Two'],
    ['demo manger', 'Demo Manager'],
    ['pardesh', 'Pardhesh Maddala'],
    ['pardhesh madala', 'Pardhesh Maddala'],
    ['maddala', 'Pardhesh Maddala'],
    ['sales persn 1', 'Sales Person One'],
    ['ananya venkatraman', 'Ananya Venkataraman'],
    ['ananaya', 'Ananya Venkataraman'],
  ])('finds %s as %s', (typed, expected) => {
    expect(top(typed)).toBe(expected);
  });

  it('does not match unrelated words', () => {
    expect(top('weather')).toBeUndefined();
    expect(top('zzzz qqqq')).toBeUndefined();
    expect(matchScore('xavier', 'Sujeeth K')).toBeLessThan(0.6);
  });

  it('finds task titles and departments with slips', () => {
    const titles = ['Quarterly report', 'Vendor onboarding', 'Customer onboarding portal', 'Tight deadline job'];
    expect(top('quarterley reprot', titles)).toBe('Quarterly report');
    expect(top('vendr onbaording', titles)).toBe('Vendor onboarding');
    expect(top('custmer portal', titles)).toBe('Customer onboarding portal');
    const depts = ['GCP-Tech', 'Sales', 'Management', 'Customer Support', 'Finance & Revenue', 'HR & Admin'];
    expect(top('gcp tehc', depts)).toBe('GCP-Tech');
    expect(top('tech', depts)).toBe('GCP-Tech');
    expect(top('custumer suport', depts)).toBe('Customer Support');
    expect(top('finanse', depts)).toBe('Finance & Revenue');
    expect(top('hr', depts)).toBe('HR & Admin');
  });

  it('keeps the closest match first when two names are alike', () => {
    const list = ['Demo Employee One', 'Demo Employee Two'];
    expect(top('demo employee tow', list)).toBe('Demo Employee Two');
  });
});
