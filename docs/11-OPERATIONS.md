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
timers are switched off in production (`RUN_INLINE_JOBS=false`). Instead Cloud Scheduler calls
`POST /api/v1/internal/jobs/tick` every minute. One tick runs, each under its own database advisory lock
(safe if ticks overlap or several instances exist):

1. **timers** – enforce the per-task daily cap, cut off runaway sessions, stop timers of archived tasks / deactivated users
2. **due-dates** – "due soon" reminders (once per due date) and business-day overdue escalation to assignee + manager
3. **sla** – SLA escalation rules
4. **report-delivery** – scheduled report e-mails (org timezone, at most once per day per schedule)
5. **report-aggregates** – refresh the report cache (at most every 10 minutes)
6. **housekeeping** – purge notifications older than 90 days

Create/repair the scheduler job:

```bash
TOKEN=$(gcloud secrets versions access latest --secret=taskapp-jobs-token --project=testing-sujeeth)
API=$(gcloud run services describe taskapp-api --region us-central1 --project testing-sujeeth --format='value(status.url)')
gcloud scheduler jobs create http taskapp-jobs-tick --project=testing-sujeeth --location=us-central1 \
  --schedule="* * * * *" --uri="$API/api/v1/internal/jobs/tick" --http-method=POST \
  --headers="x-jobs-token=$TOKEN" --attempt-deadline=300s
```

For local development leave `RUN_INLINE_JOBS` unset and the services run on in-process intervals.

## Backups

Automated daily backups with point-in-time recovery are enabled on `taskapp-db`
(`gcloud sql instances patch taskapp-db --backup-start-time=21:00 --enable-point-in-time-recovery`).
Take an on-demand backup before any risky change: `gcloud sql backups create --instance=taskapp-db`.

## Roles and scope (how access is decided)

* **Manager or above** = holds `task.delete` (Admin, Head, Manager). Only they can move other people's tasks,
  assign, review (approve / request changes), archive or delete directly.
* **Management** is org-wide *read-only*: it can open any task but change nothing.
* **Employees** act on tasks assigned to them; they hand work over via the **review status** — only a manager
  can mark it Done. They can request an archive/delete, which a manager decides.
* Department scope comes from the role assignment (`UserRole.departmentOverride`); Admin and Management are
  never department-scoped.

## Effort budget (single definition)

`hours` estimate = hours **per day** (also the daily timer cap). Total budget = hours/day × working days
(Mon–Fri) between start and due date. `days` estimate = days × a 6-hour working day. Implemented once in
`packages/shared-types/src/effort.ts` and used by the API, reports, scorecards and the UI.

## Testing

`apps/api/test/smoke/` holds end-to-end regression scripts (scheduling edits, review gate, timers and the daily
cap, pagination, scoping, notifications, deactivation, recurrence, approvals, reports). They create users and
tasks, so run them against a throwaway local Postgres only — see `apps/api/test/smoke/README.md`.

## Safety rules baked into the code

* There is no endpoint or script that mass-deletes users or tasks. Deleting a user *deactivates* them
  (history preserved); `prisma/cleanup.ts` refuses to run without `CONFIRM_DESTRUCTIVE_CLEANUP=yes`.
* `prisma/seed.ts` is additive and idempotent — it never deletes users, tasks or reports.
* The last active Admin cannot be deactivated, demoted, or have their Admin role removed.

## Roles and who can do what

Exactly five roles exist (shown in the UI as **Employee, Manager, Head of Department, Management, Admin**; the Head role is stored under the key `Head`).

| Action | Employee | Manager | Head of Department | Management | Admin |
| --- | :-: | :-: | :-: | :-: | :-: |
| See tasks | own + department | department | department | all (read-only) | all |
| Create tasks | for themselves | for anyone in scope | for anyone in scope | – | anyone |
| Edit title / description / dates | own tasks | any in scope | any in scope | – | any |
| Clock in / out, submit estimate | own tasks | any in scope | any in scope | – | any |
| **Complete a task** | own, self-created tasks directly; otherwise **Mark as Complete → review** | directly | directly | – | directly |
| **Approve / send back a review** | – | yes | yes | – | yes |
| Approve / send back a review of work *they assigned* | yes (as the assigner) | yes | yes | – | yes |
| Add or edit time entries | – (sends a **time request**) | yes | yes | – | yes |
| Approve / decline time requests | only for tasks they assigned | yes | yes | – | yes |
| Archive / delete | request → manager decides | direct (own team) | direct (department) | – | direct |
| Users, roles, departments, workflows, SLA, holidays, org settings | – | – | – | – | yes |

The assigner (task creator, when not also the assignee) counts as a reviewer for that task. "Waiting for your review"
on **My Tasks** lists everything currently in the review status that you can approve.

A finished task never shows "Overdue": list and detail views show the time actually used (hours logged, or days used).

## Roles, departments and access (current model)

- **Ladder:** Employee → Manager → Head of Department → Management → Admin. Employee, Manager and Head are
  *per department*: a person can be Manager in Development and Employee in Sales, and can head several
  departments. Management (read-only) and Admin are organisation-wide.
- Everyone is an Employee in every department they belong to. In one department Head supersedes Manager.
  Management replaces Manager/Head roles and cannot head a department; Admin replaces Management but may
  also be a Head/Manager.
- A person with no manager picked by an admin reports to the Head of their primary department, otherwise a
  Manager in it (flag `manager_is_auto`). Explicit choices are never overwritten.
- **Per-user access** (Users → Manage access): extra/blocked permissions (`user_permission_overrides`,
  blocks win), suspension (optionally until a date), deactivation, and permanent deletion of deactivated
  accounts (anonymised when history still refers to them).
- **Group tasks:** a manager or above can assign one task to several people. It becomes an umbrella task
  (`is_group`) with a linked task per person (own timer, estimate and status); the umbrella follows them.
- **On Hold:** requires a reason (+ optional "waiting on"), stops the work timer, pauses the SLA clock, is not
  overdue, and reminds the assignee and assigner every `on_hold_reminder_days` days.
- Scheduler tick also runs `access` (reconcile Employee/Head roles) and `reporting-lines` (auto managers).
