import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { issueSink } from '../../system-health/issue-sink';

/** Maps every thrown error onto the error envelope defined in docs/04-API-SPEC.md §1. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionsFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_SERVER_ERROR';
    let message = 'An unexpected error occurred';
    let details: Record<string, unknown> | undefined;

    if (exception instanceof ZodError) {
      // Several controllers validate their DTO by calling a shared-types zod schema's
      // .parse(body) directly (e.g. ScorecardsController, OrganizationController) rather than
      // going through Nest's class-validator ValidationPipe — an uncaught ZodError previously
      // fell through to the generic Error branch below and came back as a raw 500 with the
      // zod issue array dumped into `message`. Formatting
      // it here fixes every one of those call sites at once, not just the ones that prompted
      // this fix, without requiring each controller to wrap its own .parse() in a try/catch.
      status = HttpStatus.BAD_REQUEST;
      code = 'VALIDATION_ERROR';
      message = exception.issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ');
      details = { validation: exception.issues };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (typeof body === 'object' && body !== null) {
        const b = body as Record<string, unknown>;
        message = (b.message as string) ?? exception.message;
        details = typeof b.message === 'object' ? { validation: b.message } : undefined;
        // A thrower may attach its own machine-readable code and details (the web app reacts to the code).
        if (b.details && typeof b.details === 'object') details = b.details as Record<string, unknown>;
      }
      code = typeof (body as Record<string, unknown>)?.code === 'string' ? ((body as Record<string, unknown>).code as string) : defaultCodeForStatus(status);
    } else if (isDatabaseUnreachable(exception)) {
      // The database is restarting or cannot be reached (maintenance, a failover). Say so plainly and tell the app to retry shortly,
      // instead of a slow, unexplained 500.
      this.logger.error(`Database unreachable: ${((exception as Error).message ?? '').trim().split(/\r?\n/).pop()}`);
      status = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'SERVICE_UNAVAILABLE';
      message = 'Pulse is reconnecting to its database. Please try again in a moment.';
      response.setHeader('Retry-After', '5');
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      // Translate the common database constraint failures into proper client errors instead of
      // leaking a raw 500 with Prisma internals in the message.
      switch (exception.code) {
        case 'P2002':
          status = HttpStatus.CONFLICT;
          code = 'CONFLICT';
          message = `That value already exists${exception.meta?.target ? ` (${String(exception.meta.target)})` : ''}.`;
          break;
        case 'P2025':
          status = HttpStatus.NOT_FOUND;
          code = 'NOT_FOUND';
          message = 'The requested record was not found.';
          break;
        case 'P2003':
          status = HttpStatus.CONFLICT;
          code = 'CONFLICT';
          message = 'This record is referenced by other data and cannot be changed or removed that way.';
          break;
        default:
          this.logger.error(`${exception.code}: ${exception.message}`, exception.stack);
          message = 'A database error occurred.';
      }
    } else if (exception instanceof Error) {
      // Never expose internal error text on a 500 — it is logged for operators instead.
      this.logger.error(exception.message, exception.stack);
      message = 'An unexpected error occurred';
    }

    // Everything unexpected (a server error, an unreachable database) is written to the system health log, whoever hit it and whether or not
    // they ever tell anyone. Ordinary refusals (not found, no access, bad input) are the app working as designed and are not recorded.
    if (status >= 500) {
      const req = ctx.getRequest<{ method?: string; route?: { path?: string }; originalUrl?: string; headers?: Record<string, unknown>; user?: { sub?: string } }>();
      const real = exception instanceof Error ? exception : new Error(typeof exception === 'string' ? exception : message);
      issueSink.report({
        source: 'server',
        message: isTooManyConnections(exception) ? 'Database unreachable: every connection slot is in use' : isDatabaseUnreachable(exception) ? `Database unreachable: ${real.message}` : real.message || message,
        stack: real.stack ?? null,
        route: `${req?.method ?? 'GET'} ${req?.route?.path ?? (req?.originalUrl ?? '').split('?')[0]}`,
        userId: req?.user?.sub ?? null,
        requestId: String(req?.headers?.['x-request-id'] ?? ''),
        statusCode: status,
        context: { code },
      });
    }

    response.status(status).json({ error: { code, message, details } });
  }
}

function defaultCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'VALIDATION_ERROR';
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 422:
      return 'UNPROCESSABLE';
    default:
      return 'INTERNAL_SERVER_ERROR';
  }
}

/** Prisma errors that mean "cannot get a connection to the database right now" (not a problem with the request itself). */
function isTooManyConnections(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2037';
}

function isDatabaseUnreachable(e: unknown): boolean {
  // P2037: every connection slot of the database is taken (a burst); like a restart it passes in seconds, so the app is told to retry
  const codes = ['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2037'];
  if (e instanceof Prisma.PrismaClientInitializationError) return true;
  if (e instanceof Prisma.PrismaClientKnownRequestError) return codes.includes(e.code);
  return false;
}
