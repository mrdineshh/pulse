import { matchDepartment } from './fuzzy';

const DEPTS = ['Customer Support', 'Field Sales Representatives', 'Finance & Revenue', 'GCP-Pre-sales', 'GCP-Tech', 'HR & Admin', 'Inside Sales Representatives', 'Management', 'Marketing', 'Sales'].map((name, i) => ({ id: `id${i}`, name }));
const find = (q: string) => matchDepartment(q, DEPTS)?.name ?? null;

describe('a department is found however it is typed', () => {
  it.each([
    ['preslaes team', 'GCP-Pre-sales'],
    ['gcp presales', 'GCP-Pre-sales'],
    ['GCP-Presales', 'GCP-Pre-sales'],
    ['pre sales', 'GCP-Pre-sales'],
    ['presales', 'GCP-Pre-sales'],
    ['the presales department', 'GCP-Pre-sales'],
    ['pre-sales team', 'GCP-Pre-sales'],
    ['gcp pre sales', 'GCP-Pre-sales'],
    ['GCP-Pre-sales', 'GCP-Pre-sales'],
    ['tech', 'GCP-Tech'],
    ['gcp tech team', 'GCP-Tech'],
    ['gcptech', 'GCP-Tech'],
    ['tehc team', 'GCP-Tech'],
    ['support', 'Customer Support'],
    ['custmer suport', 'Customer Support'],
    ['finance', 'Finance & Revenue'],
    ['finance and revenue', 'Finance & Revenue'],
    ['hr', 'HR & Admin'],
    ['hr admin', 'HR & Admin'],
    ['markting', 'Marketing'],
    ['management team', 'Management'],
    ['sales', 'Sales'],
    ['sales team', 'Sales'],
    ['inside sales', 'Inside Sales Representatives'],
    ['field sales', 'Field Sales Representatives'],
    ['feild sales reps', 'Field Sales Representatives'],
  ])('%s finds %s', (typed, name) => expect(find(typed)).toBe(name));

  it('finds nothing for a name that is not a department', () => {
    expect(find('zzzz')).toBeNull();
    expect(find('quantum plumbing')).toBeNull();
    expect(find('')).toBeNull();
    expect(find('team')).toBeNull();
  });
});
