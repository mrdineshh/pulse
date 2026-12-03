import { PERMISSION_VERSION } from '@taskapp/shared-types';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../common/access.service';
import { Injectable, Inject, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import type { AuthProvider } from './providers/auth-provider.interface';
import { AUTH_PROVIDER_REGISTRY } from './providers/auth-provider.interface';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  permissions: string[];
  /** Version of the permission list this token was made with (a sign-in from before a change is refreshed on the fly). */
  pv?: number;
  departmentIds: string[];
  hasOrgWideRole: boolean;
  /** Permissions that apply in every department (org-wide roles and per-user grants). */
  orgPermissions?: string[];
  /** Permissions per department, from the roles held in that department. */
  departmentPermissions?: Record<string, string[]>;
  /** A Viewer: may change nothing. */
  viewOnly?: boolean;
  /** Scoped access grants (a feature for everyone, departments or people). */
  grants?: import('@taskapp/shared-types').GrantMap;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(AUTH_PROVIDER_REGISTRY) private readonly providers: Map<string, AuthProvider>,
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  /** Exchanges a raw identity token from `providerName` for an app JWT pair (03-RBAC-AUTH.md §1.1). */
  async exchange(providerName: string, rawToken: string) {
    const provider = this.providers.get(providerName);
    if (!provider) {
      throw new UnauthorizedException(`Unknown or disabled auth provider: ${providerName}`);
    }

    const identity = await provider.verifyToken(rawToken);

    const allowedDomain = this.config.get<string>('ALLOWED_EMAIL_DOMAIN');
    if (allowedDomain && !identity.email.toLowerCase().endsWith(`@${allowedDomain.toLowerCase()}`)) {
      throw new UnauthorizedException(
        `Sign-in restricted to @${allowedDomain} accounts`,
      );
    }

    // Emails are case-insensitive in practice; an invited "Jane.Doe@econz.net" must still match
    // the lowercase address Google returns.
    let user = await this.prisma.user.findFirst({ where: { email: { equals: identity.email, mode: 'insensitive' } } });
    if (!user) {
      // Auto-provision verified users in the allowed domain: configured bootstrap admins get the
      // Admin role, everyone else starts as an Employee and picks their department on first login.
      const defaultDept = await this.prisma.department.findFirst({
        where: { isActive: true },
        orderBy: { createdAt: 'asc' },
      });
      if (!defaultDept) {
        throw new UnauthorizedException('System reference data not initialized (missing departments)');
      }

      const adminEmails = (this.config.get<string>('INITIAL_ADMIN_EMAILS') ?? 'sujeeth.k@econz.net')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
      const isAdminEmail = adminEmails.includes(identity.email.toLowerCase());
      const roleName = isAdminEmail ? 'Admin' : 'Employee';
      const role = await this.prisma.role.findFirst({ where: { name: roleName } });
      if (!role) {
        throw new UnauthorizedException(`Role "${roleName}" not found in system roles`);
      }

      user = await this.prisma.user.create({
        data: {
          email: identity.email.toLowerCase(),
          fullName: identity.name || identity.email.split('@')[0],
          primaryDepartmentId: defaultDept.id,
          authProvider: 'google',
          authProviderId: identity.externalId,
          workCountry: 'India',
          workState: 'Karnataka',
        },
      });

      const departmentOverride = roleName === 'Admin' ? null : defaultDept.id;
      await this.prisma.userRole.create({
        data: {
          userId: user.id,
          roleId: role.id,
          departmentOverride,
        },
      });
    }

    if (AccessService.isSuspended(user)) {
      throw new UnauthorizedException('Your access has been suspended. Contact an admin.');
    }
    if (!user.isActive) {
      throw new UnauthorizedException('This account has been deactivated');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        lastLoginAt: new Date(),
        authProviderId: user.authProviderId ?? identity.externalId,
      },
    });

    void this.audit.record({ userId: user.id, kind: 'auth', action: 'login', detail: { provider: providerName } });
    return this.issueTokenPair(user.id, user.email);
  }

  async refresh(refreshToken: string) {
    let payload: { sub: string; type: string; iat?: number };
    try {
      payload = await this.jwt.verifyAsync(refreshToken, {
        secret: this.config.get<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Not a refresh token');
    }
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.isActive || AccessService.isSuspended(user)) {
      throw new UnauthorizedException('Account no longer available');
    }
    // Signed out everywhere: a refresh token from before that moment cannot start a new session.
    // (A sign-out time in the future can only mean "up to now", so a time-zone slip never locks anyone out.)
    if (user.sessionsValidAfter && (payload.iat === undefined || payload.iat * 1000 < Math.min(user.sessionsValidAfter.getTime(), Date.now()))) {
      throw new UnauthorizedException('You were signed out. Please sign in again.');
    }
    return this.issueTokenPair(user.id, user.email);
  }

  async issueTokenPair(userId: string, email: string) {
    const effective = await this.rbac.getEffectivePermissions(userId);

    const accessPayload: AccessTokenPayload = {
      sub: userId,
      email,
      permissions: effective.permissionKeys,
      pv: PERMISSION_VERSION,
      departmentIds: effective.departmentIds,
      hasOrgWideRole: effective.hasOrgWideRole,
      orgPermissions: effective.orgPermissionKeys,
      departmentPermissions: effective.departmentPermissions,
      grants: effective.grants,
    };

    const accessToken = await this.jwt.signAsync(accessPayload, {
      secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      expiresIn: this.config.get<string>('JWT_ACCESS_TTL') ?? '30m',
    });
    const refreshToken = await this.jwt.signAsync(
      { sub: userId, type: 'refresh' },
      {
        secret: this.config.get<string>('JWT_REFRESH_SECRET'),
        expiresIn: this.config.get<string>('JWT_REFRESH_TTL') ?? '180d',
      },
    );

    return { accessToken, refreshToken };
  }
}
