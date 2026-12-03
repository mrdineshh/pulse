import { CallHandler, ExecutionContext, HttpException, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { AuditService } from './audit.service';

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Calls that are plumbing, not something a person did. */
const SKIP = /\/(audit\/events|auth\/|internal\/|notifications\/web-push|health)/;

/**
 * Logs every change sent to the server (create, update, delete, approve ...) with who, what, the result and how long it took. Reading pages
 * is not logged here (the app reports the pages people open). Never changes the response.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: { sub?: string } }>();
    const res = http.getResponse<Response>();
    if (!WRITES.has(req.method)) return next.handle();
    const url = (req.originalUrl ?? req.url ?? '').split('?')[0];
    if (SKIP.test(url)) return next.handle();

    const started = Date.now();
    let status: number | null = null;
    return next.handle().pipe(
      tap({
        error: (err: unknown) => {
          status = err instanceof HttpException ? err.getStatus() : 500;
        },
      }),
      finalize(() => {
        const route = ((req.route?.path as string | undefined) ?? url).replace(/^\/api\/v1/, '');
        void this.audit.record({
          userId: req.user?.sub ?? null,
          kind: 'api',
          action: `${req.method} ${route}`,
          path: url.replace(/^\/api\/v1/, ''),
          method: req.method,
          status: status ?? res.statusCode,
          durationMs: Date.now() - started,
          ip: req.ip ?? null,
          userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
        });
      }),
    );
  }
}
