import type { AccessTokenPayload } from '../auth/auth.service';
import { seesEveryone } from './permissions.util';

const person = (permissions: string[], hasOrgWideRole: boolean) => ({ sub: 'u', email: 'u@econz.net', permissions, departmentIds: [], hasOrgWideRole }) as AccessTokenPayload;

describe('Management sees everything and changes nothing', () => {
  it('lets an organisation-wide role with reports and no manager rights read everyone', () => {
    expect(seesEveryone(person(['task.view', 'report.view'], true))).toBe(true);
  });

  it('is not an employee, even one whose role is not tied to a department', () => {
    expect(seesEveryone(person(['task.view', 'task.edit'], true))).toBe(false);
  });

  it('is not a manager or head limited to their department', () => {
    expect(seesEveryone(person(['task.view', 'task.delete', 'report.view'], false))).toBe(false);
  });

  it('leaves an admin to the manager rights they already have', () => {
    expect(seesEveryone(person(['task.view', 'task.delete', 'report.view'], true))).toBe(false);
  });
});
