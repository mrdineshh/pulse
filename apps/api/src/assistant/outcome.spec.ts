import { classify, stepStatus, type TraceStep } from './outcome';

const ok = (name: string): TraceStep => ({ name, ok: true });
const base = { durationMs: 5000 };

describe('every answer is classified, and every "no" gets a reason', () => {
  it('a normal answer is just answered', () => {
    const r = classify({ ...base, question: 'what tasks are pending', answer: 'You have 3 pending tasks: A, B and C.', trace: [ok('list_tasks')] });
    expect(r).toEqual({ outcome: 'answered', reason: null, flagged: false });
  });

  it('a refusal the app made (no access) is right and is not flagged', () => {
    const r = classify({ ...base, question: 'how is the tech team', answer: 'That department is outside your access. I can show you your own work.', trace: [{ name: 'team_overview', ok: false, status: 'denied', note: 'That department is not available to you.' }] });
    expect(r.outcome).toBe('declined_access');
    expect(r.flagged).toBe(false);
    expect(r.reason).toContain('not available to you');
  });

  it('an employee told they can only see their own work is an access decline, even with no lookup refusing', () => {
    const r = classify({ ...base, question: 'how is my team doing', answer: 'As an employee, you can only see your own work. Managers and heads can see team performance.', trace: [ok('answer_directly')] });
    expect(r.outcome).toBe('declined_access');
    expect(r.flagged).toBe(false);
  });

  it('declining to change data, with a guide, is by design', () => {
    const r = classify({ ...base, question: 'create a task for me', answer: 'I cannot create a task for you, but I can guide you. Click New Task.', trace: [ok('answer_directly')] });
    expect(r.outcome).toBe('declined_action');
    expect(r.flagged).toBe(false);
  });

  it('a question that is not about Pulse is declined on purpose', () => {
    const r = classify({ ...base, question: 'what is the weather', answer: 'I can only help with questions about Pulse and your work.', trace: [ok('answer_directly')] });
    expect(r.outcome).toBe('off_topic');
    expect(r.flagged).toBe(false);
  });

  it('"could not find" after a lookup that matched nothing is flagged with the lookup in the reason', () => {
    const r = classify({ ...base, question: 'how is the launchpad team', answer: 'I could not find a department called launchpad.', trace: [{ name: 'team_overview', ok: false, status: 'not_found', note: 'No department matches "launchpad".' }] });
    expect(r.outcome).toBe('not_found');
    expect(r.flagged).toBe(true);
    expect(r.reason).toContain('team overview');
    expect(r.reason).toContain('launchpad');
  });

  it('"could not find" without having looked anything up says so', () => {
    const r = classify({ ...base, question: 'who is x', answer: 'I cannot find that person.', trace: [] });
    expect(r.outcome).toBe('not_found');
    expect(r.reason).toContain('without looking it up');
  });

  it('a bare "I cannot" with no refusal behind it is a gap to look into', () => {
    const r = classify({ ...base, question: 'show the thing', answer: 'I cannot show that.', trace: [ok('list_tasks')] });
    expect(r.outcome).toBe('declined_gap');
    expect(r.flagged).toBe(true);
    expect(r.reason).toContain('list tasks');
  });

  it('asking the person to explain is flagged', () => {
    const r = classify({ ...base, question: 'performance', answer: 'Which department would you like me to check?', trace: [] });
    expect(r.outcome).toBe('clarify');
    expect(r.flagged).toBe(true);
  });

  it('a failure and running out of steps are errors, with what broke', () => {
    expect(classify({ ...base, question: 'q', answer: 'x', trace: [], failed: 'Vertex 503' })).toMatchObject({ outcome: 'error', flagged: true });
    const r = classify({ ...base, question: 'q', answer: 'That needed more looking up than I could do in one go.', trace: [{ name: 'get_task', ok: false, status: 'error', note: 'boom' }], outOfSteps: true });
    expect(r.outcome).toBe('error');
    expect(r.reason).toContain('get task');
  });

  it('a slow answer is flagged', () => {
    const r = classify({ question: 'q', answer: 'Here you go: all fine.', trace: [ok('team_overview'), ok('get_leaderboard')], durationMs: 41_000 });
    expect(r.outcome).toBe('slow');
    expect(r.reason).toContain('41 seconds');
  });

  it('a long answer that merely mentions access is not mistaken for a refusal', () => {
    const long = `Here is the overview. ${'The team finished many tasks this month. '.repeat(20)} Managers and heads can see more.`;
    expect(classify({ ...base, question: 'overview', answer: long, trace: [ok('team_overview')] }).outcome).toBe('answered');
  });
});

describe('what a lookup message means', () => {
  it.each([
    ['That department is not available to you.', 'denied'],
    ['The team view is for managers and heads.', 'denied'],
    ['No department matches "x". Pick the closest', 'not_found'],
    ['Person not found', 'not_found'],
    ['from must be a date', 'bad_request'],
    ['Cannot read properties of undefined', 'error'],
  ])('%s is %s', (message, status) => expect(stepStatus(message)).toBe(status));
});
