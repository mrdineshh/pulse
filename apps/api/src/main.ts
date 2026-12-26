import 'reflect-metadata';
import { trustedClientAddress } from './common/client-address';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { randomUUID } from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { usingDefaultEncryptionKey } from './common/crypto/kms.util';
import { RouteStatsService } from './system-health/route-stats.service';
import { issueSink } from './system-health/issue-sink';

/**
 * Refuses to boot a production instance with unsafe configuration. A misconfigured deploy that
 * silently falls back to dev behaviour (mock sign-in, guessable JWT secrets) is far worse than one
 * that fails fast and loudly.
 */
function assertProductionConfig() {
  if (process.env.NODE_ENV !== 'production') return;
  const problems: string[] = [];
  const access = process.env.JWT_ACCESS_SECRET ?? '';
  const refresh = process.env.JWT_REFRESH_SECRET ?? '';
  if (access.length < 32) problems.push('JWT_ACCESS_SECRET must be set (32+ characters)');
  if (refresh.length < 32) problems.push('JWT_REFRESH_SECRET must be set (32+ characters)');
  if (access && access === refresh) problems.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
  if ((process.env.AUTH_PROVIDERS ?? 'google').split(',').map((p) => p.trim()).includes('dev')) {
    problems.push('AUTH_PROVIDERS must not include the mock "dev" provider in production');
  }
  if (problems.length) {
    // eslint-disable-next-line no-console
    console.error(`[Pulse API] Refusing to start:\n - ${problems.join('\n - ')}`);
    process.exit(1);
  }
  if (usingDefaultEncryptionKey()) {
    // eslint-disable-next-line no-console
    console.warn('[Pulse API] SECRETS_ENCRYPTION_KEY is not set — stored integration secrets (SMTP password) use the built-in development key. Set it from Secret Manager.');
  }
}

/**
 * Anything that escapes every other handler is written to the system health log. A forgotten promise failing no longer takes the whole server
 * down (it is logged and reported instead); a truly uncaught error is reported first and then the process restarts, as before.
 */
function watchProcessErrors() {
  process.on('unhandledRejection', (reason) => {
    const e = reason instanceof Error ? reason : new Error(String(reason));
    // eslint-disable-next-line no-console
    console.error('[Pulse API] Unhandled promise rejection:', e);
    issueSink.report({ source: 'server', message: `Unhandled promise rejection: ${e.message}`, stack: e.stack ?? null, route: 'background work' });
  });
  process.on('uncaughtException', (e) => {
    // eslint-disable-next-line no-console
    console.error('[Pulse API] Uncaught exception:', e);
    issueSink.report({ source: 'server', message: `Uncaught exception: ${e.message}`, stack: e.stack ?? null, route: 'background work' });
    setTimeout(() => process.exit(1), 1500).unref();
  });
}

async function bootstrap() {
  assertProductionConfig();
  watchProcessErrors();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { cors: false });

  // Cloud Run terminates TLS in front of the container: trust its X-Forwarded-For so req.ip is the
  // real client (rate limiting, logs) instead of the shared Google front-end address.
  app.set('trust proxy', true);
  app.use(trustedClientAddress()); // drops made-up X-Forwarded-For entries, see common/client-address.ts

  // ── Graceful shutdown ─────────────────────────────────────────────────────
  // Allows Cloud Run SIGTERM to drain in-flight requests and stop background
  // timers before the container exits.
  app.enableShutdownHooks();

  // ── Security headers (helmet equivalent via manual Express middleware) ────
  // Sets X-Content-Type-Options, X-Frame-Options, X-XSS-Protection, etc.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // ── Request ID tracing ───────────────────────────────────────────────────
  // Generates a unique request ID for each request. Propagates from the
  // x-request-id header if the load balancer or client sends one.
  // Attaches x-instance-id using Cloud Run revision + hostname.
  const instanceId = `${process.env.K_REVISION ?? 'local'}/${process.env.HOSTNAME ?? 'dev'}`;
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];
    // Only accept sane client-supplied ids (it is echoed back in a response header and logs).
    const requestId = typeof incoming === 'string' && /^[w.-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    req.headers['x-request-id'] = requestId;
    res.setHeader('x-request-id', requestId);
    res.setHeader('x-instance-id', instanceId);
    next();
  });

  // ── Timing of every call (kept per route per hour, shown under Admin > System health) ──
  app.use(app.get(RouteStatsService).middleware);

  // ── Server clock reference ───────────────────────────────────────────────
  // Lets clients measure their clock skew so live timers never start at a
  // non-zero value when the device clock runs ahead/behind the server.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    const originalWriteHead = res.writeHead.bind(res);
    (res as any).writeHead = (...args: any[]) => {
      if (!res.headersSent) res.setHeader('x-server-time', String(Date.now()));
      return (originalWriteHead as any)(...args);
    };
    next();
  });

  // ── CORS ─────────────────────────────────────────────────────────────────
  // Strict allow-list from env; fall back to permissive in non-production so
  // localhost dev still works without requiring extra env setup.
  const corsOriginsRaw = process.env.CORS_ALLOWED_ORIGINS || process.env.ALLOWED_ORIGIN;
  const allowedOrigins = corsOriginsRaw && corsOriginsRaw !== '*'
    ? corsOriginsRaw.split(/[,|]/).map((o) => o.trim()).filter(Boolean)
    : null;
  app.enableCors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. mobile/Postman/server-to-server).
      if (!origin) return callback(null, true);
      if (!allowedOrigins) {
        // No allow-list configured — permissive (dev/staging without explicit list).
        return callback(null, true);
      }
      if (allowedOrigins.includes(origin)) return callback(null, true);
      // Reject quietly (no CORS headers) rather than throwing, which would surface as a 500.
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'x-request-id'],
    exposedHeaders: ['x-request-id', 'x-instance-id', 'x-server-time'],
    credentials: true,
    // Browsers may remember this permission answer for 2 hours (Chrome's limit). Without it they ask again before almost every call,
    // which costs a second trip to the server (about a third of a second from India) on every request, most of all in the phone app.
    maxAge: 7200,
  });

  // ── Body size limits ─────────────────────────────────────────────────────
  // 10 MB for base64-encoded images; review attachments move to GCS later.
  app.use(require('express').json({ limit: '10mb' }));
  app.use(require('express').urlencoded({ extended: true, limit: '10mb' }));

  app.setGlobalPrefix('api/v1', { exclude: ['health', 'healthz', 'readyz'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());

  // ── Swagger ───────────────────────────────────────────────────────────────
  // Disabled in production to avoid leaking API internals.
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('Pulse API')
      .setDescription('REST API for Pulse')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`[Pulse API] Listening on :${port} | instance=${instanceId} | env=${process.env.NODE_ENV ?? 'development'}`);
}
bootstrap();
