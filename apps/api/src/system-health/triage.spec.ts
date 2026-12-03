import { parseAnalysis, sourcePath } from './triage.service';

const GOOD = {
  summary: 'The task list fails to load for some people.',
  likely_cause: 'TasksService.list reads a field of an undefined assignee.',
  suggested_fix: 'Guard against tasks with no assignee before reading the name.',
  user_impact: 'People with unassigned tasks cannot open All Tasks.',
  severity: 'high',
  confidence: 'medium',
  files: ['dist/src/tasks/tasks.service.js'],
};

describe('the analysis the model returns is validated before it is kept', () => {
  it('accepts a complete answer, also inside a code fence', () => {
    expect(parseAnalysis(JSON.stringify(GOOD))?.severity).toBe('high');
    expect(parseAnalysis('```json\n' + JSON.stringify(GOOD) + '\n```')?.confidence).toBe('medium');
    expect(parseAnalysis('Here you go: ' + JSON.stringify(GOOD) + ' Hope it helps')?.files).toHaveLength(1);
  });
  it('rejects anything incomplete or off-format', () => {
    expect(parseAnalysis('no json here')).toBeNull();
    expect(parseAnalysis('{"summary":"x"}')).toBeNull();
    expect(parseAnalysis(JSON.stringify({ ...GOOD, severity: 'catastrophic' }))).toBeNull();
    expect(parseAnalysis('{not json}')).toBeNull();
  });
  it('points compiled paths back at the source files', () => {
    expect(sourcePath('/app/dist/src/tasks/tasks.service.js')).toBe('src/tasks/tasks.service.ts');
    expect(sourcePath('apps/api/src/auth/auth.service.ts')).toBe('src/auth/auth.service.ts');
  });
});
