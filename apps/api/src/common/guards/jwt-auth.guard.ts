import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AccessTokenPayload } from '../../auth/auth.service';
import { AccessService } from '../access.service';
import { RbacService } from '../../rbac/rbac.service';
import { VIEW_ONLY_MESSAGE, viewerMay } from '../view-only';

/**
 * Global guard: verifies the bearer JWT on every request except those marked
 * @Public() (docs/03-RBAC-AUTH.md §4 — only /auth/* is unauthenticated).
 * This is the single point where "is this caller who they say they are" is decided.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly access: AccessService,
    private readonly rbac: RbacService,
  ) {}

  private readonly permissionCache = new Map<string, { at: number; value: Awaited<ReturnType<RbacService['getEffectivePermissions']>> }>();

  private async freshPermissions(userId: string) {
    const hit = this.permissionCache.get(userId);
    if (hit && Date.now() - hit.at < 10_000) return hit.value;
    const value = await this.rbac.getEffectivePermissions(userId);
    this.permissionCache.set(userId, { at: Date.now(), value });
    if (this.permissionCache.size > 500) this.permissionCache.clear();
    return value;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer token');
    }
    const token = authHeader.slice('Bearer '.length);

    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload & { iat?: number }>(token, {
        secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      });
      if (await this.access.isSuspendedNow(payload.sub)) {
        throw new UnauthorizedException('Your access has been suspended. Contact an admin.');
      }
      if (await this.access.isSessionRevoked(payload.sub, payload.iat)) {
        throw new UnauthorizedException('You were signed out. Please sign in again.');
      }
      // Viewing as one of several held roles narrows access to exactly that role.
      const acting = await this.rbac.getActingPermissions(payload.sub);
      if (acting) {
        payload.permissions = acting.permissionKeys;
        payload.departmentIds = acting.departmentIds;
        payload.hasOrgWideRole = acting.hasOrgWideRole;
        payload.orgPermissions = acting.orgPermissionKeys;
        payload.departmentPermissions = acting.departmentPermissions;
        payload.grants = acting.grants;
      }
      // What a person may do is read fresh (kept for a few seconds), not taken from the sign-in token, so when an admin changes a role or
      // gives or takes away a permission it applies within moments instead of when the person's sign-in next renews.
      if (!acting) {
        const fresh = await this.freshPermissions(payload.sub);
        payload.permissions = fresh.permissionKeys;
        payload.departmentIds = fresh.departmentIds;
        payload.hasOrgWideRole = fresh.hasOrgWideRole;
        payload.orgPermissions = fresh.orgPermissionKeys;
        payload.departmentPermissions = fresh.departmentPermissions;
        payload.grants = fresh.grants;
        payload.viewOnly = fresh.viewOnly;
      }
      // a Viewer only looks: every change is refused here, before it reaches any page of the server
      if (payload.viewOnly && !viewerMay(request.method, request.originalUrl ?? request.url)) throw new ForbiddenException(VIEW_ONLY_MESSAGE);
      (request as Request & { user: AccessTokenPayload }).user = payload;
      return true;
    } catch (err) {
      if (err instanceof UnauthorizedException || err instanceof ForbiddenException) throw err;
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }
}
