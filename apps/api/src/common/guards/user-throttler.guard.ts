import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate-limits per signed-in user instead of per IP. Behind Cloud Run / an office NAT every
 * colleague shares one or a few source IPs, so IP-keyed limits would throttle the whole company
 * as a single client. Unauthenticated routes (login/refresh) still fall back to the client IP,
 * which is the real one because main.ts enables `trust proxy`.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return req.user?.sub ?? req.ip ?? 'anonymous';
  }
}
