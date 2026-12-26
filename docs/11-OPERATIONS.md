# 11 — Operations runbook (production)

Production lives in GCP project `testing-sujeeth`, region `us-central1`:

| Piece | Where |
| --- | --- |
| Web (React SPA, served by `serve`) | Cloud Run `taskapp-web` → https://pulse.econz.cloud |
| API (NestJS) | Cloud Run `taskapp-api` |
| Database | Cloud SQL Postgres 15 `taskapp-db`, database `taskmanagement` |
| Files | GCS bucket `taskapp-attachments-testing-sujeeth` |
| Secrets | Secret Manager, all prefixed `taskapp-` |
| Background jobs | Cloud Scheduler job `taskapp-jobs-tick` → `POST /api/v1/internal/jobs/tick` every minute |

## Secrets (never in git)

| Secret | Env var in the API | Purpose |
| --- | --- | --- |
| `taskapp-database-url` | `DATABASE_URL` | Cloud SQL connection string (includes `connection_limit=4`) |
| `taskapp-jwt-access` / `taskapp-jwt-refresh` | `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Token signing |
| `taskapp-proxy-secret` | `PROXY_SECRET` (API **and** web service, same value) | Lets the API believe the client address the web server sends. Create it BEFORE the next deploy (the build files read it). If the API has it but the web service does not, sign-in limits count all callers as one address |
| `taskapp-jobs-token` | `JOBS_TOKEN` | Shared secret the scheduler sends as `x-jobs-token` |
| `taskapp-secrets-key` | `SECRETS_ENCRYPTION_KEY` | Encrypts the SMTP password stored in the DB |

Rotate a secret by adding a new version (`gcloud secrets versions add …`) and deploying a new revision
(`gcloud run services update taskapp-api --region us-central1` is enough — the services read `:latest`).
Rotating the JWT secrets signs everyone out once. Rotating `taskapp-secrets-key` means re-entering the
SMTP password under *Admin → Integrations* (old values keep decrypting with the legacy key until re-saved).

The production API refuses to start if the JWT secrets are missing/short/identical or if `AUTH_PROVIDERS`
includes the mock `dev` provider.

## Deploying

```bash
# API  (builds the image, deploys with secrets + Cloud SQL attached, runs prisma migrate deploy on boot)
gcloud builds submit --config=apps/api/cloudbuild.yaml .

# Web  (Vite bakes VITE_* in at build time)
gcloud builds submit --config=apps/web/cloudbuild.yaml .
```

Migrations are applied automatically when a new API revision starts (`prisma migrate deploy` takes an
advisory lock, so concurrent cold starts are safe).

## Background jobs

Cloud Run only gives CPU to a container while it serves a request and can scale to zero, so in-process
jobs never run on in-process timers (removed 2026-12-24; they were only a local-development stand-in and `RUN_INLINE_JOBS=false` already turned them off in production). Cloud Scheduler calls
`POST /api/v1/internal/jobs/tick` every minute. One tick runs, each under its own database advisory lock
(safe if ticks overlap or several instances exist):

1. **timers** – enforce the per-task daily cap, cut off runaway sessions, stop timers of archived tasks / deactivated users
2. **due-dates** – "due soon" reminders (once per due date) and business-day overdue escalation to assignee + manager
3. **sla** – SLA escalation rules
4. **report-delivery** – scheduled report e-mails (org timezone, at most once per day per schedule)
5. **report-aggregates** – refresh the report cache (at most every 10 minutes)
6. **housekeeping** – purge notifications older than 90 days
7. **access** and **reporting-lines** – keep Employee/Head roles and automatic managers right

Create/repair the scheduler job:

```bash
TOKEN=$(gcloud secrets versions access latest --secret=taskapp-jobs-token --project=testing-sujeeth)
API=$(gcloud run services describe taskapp-api --region us-central1 --project testing-sujeeth --format='value(status.url)')
gcloud scheduler jobs create http taskapp-jobs-tick --project=testing-sujeeth --location=us-central1 \
  --schedule="* * * * *" --uri="$API/api/v1/internal/jobs/tick" --http-method=POST \
  --headers="x-jobs-token=$TOKEN" --attempt-deadline=300s
```

For local development, call the tick yourself (`POST /api/v1/internal/jobs/tick` with the `x-jobs-token` header) to run the jobs once; nothing runs by itself.

## Backups

Automated daily backups with point-in-time recovery are enabled on `taskapp-db`
(`gcloud sql instances patch taskapp-db --backup-start-time=21:00 --enable-point-in-time-recovery`).
Take an on-demand backup before any risky change: `gcloud sql backups create --instance=taskapp-db`.

## Testing

`npx jest` in `apps/api` runs the unit tests; `npx turbo run build` builds everything.
`apps/api/test/smoke/post-deploy.mjs` is run against the live app after each deploy.

The other scripts in `apps/api/test/smoke/` are end-to-end regression scripts (scheduling edits, review gate, timers and the daily
cap, pagination, scoping, notifications, deactivation, recurrence, approvals, reports). They create users and
tasks, so run them against a throwaway local Postgres only — see `apps/api/test/smoke/README.md`.

## Safety rules baked into the code

* There is no endpoint or script that mass-deletes users or tasks. Deleting a user *deactivates* them
  (history preserved). The old `cleanup.ts` and `sync-roles.ts` scripts were deleted on 2026-12-24 because they could empty the database or overwrite role permissions.
* `prisma/seed.ts` is additive and idempotent — it never deletes users, tasks or reports.
* The last active Admin cannot be deactivated, demoted, or have their Admin role removed.

Roles and access: [14-ROLES.md](14-ROLES.md). Time and effort rules: [12-SCORING-RULES.md](12-SCORING-RULES.md).
