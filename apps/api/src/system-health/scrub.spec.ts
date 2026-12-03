import { baseSeverity, escalate, fingerprintOf, normaliseMessage, normaliseRoute, scrub, titleOf, topFrame } from './scrub';

describe('scrub keeps secrets out of stored errors', () => {
  it('hides tokens, passwords, emails and long numbers', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijkl';
    expect(scrub(`failed with ${jwt}`)).not.toContain('eyJ');
    expect(scrub('Authorization: Bearer abcdefghijklmnop12345')).toContain('[token]');
    expect(scrub('password=hunter2 and more')).toContain('[hidden]');
    expect(scrub('password=hunter2 and more')).not.toContain('hunter2');
    expect(scrub('mail pardhesh@demo.econz.net now')).toBe('mail [email] now');
    expect(scrub('call 9876543210 please')).toBe('call [number] please');
  });
  it('shortens very long text', () => {
    expect(scrub('x'.repeat(5000), 100).length).toBe(103);
  });
});

describe('grouping', () => {
  it('turns ids and numbers in a route into :id', () => {
    expect(normaliseRoute('/api/v1/tasks/3f2b8f0e-1111-4222-8333-444455556666/subtasks?x=1')).toBe('/api/v1/tasks/:id/subtasks');
    expect(normaliseRoute('/api/v1/users/12345')).toBe('/api/v1/users/:id');
  });
  it('reads two hits of one error as the same message', () => {
    expect(normaliseMessage('Task "Weekly report 5" not found (id 3f2b8f0e-1111-4222-8333-444455556666) after 3 tries')).toBe(
      normaliseMessage('Task "Invoice 9" not found (id aaaaaaaa-1111-4222-8333-444455556666) after 7 tries'),
    );
  });
  it('uses the file and function of the top frame, not the line number', () => {
    const a = 'Error: x\n    at TasksService.list (/app/dist/src/tasks/tasks.service.js:120:15)\n    at node:internal/process';
    const b = 'Error: x\n    at TasksService.list (/app/dist/src/tasks/tasks.service.js:333:9)\n    at node:internal/process';
    expect(topFrame(a)).toBe('TasksService.list@tasks.service.js');
    expect(fingerprintOf({ source: 'server', message: 'Boom 1', route: 'GET /tasks', stack: a })).toBe(fingerprintOf({ source: 'server', message: 'Boom 2', route: 'GET /tasks', stack: b }));
  });
  it('keeps different errors apart', () => {
    expect(fingerprintOf({ source: 'server', message: 'Boom', route: 'GET /a' })).not.toBe(fingerprintOf({ source: 'server', message: 'Boom', route: 'GET /b' }));
    expect(fingerprintOf({ source: 'server', message: 'Boom', route: 'GET /a' })).not.toBe(fingerprintOf({ source: 'browser', message: 'Boom', route: 'GET /a' }));
  });
  it('writes a readable title', () => {
    expect(titleOf('server', 'Cannot read properties of undefined', 'GET /api/v1/tasks')).toBe('Cannot read properties of undefined (GET /api/v1/tasks)');
  });
});

describe('severity', () => {
  it('starts by source and rises with the people affected', () => {
    expect(baseSeverity('server', 500)).toBe('high');
    expect(baseSeverity('request', 0)).toBe('low');
    expect(baseSeverity('server', 503, 'Pulse is reconnecting to its database')).toBe('critical');
    expect(baseSeverity('check')).toBe('critical');
    expect(escalate('low', 3, 1)).toBe('medium');
    expect(escalate('medium', 5, 60)).toBe('critical');
    expect(escalate('critical', 9, 99)).toBe('critical');
  });
});
