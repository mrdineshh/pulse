import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { parseGrantFeature, type AccessFeature, type GrantMap } from '@taskapp/shared-types';
import { ORG_WIDE_ROLE_NAMES, PERMISSION_INFO, SYSTEM_ROLE_NAMES, VIEWER_PERMISSIONS, VIEWER_ROLE, permissionKeys } from '@taskapp/shared-types';

/**
 * Priority order (highest first) for picking a default active role when the user hasn't
 * explicitly toggled one — highest-privilege held role
 * wins, so a brand-new multi-role user lands somewhere sensible rather than on whichever
 * role happened to be assigned first. SYSTEM_ROLE_NAMES is already declared in this order.
 */
const ROLE_PRIORITY: readonly string[] = SYSTEM_ROLE_NAMES;

const MANAGER_PERMISSIONS = [
  'task.create',
  'task.view',
  'task.edit',
  'task.delete',
  'task.assign',
  'task.comment',
  'task.moderate',
  'department.view',
  'user.view',
  'custom_field.view',
  'workflow.view',
  'priority.view',
  'sla.view',
  'report.view',
  'report.create',
  'report.export',
  'holiday_calendar.view',
  'on_hold_reason.view',
] as const;

const ROLE_PERMISSIONS: Record<string, readonly string[]> = {
  Admin: permissionKeys,
  Management: [
    'task.view',
    'department.view',
    'user.view',
    'custom_field.view',
    'workflow.view',
    'priority.view',
    'sla.view',
    'report.view',
    'report.create',
    'report.export',
    'holiday_calendar.view',
    'on_hold_reason.view',
  ],
  Viewer: VIEWER_PERMISSIONS,
  Head: MANAGER_PERMISSIONS,
  Manager: MANAGER_PERMISSIONS,
  Employee: [
    'task.create',
    'task.view',
    'task.edit',
    'task.assign',
    'task.comment',
    'department.view',
    'user.view',
    'custom_field.view',
    'workflow.view',
    'priority.view',
    'on_hold_reason.view',
    'holiday_calendar.view',
  ],
};

export interface EffectivePermissions {
  permissionKeys: string[];
  /** Departments this user's role grants are scoped to (empty when hasOrgWideRole is true). */
  departmentIds: string[];
  /**
   * True only when the user holds at least one grant that is genuinely unscoped: the Role
   * itself is org-wide (department_id IS NULL, e.g. Admin) AND that specific UserRole
   * assignment has no departmentOverride narrowing it. A generic, reusable role template
   * (e.g. the seeded "Employee" role, which also has department_id NULL so it can be
   * assigned across departments) is NOT org-wide by itself — per 02-DATA-MODEL.md §2.4,
   * UserRole.departmentOverride is exactly the mechanism that narrows that per assignment.
   * Getting this wrong silently bypasses department scoping for every non-admin user.
   */
  hasOrgWideRole: boolean;
  /** Permissions that hold in every department: org-wide roles plus per-user grants. */
  orgPermissionKeys: string[];
  /** Permissions earned through the roles held in each department. */
  departmentPermissions: Record<string, string[]>;
  /** Scoped access grants that have not ended: a feature for everyone, departments or people. */
  grants: GrantMap;
  /** A Viewer: sees everything outside the Admin console and may change nothing. */
  viewOnly?: boolean;
}

/**
 * Computes a user's effective permission set across all assigned roles
 * (docs/03-RBAC-AUTH.md §2.1, §2.4). Recomputed on login/token-refresh and
 * embedded in the JWT so guards don't hit the DB on every request.
 */
@Injectable()
export class RbacService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap() {
    try {
      // 1. Ensure all permission keys exist
      // (every permission keeps its plain-words description; a permission seen for the first time is remembered so it can be handed to its default roles)
      const createdKeys: string[] = [];
      for (const key of permissionKeys) {
        const info = PERMISSION_INFO[key];
        const existing = await this.prisma.permission.findUnique({ where: { key } });
        if (!existing) {
          await this.prisma.permission.create({ data: { key, description: info.description } });
          createdKeys.push(key);
        } else if (existing.description !== info.description) {
          await this.prisma.permission.update({ where: { key }, data: { description: info.description } });
        }
      }

      // 2. Initialize default system roles and permissions only if role does not yet exist
      for (const [name, keys] of Object.entries(ROLE_PERMISSIONS)) {
        const existingRole = await this.prisma.role.findFirst({ where: { name } });
        if (!existingRole) {
          const createdRole = await this.prisma.role.create({
            data: { name, isSystemRole: name === 'Admin' },
          });
          const perms = await this.prisma.permission.findMany({
            where: { key: { in: [...keys] } },
          });
          await this.prisma.rolePermission.createMany({
            data: perms.map((p) => ({ roleId: createdRole.id, permissionId: p.id })),
            skipDuplicates: true,
          });
        }
      }

      // 2b. A permission that is new to this database goes to the roles that should have it. After that an admin decides, so it is never re-granted.
      for (const key of createdKeys) {
        const perm = await this.prisma.permission.findUnique({ where: { key } });
        if (!perm) continue;
        for (const roleName of PERMISSION_INFO[key as keyof typeof PERMISSION_INFO]?.roles ?? []) {
          const role = await this.prisma.role.findFirst({ where: { name: roleName } });
          if (role) await this.prisma.rolePermission.createMany({ data: [{ roleId: role.id, permissionId: perm.id }], skipDuplicates: true });
        }
      }
      // The Viewer role is fixed: exactly its viewing permissions, whatever was stored.
      const viewerRole = await this.prisma.role.findFirst({ where: { name: VIEWER_ROLE } });
      if (viewerRole) {
        const wanted = await this.prisma.permission.findMany({ where: { key: { in: [...VIEWER_PERMISSIONS] } }, select: { id: true } });
        await this.prisma.rolePermission.deleteMany({ where: { roleId: viewerRole.id, permissionId: { notIn: wanted.map((p) => p.id) } } });
        await this.prisma.rolePermission.createMany({ data: wanted.map((p) => ({ roleId: viewerRole.id, permissionId: p.id })), skipDuplicates: true });
      }

      // The Admin role always holds every permission, so the organisation can never lock itself out.
      const adminRole = await this.prisma.role.findFirst({ where: { name: 'Admin' } });
      if (adminRole) {
        const all = await this.prisma.permission.findMany({ select: { id: true } });
        await this.prisma.rolePermission.createMany({ data: all.map((p) => ({ roleId: adminRole.id, permissionId: p.id })), skipDuplicates: true });
      }

      // 3. Ensure the configured bootstrap admin(s) hold the Admin role — guarantees the org can
      // never be locked out of its own admin console. (INITIAL_ADMIN_EMAILS, comma-separated.)
      const adminEmails = (this.config.get<string>('INITIAL_ADMIN_EMAILS') ?? 'sujeeth.k@econz.net')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
      for (const email of adminEmails) {
      const adminUser = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
      if (adminUser) {
        const adminRole = await this.prisma.role.findFirst({ where: { name: 'Admin' } });
        if (adminRole) {
          const hasAdmin = await this.prisma.userRole.findFirst({
            where: { userId: adminUser.id, roleId: adminRole.id },
          });
          if (!hasAdmin) {
            await this.prisma.userRole.create({
              data: { userId: adminUser.id, roleId: adminRole.id, departmentOverride: null },
            });
          }
        }
      }
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('RBAC bootstrap sync notice:', err);
    }
  }

  async getEffectivePermissions(userId: string, opts?: { onlyRoleName?: string }): Promise<EffectivePermissions> {
    const [allUserRoles, overrides, memberships, user, grantRows] = await Promise.all([
      this.prisma.userRole.findMany({
        where: { userId },
        include: { role: { include: { permissions: { include: { permission: true } } } } },
      }),
      this.prisma.userPermissionOverride.findMany({ where: { userId } }),
      this.prisma.userDepartment.findMany({ where: { userId } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { primaryDepartmentId: true } }),
      this.prisma.userAccessGrant.findMany({ where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } }),
    ]);

    const grants: GrantMap = {};
    // abilities (single permissions, or all the permissions of a role) given for everyone or for one department
    const abilityGrants: { keys: string[]; departmentId: string | null }[] = [];
    for (const g of grantRows) {
      const parsed = parseGrantFeature(g.feature);
      if (parsed && parsed.kind !== 'page') {
        if (g.scopeType === 'person') continue;
        if (g.scopeType === 'department' && !g.scopeId) continue;
        const keys =
          parsed.kind === 'permission'
            ? [parsed.key as string]
            : (await this.prisma.rolePermission.findMany({ where: { role: { name: parsed.name } }, select: { permission: { select: { key: true } } } })).map((r) => r.permission.key);
        abilityGrants.push({ keys, departmentId: g.scopeType === 'department' ? g.scopeId : null });
        continue;
      }
      const f = g.feature as AccessFeature;
      const entry = (grants[f] ??= { org: false, departmentIds: [], personIds: [] });
      if (g.scopeType === 'org') entry.org = true;
      else if (g.scopeType === 'department' && g.scopeId && !entry.departmentIds.includes(g.scopeId)) entry.departmentIds.push(g.scopeId);
      else if (g.scopeType === 'person' && g.scopeId && !entry.personIds.includes(g.scopeId)) entry.personIds.push(g.scopeId);
    }

    // A Viewer is a Viewer and nothing else: extra permissions or access given to the person do not widen it.
    if (allUserRoles.some((ur) => ur.role.name === VIEWER_ROLE)) {
      const keys: string[] = [...VIEWER_PERMISSIONS];
      return { permissionKeys: keys, departmentIds: [], hasOrgWideRole: true, orgPermissionKeys: keys, departmentPermissions: {}, grants: {}, viewOnly: true };
    }

    const userRoles = opts?.onlyRoleName ? allUserRoles.filter((ur) => ur.role.name === opts.onlyRoleName) : allUserRoles;
    const orgPerms = new Set<string>();
    const deptPerms = new Map<string, Set<string>>();
    const scopedDepartmentIds = new Set<string>();
    let hasOrgWideRole = false;

    for (const ur of userRoles) {
      const keys = ur.role.permissions.map((rp) => rp.permission.key);
      let deptId: string | null = null;
      if (ur.role.departmentId === null && (ORG_WIDE_ROLE_NAMES as readonly string[]).includes(ur.role.name)) {
        // Admin and Management are org-wide by definition, however the assignment was recorded.
        hasOrgWideRole = true;
      } else if (ur.role.departmentId !== null) {
        // Role definition itself is pinned to one department (e.g. a real "Sales Manager" role).
        deptId = ur.role.departmentId;
      } else if (ur.departmentOverride !== null) {
        // Generic role template, held in one specific department.
        deptId = ur.departmentOverride;
      } else {
        // Neither the role nor the assignment narrows scope — genuinely org-wide.
        hasOrgWideRole = true;
      }
      if (deptId) {
        scopedDepartmentIds.add(deptId);
        const set = deptPerms.get(deptId) ?? new Set<string>();
        keys.forEach((k) => set.add(k));
        deptPerms.set(deptId, set);
      } else {
        keys.forEach((k) => orgPerms.add(k));
      }
    }

    // Someone can belong to several teams: every linked department counts for scope, plus the primary
    // one — which also stops an empty scope set from being read as org-wide.
    if (!hasOrgWideRole) {
      memberships.forEach((d) => scopedDepartmentIds.add(d.departmentId));
      if (user) scopedDepartmentIds.add(user.primaryDepartmentId);
    }

    for (const ag of abilityGrants) {
      if (ag.departmentId) {
        const set = deptPerms.get(ag.departmentId) ?? new Set<string>();
        ag.keys.forEach((k) => set.add(k));
        deptPerms.set(ag.departmentId, set);
        scopedDepartmentIds.add(ag.departmentId);
      } else {
        ag.keys.forEach((k) => orgPerms.add(k));
      }
    }

    // Per-person tweaks on top of the roles: extra grants apply everywhere in scope, blocks remove a permission outright.
    const denied = new Set(overrides.filter((o) => o.effect === 'deny').map((o) => o.permissionKey));
    overrides.filter((o) => o.effect === 'grant').forEach((o) => orgPerms.add(o.permissionKey));

    const orgPermissionKeys = [...orgPerms].filter((k) => !denied.has(k));
    const departmentPermissions: Record<string, string[]> = {};
    const union = new Set<string>(orgPermissionKeys);
    for (const [deptId, set] of deptPerms) {
      // keys already granted organisation-wide need not be repeated per department
      const list = [...set].filter((k) => !denied.has(k) && !orgPerms.has(k));
      departmentPermissions[deptId] = list;
      list.forEach((k) => union.add(k));
    }

    return {
      permissionKeys: [...union],
      departmentIds: hasOrgWideRole ? [] : [...scopedDepartmentIds],
      hasOrgWideRole,
      orgPermissionKeys,
      departmentPermissions,
      grants,
    };
  }

  /**
   * Which role the app should be "framed around" right now:
   * the user's explicitly toggled `activeRoleId` if it's still one they actually hold,
   * otherwise the highest-priority role among everything they hold, otherwise null (no
   * system role assigned at all — shouldn't happen for an invited user, but not fatal).
   * Head and Manager carry an identical permission bundle (§G1) — this is the only place
   * that distinguishes them, by role *name*, for scope decisions in application logic
   * rather than a permission key.
   */
  private acting = new Map<string, { at: number; value: EffectivePermissions | null }>();

  /**
   * "Viewing as <role>": someone who holds several roles and has switched to one of them really acts
   * as that role — only that role's permissions and department scope apply — so the view they pick is
   * the access they get (an Employee view sees only their own department's tasks, a Manager view
   * manages only what a Manager may, and so on). Returns null when the normal full permission set
   * applies: Admin (the top of the ladder), no role picked, or a person who holds just one role.
   * One small query per request; deliberately not cached so a role switch is seen by every server instance at once.
   */
  async getActingPermissions(userId: string): Promise<EffectivePermissions | null> {
    // Kept for 5 seconds per server copy (the same idea as the rights cache in the sign-in guard): this ran on every request and was a
    // full read of the roles tables each time. The person's own server forgets it at once when they switch (invalidateActing); another
    // copy sees the switch within 5 seconds.
    const hit = this.acting.get(userId);
    if (hit && Date.now() - hit.at < 5_000) return hit.value;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { activeRole: { select: { name: true } }, roles: { select: { role: { select: { name: true } } } } },
    });
    const active = user?.activeRole?.name;
    const heldNames = new Set((user?.roles ?? []).map((r) => r.role.name));
    const value =
      active && active !== 'Admin' && heldNames.has(active) && heldNames.size > 1 && !heldNames.has(VIEWER_ROLE)
        ? await this.getEffectivePermissions(userId, { onlyRoleName: active })
        : null;
    this.acting.set(userId, { at: Date.now(), value });
    if (this.acting.size > 500) this.acting.clear();
    return value;
  }

  invalidateActing(userId: string) {
    this.acting.delete(userId);
  }

  async resolveActiveRoleName(userId: string): Promise<string | null> {
    const [user, userRoles] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { activeRoleId: true } }),
      this.prisma.userRole.findMany({ where: { userId }, include: { role: true } }),
    ]);

    if (user?.activeRoleId) {
      const active = userRoles.find((ur) => ur.roleId === user.activeRoleId);
      if (active) return active.role.name;
    }

    const heldNames = new Set(userRoles.map((ur) => ur.role.name));
    return ROLE_PRIORITY.find((name) => heldNames.has(name)) ?? null;
  }
}
