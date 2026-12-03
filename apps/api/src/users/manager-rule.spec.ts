import { BadRequestException } from '@nestjs/common';
import { UsersController } from './users.controller';

type User = { id: string; isActive: boolean; fullName: string; managerId: string | null; roles: { role: { name: string } }[] };
const people: Record<string, User> = {
  boss: { id: 'boss', isActive: true, fullName: 'Dinesh', managerId: null, roles: [{ role: { name: 'Head' } }, { role: { name: 'Employee' } }] },
  lead: { id: 'lead', isActive: true, fullName: 'Jinoy', managerId: 'boss', roles: [{ role: { name: 'Manager' } }, { role: { name: 'Employee' } }] },
  dev: { id: 'dev', isActive: true, fullName: 'Asha', managerId: 'lead', roles: [{ role: { name: 'Employee' } }] },
  gone: { id: 'gone', isActive: false, fullName: 'Old', managerId: null, roles: [{ role: { name: 'Manager' } }] },
};

function check(managerId: string | null, subject?: string) {
  const fake = { prisma: { user: { findUnique: async ({ where }: { where: { id: string } }) => people[where.id] ?? null } } };
  const run = (UsersController.prototype as unknown as { assertValidManager: (m: string | null, s?: string) => Promise<void> }).assertValidManager;
  return run.call(fake, managerId, subject);
}

describe('who can be a reporting manager', () => {
  it('accepts someone with the Manager or Head role', async () => {
    await expect(check('lead', 'dev')).resolves.toBeUndefined();
    await expect(check('boss', 'lead')).resolves.toBeUndefined();
  });

  it('refuses someone without the role, and says what to do', async () => {
    const err = await check('dev', 'lead').catch((e) => e as BadRequestException);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toContain('does not have the Manager or Head role');
  });

  it('keeps a manager that was already chosen even if they no longer hold the role', async () => {
    people.dev.managerId = 'lead';
    await expect(check('lead', 'dev')).resolves.toBeUndefined();
    const keepsOld: User = { ...people.lead, roles: [{ role: { name: 'Employee' } }] };
    people.lead = keepsOld;
    await expect(check('lead', 'dev')).resolves.toBeUndefined(); // dev already reports to lead
  });

  it('still refuses a deactivated manager, a circle and reporting to yourself', async () => {
    await expect(check('gone', 'dev')).rejects.toThrow('deactivated');
    await expect(check('dev', 'dev')).rejects.toThrow('themselves');
    people.boss.managerId = null;
    people.dev.roles = [{ role: { name: 'Manager' } }];
    people.dev.managerId = 'boss';
    await expect(check('dev', 'boss')).rejects.toThrow('circular');
  });

  it('lets a manager be cleared', async () => {
    await expect(check(null, 'dev')).resolves.toBeUndefined();
  });
});
