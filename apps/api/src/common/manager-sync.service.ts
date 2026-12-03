import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const MANAGER_ROLES = new Set(['Manager', 'Head']);

/**
 * Keeps "reports to" filled in. Someone with no manager picked by an admin reports to the person
 * who looks after their department: its Head of Department, otherwise a Manager linked to it (as
 * primary department or an extra one). Those assignments are flagged `managerIsAuto` so they
 * follow role and department changes; a manager an admin chose explicitly is never touched.
 */
@Injectable()
export class ManagerSyncService {
  private readonly logger = new Logger(ManagerSyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  async sync(): Promise<number> {
    const [users, departments] = await Promise.all([
      this.prisma.user.findMany({
        where: { isActive: true },
        select: {
          id: true,
          fullName: true,
          managerId: true,
          managerIsAuto: true,
          primaryDepartmentId: true,
          departments: { select: { departmentId: true } },
          roles: { select: { departmentOverride: true, role: { select: { name: true, departmentId: true } } } },
        },
      }),
      this.prisma.department.findMany({ select: { id: true, headUserId: true } }),
    ]);

    const byId = new Map(users.map((u) => [u.id, u]));
    const headOf = new Map(departments.map((d) => [d.id, d.headUserId]));
    const roleNames = (u: (typeof users)[number]) => u.roles.map((r) => r.role.name);
    // who manages which department: holders of a Manager/Head role *in that department*
    const managesDept = (m: (typeof users)[number], deptId: string) =>
      m.roles.some((r) => MANAGER_ROLES.has(r.role.name) && (r.departmentOverride ?? r.role.departmentId) === deptId);
    const managers = users.filter((u) => roleNames(u).some((n) => MANAGER_ROLES.has(n)));

    const reportsTo = (start: string, target: string): boolean => {
      let cursor: string | null = start;
      for (let hops = 0; cursor && hops < 50; hops++) {
        if (cursor === target) return true;
        cursor = byId.get(cursor)?.managerId ?? null;
      }
      return false;
    };

    let changed = 0;
    for (const u of users) {
      // a manager an admin picked stays — unless that person has since been deactivated
      const explicit = u.managerId && !u.managerIsAuto && byId.has(u.managerId);
      if (explicit) continue;
      let wanted: string | null = null;

      // (a Viewer stands on their own and reports to nobody)
      if (!roleNames(u).includes('Viewer')) {
        const head = headOf.get(u.primaryDepartmentId);
        const headUser = head ? byId.get(head) : undefined;
        if (headUser && headUser.id !== u.id) {
          wanted = headUser.id;
        } else {
          const pick = managers
            .filter((m) => m.id !== u.id && managesDept(m, u.primaryDepartmentId))
            .sort((a, b) => a.fullName.localeCompare(b.fullName))[0];
          wanted = pick?.id ?? null;
        }
        // Never create a loop: the chosen manager must not already report (indirectly) to this person.
        if (wanted && reportsTo(wanted, u.id)) wanted = null;
      }

      if (wanted !== u.managerId) {
        await this.prisma.user.update({ where: { id: u.id }, data: { managerId: wanted, managerIsAuto: wanted !== null } });
        u.managerId = wanted;
        u.managerIsAuto = wanted !== null;
        changed++;
      } else if (wanted && !u.managerIsAuto) {
        await this.prisma.user.update({ where: { id: u.id }, data: { managerIsAuto: true } });
      }
    }
    if (changed) this.logger.log(`Reporting lines updated for ${changed} user(s)`);
    return changed;
  }
}
