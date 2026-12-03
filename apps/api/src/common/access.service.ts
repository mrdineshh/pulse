import { BadRequestException, Injectable } from '@nestjs/common';
import { ORG_WIDE_ROLE_NAMES } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';

const isOrgWideName = (name: string) => (ORG_WIDE_ROLE_NAMES as readonly string[]).includes(name);

/**
 * Everything about *who belongs where and with which role*: department memberships, roles held per
 * department, who heads which department, and access suspension. One place so the Users page, the
 * Roles page and the Departments page can never disagree.
 *
 * Model: a person has a primary department plus any number of extra memberships. Roles are held per
 * department (Manager in Development, Employee in Sales); Admin and Management are organisation-wide.
 * Everyone is at least an Employee in each department they belong to.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  // ── suspension ───────────────────────────────────────────────────────────
  private suspended = { ids: new Set<string>(), at: 0 };
  private revoked = { after: new Map<string, number>(), at: 0 };

  static isSuspended(u: { accessSuspendedAt: Date | null; accessSuspendedUntil: Date | null }, now = new Date()): boolean {
    return !!u.accessSuspendedAt && (!u.accessSuspendedUntil || u.accessSuspendedUntil > now);
  }

  /** Cheap per-request check (cached for a few seconds) so a suspension bites almost immediately. */
  async isSuspendedNow(userId: string): Promise<boolean> {
    const now = Date.now();
    if (now - this.suspended.at > 10_000) {
      const rows = await this.prisma.user.findMany({
        where: { accessSuspendedAt: { not: null } },
        select: { id: true, accessSuspendedAt: true, accessSuspendedUntil: true },
      });
      this.suspended = { ids: new Set(rows.filter((r) => AccessService.isSuspended(r)).map((r) => r.id)), at: now };
    }
    return this.suspended.ids.has(userId);
  }

  /** True when this token was issued before the person was signed out everywhere. */
  async isSessionRevoked(userId: string, issuedAtSeconds: number | undefined): Promise<boolean> {
    const now = Date.now();
    if (now - this.revoked.at > 10_000) {
      const rows = await this.prisma.user.findMany({ where: { sessionsValidAfter: { not: null } }, select: { id: true, sessionsValidAfter: true } });
      this.revoked = { after: new Map(rows.map((r) => [r.id, r.sessionsValidAfter!.getTime()])), at: now };
    }
    const stored = this.revoked.after.get(userId);
    if (stored === undefined) return false;
    // A sign-out time in the future (a clock or time-zone slip when it was written) must never lock people out for
    // hours: it can only mean "signed out up to now".
    const after = Math.min(stored, now);
    // A token without an issue time cannot be proven newer, so it is refused too.
    return issuedAtSeconds === undefined || issuedAtSeconds * 1000 < after;
  }

  invalidateSuspensionCache() {
    this.suspended.at = 0;
  }

  // ── lookups ──────────────────────────────────────────────────────────────
  async roleByName(name: string) {
    return this.prisma.role.findFirst({ where: { name, departmentId: null } });
  }

  /** Roles an admin may hand out per department; Admin/Management stay organisation-wide. */
  async resolveRole(roleId: string) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new BadRequestException('Role not found');
    return { role, orgWide: role.departmentId === null && isOrgWideName(role.name) };
  }

  private async assertDepartment(departmentId: string) {
    const d = await this.prisma.department.findUnique({ where: { id: departmentId } });
    if (!d || !d.isActive) throw new BadRequestException('Choose an active department.');
    return d;
  }

  /** Prisma filter for "belongs to this department": primary department or an extra membership. */
  static memberOf(departmentId: string) {
    return { OR: [{ primaryDepartmentId: departmentId }, { departments: { some: { departmentId } } }] };
  }

  // ── roles ────────────────────────────────────────────────────────────────
  async addRole(userId: string, roleId: string, departmentId: string | null) {
    const { role, orgWide } = await this.resolveRole(roleId);
    const scope = orgWide ? null : departmentId;
    if (!orgWide && !scope) throw new BadRequestException('Pick the department this role applies to.');

    // The ladder: Employee < Manager < Head of Department < Management < Admin. Viewer stands outside it, on its own.
    const held = await this.prisma.userRole.findMany({ where: { userId }, include: { role: { select: { name: true } } } });
    const holds = (n: string) => held.some((h) => h.role.name === n);
    if (role.name === 'Viewer') return this.makeViewer(userId, roleId, held);
    if (holds('Viewer')) {
      if (role.name !== 'Admin') throw new BadRequestException('This person is a Viewer, who only looks. Remove Viewer first, then give this role.');
      await this.prisma.userRole.deleteMany({ where: { userId, role: { name: 'Viewer' } } });
    }
    // Someone may be a manager in one department and an employee in another, but never both in the same department. Management covers every department.
    if (role.name === 'Employee' && (holds('Management') || (await this.isLeader(userId, scope)))) {
      throw new BadRequestException('A manager or head of a department is not also an Employee in that same department. They can be an Employee in a different department.');
    }
    if (role.name === 'Management') {
      if (holds('Admin')) throw new BadRequestException('Admin already includes everything Management can do — remove Admin first if you want read-only access.');
      // Management is read-only and organisation-wide, so it replaces any department Manager/Head roles.
      await this.prisma.userRole.deleteMany({ where: { userId, role: { name: { in: ['Manager', 'Head'] } } } });
      await this.prisma.department.updateMany({ where: { headUserId: userId }, data: { headUserId: null } });
    }
    if (role.name === 'Admin') {
      await this.prisma.userRole.deleteMany({ where: { userId, role: { name: 'Management' } } });
    }
    if ((role.name === 'Manager' || role.name === 'Head') && holds('Management')) {
      throw new BadRequestException('Management is a read-only, organisation-wide role and cannot also manage a department. Remove Management first.');
    }
    if (role.name === 'Manager' && scope && held.some((h) => h.role.name === 'Head' && h.departmentOverride === scope)) {
      // Head of Department already includes everything a Manager can do there.
      return held.find((h) => h.role.name === 'Head' && h.departmentOverride === scope)!;
    }
    if (scope) {
      await this.assertDepartment(scope);
      await this.addMembership(userId, scope, { skipEmployee: role.name === 'Employee' });
    }
    const existing = await this.prisma.userRole.findFirst({ where: { userId, roleId, departmentOverride: scope } });
    if (existing) return existing;
    const created = await this.prisma.userRole.create({ data: { userId, roleId, departmentOverride: scope } });
    if (role.name === 'Management') await this.dropEmployeeRole(userId);
    else if (role.name === 'Manager' || role.name === 'Head') await this.dropEmployeeRole(userId, scope);
    if (role.name === 'Head' && scope) {
      await this.prisma.userRole.deleteMany({ where: { userId, departmentOverride: scope, role: { name: 'Manager' } } });
      await this.setHead(scope, userId, { skipRole: true });
    }
    return created;
  }

  /**
   * Makes someone a Viewer: every other role goes, they head no department, report to nobody and nobody reports to them. Someone who still
   * has open work is refused, so no task is left with a person who cannot touch it.
   */
  private async makeViewer(userId: string, roleId: string, held: { id: string; roleId: string; role: { name: string } }[]) {
    if (held.some((h) => h.role.name === 'Admin')) throw new BadRequestException('Admin can already do everything. Remove Admin first if this person should only look.');
    const already = await this.prisma.userRole.findFirst({ where: { userId, roleId, departmentOverride: null } });
    if (already) return already;
    const open = await this.prisma.task.count({
      where: { deletedAt: null, isGroup: false, status: { category: { in: ['todo', 'in_progress'] } }, OR: [{ assigneeId: userId }, { collaborators: { some: { userId, status: 'accepted', part: { not: 'done' } } } }] },
    });
    if (open > 0) throw new BadRequestException(`This person still has ${open} open task${open === 1 ? '' : 's'}. Give ${open === 1 ? 'it' : 'them'} to somebody else first, then make them a Viewer.`);
    await this.prisma.userRole.deleteMany({ where: { userId } });
    await this.prisma.department.updateMany({ where: { headUserId: userId }, data: { headUserId: null } });
    await this.prisma.user.update({ where: { id: userId }, data: { managerId: null, managerIsAuto: false, activeRoleId: null } });
    await this.prisma.user.updateMany({ where: { managerId: userId }, data: { managerId: null, managerIsAuto: false } });
    return this.prisma.userRole.create({ data: { userId, roleId, departmentOverride: null } });
  }

  async isViewer(userId: string): Promise<boolean> {
    return (await this.prisma.userRole.count({ where: { userId, role: { name: 'Viewer' } } })) > 0;
  }

  async removeRole(userId: string, roleId: string, departmentId: string | null | undefined) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId }, select: { name: true } });
    if (role?.name === 'Employee') {
      throw new BadRequestException('Everyone stays an Employee in their departments — remove the department membership instead.');
    }
    const where = departmentId === undefined ? { userId, roleId } : { userId, roleId, departmentOverride: departmentId };
    await this.prisma.userRole.deleteMany({ where });
    if (role?.name === 'Manager' || role?.name === 'Head' || role?.name === 'Management' || role?.name === 'Viewer') await this.restoreEmployeeRoles(userId);
    if (role?.name === 'Head') {
      const q = departmentId ? { id: departmentId, headUserId: userId } : { headUserId: userId };
      await this.prisma.department.updateMany({ where: q, data: { headUserId: null } });
    }
  }

  // ── departments ──────────────────────────────────────────────────────────
  /** Adds a department to someone's teams (and makes them an Employee there). */
  async addMembership(userId: string, departmentId: string, opts: { skipEmployee?: boolean } = {}) {
    await this.assertDepartment(departmentId);
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { primaryDepartmentId: true } });
    if (!user) throw new BadRequestException('User not found');
    if (user.primaryDepartmentId !== departmentId) {
      await this.prisma.userDepartment.upsert({
        where: { userId_departmentId: { userId, departmentId } },
        update: {},
        create: { userId, departmentId },
      });
    }
    if (!opts.skipEmployee && !(await this.isViewer(userId)) && !(await this.isLeader(userId, departmentId))) {
      const employee = await this.roleByName('Employee');
      if (employee) {
        const has = await this.prisma.userRole.findFirst({ where: { userId, roleId: employee.id, departmentOverride: departmentId } });
        if (!has) await this.prisma.userRole.create({ data: { userId, roleId: employee.id, departmentOverride: departmentId } });
      }
    }
  }

  async removeMembership(userId: string, departmentId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { primaryDepartmentId: true } });
    if (!user) throw new BadRequestException('User not found');
    if (user.primaryDepartmentId === departmentId) {
      throw new BadRequestException('That is their primary department — make another department primary first.');
    }
    await this.prisma.userRole.deleteMany({ where: { userId, departmentOverride: departmentId } });
    await this.prisma.userDepartment.deleteMany({ where: { userId, departmentId } });
    await this.prisma.department.updateMany({ where: { id: departmentId, headUserId: userId }, data: { headUserId: null } });
  }

  /**
   * Moves someone's primary department: they become an Employee (and keep any roles) in the new one and
   * leave the old one — unless `keepOld` is set. Admin/Management access is organisation-wide and unaffected.
   */
  async setPrimaryDepartment(userId: string, departmentId: string, opts: { keepOld?: boolean } = {}) {
    await this.assertDepartment(departmentId);
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { primaryDepartmentId: true } });
    if (!user) throw new BadRequestException('User not found');
    if (user.primaryDepartmentId === departmentId) return;
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { primaryDepartmentId: departmentId } }),
      this.prisma.userDepartment.deleteMany({ where: { userId, departmentId } }),
      this.prisma.userDepartment.upsert({
        where: { userId_departmentId: { userId, departmentId: user.primaryDepartmentId } },
        update: {},
        create: { userId, departmentId: user.primaryDepartmentId },
      }),
    ]);
    await this.addMembership(userId, departmentId);
    if (!opts.keepOld) await this.removeMembership(userId, user.primaryDepartmentId);
  }

  // ── heads ────────────────────────────────────────────────────────────────
  /** One Head per department, but one person can head several. Keeps the Head role in step. */
  async setHead(departmentId: string, userId: string | null, opts: { skipRole?: boolean } = {}) {
    const dept = await this.assertDepartment(departmentId);
    const previous = dept.headUserId;
    const headRole = await this.roleByName('Head');

    if (previous && previous !== userId && headRole) {
      await this.prisma.userRole.deleteMany({ where: { userId: previous, roleId: headRole.id, departmentOverride: departmentId } });
    }
    await this.prisma.department.update({ where: { id: departmentId }, data: { headUserId: userId } });

    if (userId) {
      const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { isActive: true, roles: { select: { role: { select: { name: true } } } } } });
      if (!user?.isActive) throw new BadRequestException('Choose an active user as Head.');
      if (user.roles.some((r) => r.role.name === 'Viewer')) throw new BadRequestException('A Viewer only looks, so cannot head a department. Remove Viewer first.');
      if (user.roles.some((r) => r.role.name === 'Management')) {
        throw new BadRequestException('Management is read-only and organisation-wide, so it cannot head a department. Remove Management first.');
      }
      await this.addMembership(userId, departmentId);
      if (headRole && !opts.skipRole) {
        const has = await this.prisma.userRole.findFirst({ where: { userId, roleId: headRole.id, departmentOverride: departmentId } });
        if (!has) await this.prisma.userRole.create({ data: { userId, roleId: headRole.id, departmentOverride: departmentId } });
        await this.dropEmployeeRole(userId, departmentId);
        // Head of Department supersedes Manager in the same department
        await this.prisma.userRole.deleteMany({ where: { userId, departmentOverride: departmentId, role: { name: 'Manager' } } });
      }
    }
  }

  /**
   * A manager or head of the given department (or of any department when none is given), or Management (who covers every department).
   * They do not also hold Employee in that department and are not scored as an employee there. Admin alone is not a leadership role.
   */
  async isLeader(userId: string, departmentId?: string | null): Promise<boolean> {
    const n = await this.prisma.userRole.count({
      where: {
        userId,
        OR: [
          { role: { name: 'Management' } },
          { role: { name: { in: ['Manager', 'Head'] } }, ...(departmentId ? { departmentOverride: departmentId } : {}) },
        ],
      },
    });
    return n > 0;
  }

  /** Takes the Employee role away in one department (or in all of them) from someone who now leads there. Memberships stay. */
  async dropEmployeeRole(userId: string, departmentId?: string | null) {
    const employee = await this.roleByName('Employee');
    if (employee) await this.prisma.userRole.deleteMany({ where: { userId, roleId: employee.id, ...(departmentId ? { departmentOverride: departmentId } : {}) } });
  }

  /** When a leadership role goes, the person is an Employee again in each department they belong to and no longer lead. */
  async restoreEmployeeRoles(userId: string) {
    const employee = await this.roleByName('Employee');
    if (!employee || (await this.isViewer(userId))) return;
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { primaryDepartmentId: true, departments: { select: { departmentId: true } } } });
    if (!u) return;
    for (const deptId of new Set([u.primaryDepartmentId, ...u.departments.map((d) => d.departmentId)])) {
      if (await this.isLeader(userId, deptId)) continue;
      const has = await this.prisma.userRole.findFirst({ where: { userId, roleId: employee.id, departmentOverride: deptId } });
      if (!has) await this.prisma.userRole.create({ data: { userId, roleId: employee.id, departmentOverride: deptId } });
    }
  }

  /** Safety net run by the scheduler: every membership has its Employee role and every Head holds the Head role. */
  async reconcile(): Promise<number> {
    let fixed = 0;
    const employee = await this.roleByName('Employee');
    const headRole = await this.roleByName('Head');
    const users = await this.prisma.user.findMany({
      where: { isActive: true },
      select: { id: true, primaryDepartmentId: true, departments: { select: { departmentId: true } }, roles: { select: { roleId: true, departmentOverride: true } } },
    });
    if (employee) {
      const leaderRows = await this.prisma.userRole.findMany({ where: { role: { name: { in: ['Manager', 'Head', 'Management', 'Viewer'] } } }, select: { userId: true, departmentOverride: true, role: { select: { name: true } } } });
      // (Management and Viewers are never Employees anywhere)
      const leadsAll = new Set(leaderRows.filter((x) => x.role.name === 'Management' || x.role.name === 'Viewer').map((x) => x.userId));
      const leadsIn = new Map<string, Set<string>>();
      for (const x of leaderRows) if (x.departmentOverride) leadsIn.set(x.userId, (leadsIn.get(x.userId) ?? new Set()).add(x.departmentOverride));
      for (const u of users) {
        // an Employee role in a department the person leads (or anywhere, for Management) is taken away
        for (const r of u.roles) {
          if (r.roleId === employee.id && (leadsAll.has(u.id) || (r.departmentOverride && leadsIn.get(u.id)?.has(r.departmentOverride)))) {
            await this.prisma.userRole.deleteMany({ where: { userId: u.id, roleId: employee.id, departmentOverride: r.departmentOverride } });
            fixed++;
          }
        }
        if (leadsAll.has(u.id)) continue;
        for (const deptId of new Set([u.primaryDepartmentId, ...u.departments.map((d) => d.departmentId)])) {
          if (leadsIn.get(u.id)?.has(deptId)) continue;
          if (!u.roles.some((r) => r.roleId === employee.id && r.departmentOverride === deptId)) {
            await this.prisma.userRole.create({ data: { userId: u.id, roleId: employee.id, departmentOverride: deptId } });
            fixed++;
          }
        }
      }
    }
    // Every person belongs to a department: an Employee role that is tied to no department (so it would read as organisation-wide) is removed once the
    // department rows above exist. Employee is never an organisation-wide role.
    if (employee) {
      const orphan = await this.prisma.userRole.deleteMany({ where: { roleId: employee.id, departmentOverride: null } });
      fixed += orphan.count;
    }
    // Head supersedes Manager in the same department; deactivated people do not keep a head position.
    if (headRole) {
      const heads = await this.prisma.userRole.findMany({ where: { roleId: headRole.id, departmentOverride: { not: null } } });
      for (const h of heads) {
        const r = await this.prisma.userRole.deleteMany({ where: { userId: h.userId, departmentOverride: h.departmentOverride, role: { name: 'Manager' } } });
        fixed += r.count;
      }
    }
    const gone = await this.prisma.department.updateMany({ where: { head: { isActive: false } }, data: { headUserId: null } });
    fixed += gone.count;
    if (headRole) {
      const depts = await this.prisma.department.findMany({ where: { headUserId: { not: null } }, select: { id: true, headUserId: true } });
      for (const d of depts) {
        const has = await this.prisma.userRole.findFirst({ where: { userId: d.headUserId!, roleId: headRole.id, departmentOverride: d.id } });
        if (!has) {
          await this.prisma.userRole.create({ data: { userId: d.headUserId!, roleId: headRole.id, departmentOverride: d.id } });
          fixed++;
        }
      }
    }
    return fixed;
  }
}
