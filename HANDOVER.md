# Pulse: handover for a new session

Written 2026-12-02 by the previous session, just before a clean-up of old files and chats. **The only UI is `apps/web` (live) with the backend `apps/api`; `design/` is local reference only (old UI in `design/old-ui/`, mock-up beside it), skipped by git and deploys.** **Read this file first, then the 16 notes in the memory folder (listed in section 14), then the rule pages `docs/12` to `docs/15`.** Pending work is listed in `Pulse-Pending-Work.pdf` (root). Nothing in here is a secret; no passwords, tokens or e-mail addresses are written down on purpose.

> **Released 2026-12-26 about 22:15 IST (owner said deploy, commit and push):** api `taskapp-api-00205-bpj`, web `taskapp-web-00197-c4r`; roll back to api 00204-z45 / web 00196-75f; database backup `1798302621201`. No rule or screen change: project notes updated, the old screens moved to `design/old-ui/`, the build cache left out of uploads. Post-deploy checks all passed.

> **Released 2026-12-26 about 21:45 IST (owner saw every before and after, then said deploy, without a new backup):** api `taskapp-api-00204-z45`, web `taskapp-web-00196-75f`; roll back to api 00203-dn4 / web 00195-gb2 (last database backup `1798293570313`, taken before the earlier release). From 1 October a task earns only from its start date to its end date (`inTaskWindow`, `docs/13`); completing outside working hours asks when it was really finished (not asked when a reviewer approves); a weekend task created from 5 PM counts to 7 PM, then on the next day (not shown in the app). The earlier open question about late Completed clicks is answered by this. Not tried: the new window inside the signed-in app and from bulk actions.

> **Released 2026-12-26 about 19:45 IST (owner asked and said deploy):** api `taskapp-api-00203-dn4`, web `taskapp-web-00195-gb2`; roll back to api 00202-wkb / web 00194-nlp; database backup `1798293570313`. A weekend or holiday task created at 5 PM or later counts from creation (not shown in the app, `docs/12` item 15c); half day is on for working days, only while the task starts and ends the same day (`isHalfDay`); approved claims and approved no-clock work on hours tasks show on every screen; finished-task hours match on task page, list, both timesheets and scorecard (read-only check, one no-estimate task shows 0 everywhere). **Open for the owner:** when a finish day is claimed earlier, scored tasks still count up to the day Completed was clicked (changing it takes one person's November from 72.7 to 64).

> **Released 2026-12-26 about 16:55 IST (owner said "confirm everything and deploy"):** api `taskapp-api-00202-wkb`, web `taskapp-web-00194-nlp`; roll back to api 00201-7lb / web 00193-24s; database backup `1798283448993`. Full-day weekend/holiday tasks count from 9:30 until completed (`offDayMinutes`); the 10% night/weekend bonus is paid again; night pieces no longer cut day marks; approved weekend claims on hours tasks are now paid; "Create and start" for subtasks. **Open for the owner:** the 4 hour half-day limit is not applied on working days on live (`dayPortion` is not read; switching it on lowers one person, about 7.5 marks in December).

> **Released 2026-12-25 (owner said "deploy"):** api `taskapp-api-00198-8vh`, web `taskapp-web-00190-l7d`; roll back to api 00197-2lr / web 00189-cw2; database backup `1798214943860`. New frontend (`apps/web`), team Timeline, report charts, employees open only their own tasks and group projects (`common/task-open.util.ts`). The previous UI is kept in `design/old-ui/` and the mock-up in `design/` (reference only; never committed, built or uploaded).

> **Released 2026-12-07 evening:** api `taskapp-api-00180-gc5`, web `taskapp-web-00173-9dz` (Android phone redesign, a confirmation before every delete, leadership scorecard removed). Roll back to api 00179 / web 00172; database backup `1796645683626`.

---

## 1. What Pulse is

Pulse (code name TaskApp) is a task, calls and scoring app for one company (econz.net). People are in departments (for example GCP-Tech, GCP-Pre-sales). They create tasks and subtasks, log time, make calls (Pre-sales), and the app turns the work into **marks** and a **score out of 100** each month, with medals. Managers and heads review work and answer requests. There is an in-app AI assistant, e-mail and desktop notifications, reports, a timesheet, a timeline, a Kanban board, holidays and leave.

- Live address: https://pulse.econz.cloud (web). API: Cloud Run service `taskapp-api` (url `https://taskapp-api-jnimlvkvmq-uc.a.run.app`).
- The owner is the person talking to you. They are also the Admin ("Sujeeth" in the app). They test every screen themselves, as every role, and answer questions in the style "1-a, 2-b" or a numbered list with "your pick" for things you may decide.
- The owner checks real data, not fake data (see section 10).

## 2. The most important rules (from the owner; never break them)

1. **Never deploy until the owner says "deploy"** (or "fix everything and deploy" etc.). Before saying "nothing is pending", re-read the whole discussion and list every promise.
2. **Production data is only edited for a record the owner names**, as a one-off script outside the app code, in a transaction, reporting exactly what changed. The app itself must never do such edits on its own.
3. **Scoring changes**: re-audit every task for every person and show before and after to the owner first. Scores are computed live, so a rule change moves every old month.
4. **Never print tokens or credentials.** Do not put the owner's e-mail or other personal details into any outside service request.
5. **Do not try to get around the Windows Smart App Control block** (section 10).
6. **Do not change the owner's "Viewing as" role** in the app.
7. **Commit and push only when the owner asks** (first done again on 2026-12-26). The GitHub repository `mrdineshh/pulse` is **public**: never commit `design/`, `.env` files, keys, staff e-mails or live data. End commit messages with the `Co-Authored-By: Claude <model> <noreply@anthropic.com>` line; pull-request bodies end with the Claude Code line.
8. Do not start sub-agents unless the owner asks.
9. **What's new screen was removed (2026-12-01); do not bring it back.** Only "All features" stays (the guide in the profile menu and Settings). Keep it true: every change updates `apps/api/src/whats-new/features.content.ts` (no apostrophes inside its single-quoted strings).
10. **Every deploy adds a short dated entry** (plain words, no symbols, no emojis, no apostrophes) at the top of `APP_UPDATES` in `apps/api/src/assistant/updates.content.ts`, and the assistant knowledge `apps/api/src/assistant/knowledge.ts` is kept current.
11. The Gantt chart is set aside: `apps/web/src/pages/tasks/TimelineWithGantt.tsx` is imported by nothing and must not be linked or deleted until the owner asks. The **My team page was removed**; do not add it back. Nothing is pinned.
12. Owner answers 2026-12-01: the Management role stays as it is; e-mails keep starting at 8:00.

### Writing and look rules

- Plain, simple English, one line of explanation is enough in a pop-up, form or page. No emojis. Say what happened and what to do.
- All notification and mail words live in `apps/api/src/notifications/messages.ts`; the web app shows the server's words. Requests shown to managers, heads and admins must say who is asking, what they want, on which task and why. A reminder must never arrive for a task that is already completed (held mails are re-checked in `held-mail.ts`).
- Show people by **first name** where space is tight (`<FirstName>` in `apps/web/src/components/ui/FirstName.tsx`, hook `useShortName` in `apps/web/src/lib/names.ts`). Full names stay on profiles, in people pickers and in the Admin console.
- Use the shared **Avatar** (`apps/web/src/components/ui/Avatar.tsx`) wherever a person is shown, never hand-made initials.
- Page addresses show names only (`/tasks/<name>`, `/tasks/<main>/<sub>`, `/reports/<name>`): never ids or serial numbers (the serial `task_number` exists only in the database).
- Only the name of a task, report or person opens it, never the whole row. Close buttons are one small circle. Chips are small rounded rectangles (thin border). No text cut with dots. App blue is `#3d5bff`. No half-drawn pages; smooth transitions.
- Every filter and date range keeps the person's last choice (`usePersistedState`); every page opens scrolled to the top.
- Form fields share one look (`.pk-*` pickers, rounded inputs). New boxes use theme tokens (`--surface`, `--surface-2`, `--line`, `--ink*`), not raw Tailwind slate/white. Never use `animation-fill-mode: both` with transform on page wrappers or `filter` on containers (it traps position:fixed pop-ups).
- Light theme only. The dark theme is switched off (`DARK_THEME_ENABLED` in `apps/web/src/lib/theme/useTheme.ts`); its styles are still in the code.
- Every number on the scorecard has a one-line plain explanation.

## 3. Repository layout (npm workspaces + turbo)

Root: `c:\Projects\Task Management` (Windows; Git Bash and PowerShell both work).

```
apps/api        NestJS + Prisma + PostgreSQL (the whole backend)
apps/web        Vite + React + TypeScript + Tailwind + TanStack Query (the web app)
packages/shared-types   types, Zod schemas and shared rules used by both (effort, workdays, scorecard, rbac ...)
packages/api-client     typed client used by the web app
packages/config         shared tsconfig/eslint settings
docs/           11 to 16 (see section 13)
```

Back end modules under `apps/api/src`: `assistant` (AI helper, read only, Vertex), `audit`, `auth` (Google sign-in; mock "dev" sign-in locally), `bug-reports`, `calls`, `common` (guards, scope, business days, team utils, mail action tokens, view-only, kms crypto), `custom-fields`, `dashboards`, `declined-requests`, `departments`, `holiday-calendars`, `integration-settings` (SMTP settings, encrypted), `jobs` (the minute tick), `leave`, `monitoring` (used internally only), `notifications` (service, `messages.ts`, mail templates), `on-hold-reasons`, `organization`, `priorities`, `prisma`, `rbac`, `recognition`, `reminders`, `reports`, `scorecards`, `sla`, `stats`, `storage`, `system-health`, `tasks`, `timesheet`, `users`, `whats-new` (holds `features.content.ts`; the screen itself is gone), `workflows`.

Web: `apps/web/src/{app (Shell, routes), components, features/{admin,auth,calls,reports,settings,tasks}, lib, pages/{admin,calls,dashboard,notifications,reports,scorecard,settings,tasks}, styles}`. Task page: `pages/tasks/TaskDetailPage.tsx`, new-task form `features/tasks/NewTaskForm.tsx`.

Database: `apps/api/prisma/schema.prisma`, migrations in `apps/api/prisma/migrations` (the newest is `20261224110000_drop_sessions_valid_after`), seed `prisma/seed.ts` (creates only the Admin; additive and safe), the old clean-up and role-sync scripts were deleted on 24 Dec.

`design/` (old UI and mock-up) also sits in the project root on this computer only. It is not part of the app: git, Cloud Build and Docker all skip it, and it has no other copy in git.

## 4. The git state

`main` was brought up to the live state on 2026-12-26 and pushed to `origin` (public repository). `design/` is ignored on purpose and exists only on the owner's computer. After that date, run `git status` to see what is newer than GitHub. Do not run `git clean -x` (it would delete `design/`, which has no other full copy).

## 5. Run, build, test (local)

```bash
npm install                      # root; postinstall runs patch-package (see section 15 note about patches)
npx turbo run build              # builds shared-types, api-client, api, web
cd apps/api && npx jest          # 633 tests in 83 suites, all passing at last count (2026-12-26)
cd apps/web && npx tsc -b        # web type check
cd apps/api && npx tsc --noEmit -p tsconfig.json   # api type check
```

- A local PostgreSQL **cannot run on this computer** (section 10). So the usual "run the whole app locally with a database" is not possible. See section 10 for how real-data checks were done instead.
- `apps/api/test/smoke/` holds end-to-end smoke scripts for a throwaway local Postgres and `post-deploy.mjs` which is run against live after each deploy.
- Jest specs sit next to the code (`*.spec.ts`). The notification wording has a test that every notification type has an entry in `messages.ts`; the view-only guard is tested against every route.
- When adding a rule, add a spec next to it (past specs: `scorecards/team-work.spec.ts`, `tasks/team-flows.spec.ts`, `notifications/project-notices.spec.ts`, `tasks/team-time.spec.ts`, `scorecards/today-so-far.spec.ts`).

## 6. Cloud set-up (production)

| Piece | Value |
|---|---|
| GCP project | `testing-sujeeth` (also hosts other apps: ai-interviewer, bfsi, healthai, hr-agent, crm; never touch them) |
| Region | `us-central1` |
| Web | Cloud Run `taskapp-web` (serve-handler through `apps/web/server.mjs`), domain pulse.econz.cloud |
| API | Cloud Run `taskapp-api` |
| Database | Cloud SQL Postgres 15, instance `taskapp-db`, database `taskmanagement` |
| Files | bucket `taskapp-attachments-testing-sujeeth` |
| Secrets | Secret Manager, all `taskapp-*`: `taskapp-database-url`, `taskapp-jwt-access`, `taskapp-jwt-refresh`, `taskapp-jobs-token`, `taskapp-secrets-key` (see `docs/11-OPERATIONS.md`) |
| Background jobs | Cloud Scheduler `taskapp-jobs-tick` calls `POST /api/v1/internal/jobs/tick` every minute with header `x-jobs-token`; production runs with `RUN_INLINE_JOBS=false` |
| Mail | SMTP settings are saved in the database (Admin, Integrations), the password encrypted with KMS/`SECRETS_ENCRYPTION_KEY`; mail goes out through Google Workspace SMTP; mails use one shared light template `notifications/mail/mail-template.ts` |
| Auth | Google sign-in; the `dev` mock provider must never be on in production (the API refuses to start if it is) |

Backup schedule: automatic daily backups with point-in-time recovery (21:00 UTC). The 4 AM IST Saturday maintenance window and moving the backup time are commands the **owner runs themselves** (you were blocked from changing them).

## 7. How to deploy (only when the owner says "deploy")

1. Add the dated entry in `updates.content.ts`; update `features.content.ts`, `knowledge.ts` and the docs for any changed rule.
2. Build and run tests locally: `npx turbo run build`, `npx jest` in `apps/api`, `npx tsc -b` in web.
3. Back up the database first (always):
   `gcloud sql backups create --instance=taskapp-db --project=testing-sujeeth --description="before deploy ..."`
4. Build both (run each in the background, they take several minutes):
   `gcloud builds submit --config=apps/web/cloudbuild.yaml . --project=testing-sujeeth`
   `gcloud builds submit --config=apps/api/cloudbuild.yaml . --project=testing-sujeeth`
   The API container runs `prisma migrate deploy` when it starts, so migrations apply by themselves (advisory lock; safe). If a migration is risky, take the backup right before.
5. Check the latest revisions of `taskapp-api` and `taskapp-web` are at 100% traffic (`gcloud run services describe ...` or `gcloud run revisions list`).
6. Run the smoke test: `node apps/api/test/smoke/post-deploy.mjs https://pulse.econz.cloud https://taskapp-api-jnimlvkvmq-uc.a.run.app`.
7. Check the error logs of the new revisions (`gcloud logging read` filtered to the new revision, severity>=ERROR).
8. Tell the owner what changed, in plain words.

`.gcloudignore` keeps node_modules, dist, .git, `.env*` out of the upload; `.dockerignore` keeps `docs`, `infra`, `apps/mobile`, tests data, `.env*` out of the image.

### Release state when this file was first written (old; the latest release is at the top of this file and in the memory note `release-state-2026-11-30`)

- **Live: `taskapp-api-00169-rk2`, `taskapp-web-00161-k6g`** (released 2026-12-01 about 18:20 IST).
- **Rollback point:** api `00168-vpb`, web `00160-5v9`; database backup `1796128764717` (taken before that release). Earlier backups: `1796124932353` (before the group-project deploy), `1796121783646` (before that migration), `1796107120407` (Viewer role).
- Release history: 13 Nov (api 00131 / web 00125, new design), 16 Nov (00135/00129), 28 Nov (date counting rules live), 30 Nov evening (api 00166 / web 00158: new scoring), Viewer role (00167/00159), group projects (00168/00160), fixes (00169/00161).
- Rollback = send traffic back to the old revisions (`gcloud run services update-traffic taskapp-api --to-revisions=taskapp-api-00168-vpb=100 --region us-central1`), and only restore the database from the backup if a migration must be undone (ask the owner first; it loses data after the backup).

### One-off production changes done (all approved by the owner, scripts kept outside app code)

- Task #208 estimate changed 1 to 2.
- Two scorecard-crash system-health issues marked fixed.
- Task #212 "Recruiter Agent" made a **group project** of the owner and Pardhesh from 30 Nov (no notice sent to Pardhesh); it shows worth 75 in total, 37.5 each.
- A weekend overtime grant (`grant-weekend3`).
- 12 Nov: four pending requests approved in the owner's name (3 back-dated tasks, 1 finish date).
- Old one-offs: a subtask completed for the owner on 8 Nov (rule: never again unless asked).
- The only group project on live is #212. No relay (collaborator) tasks of the new kind exist yet.

## 8. Roles and access (see `docs/14-ROLES.md`, `docs/11-OPERATIONS.md`)

Roles: Employee, Manager, Head of Department, Management (read-only, organisation-wide), Viewer (added 2026-12-01, see below), Admin. Employee/Manager/Head are per department; Management and Admin are organisation-wide. "Viewing as" lets a person with several roles pick the role they act as (`RoleSwitcher`). Permissions are checked by `PermissionGuard`/`RbacService`; `seesEveryone()` decides who sees all departments.

- Manager or above = holds `task.delete`. Manager cannot approve their own work; Head, Management (read) and Admin can approve.
- **Viewer**: sees everything outside the Admin console, changes nothing (guard `common/view-only.ts`, tested against every route), fixed permissions, stands alone (no other role, not scored, cannot be assigned work), given by an Admin from Admin, Users. 0 holders on live at last check.
- A person's manager is chosen by an admin or set automatically (Head of the primary department, otherwise a Manager; flag `manager_is_auto`).
- Per-user access: extra/blocked permissions, suspension, deactivation, permanent deletion of deactivated accounts (anonymised when history refers to them). The last active Admin cannot be removed.
- Settings shows Requests only to people who hold `task.review` or `task.delete` in the role they are viewing as.
- Task approval: a task done without any recorded work earns no marks until a higher role decides (approve or refuse with a reason, declined requests stay visible in Settings, Declined requests, and can be approved again; once approved it is final). A request waiting on a higher role can be reminded after 1 day, then once per 24h (in-app and desktop only, never e-mail).

## 9. How marks and scores work (summary; the full text is `docs/12`, `docs/13`, `docs/15`)

**Working day**: 8 hours, 9:30 to 18:30, lunch not counted; weekends, company holidays (one organisation-wide calendar, admin edits) and approved leave are not working days. Time zone India (IST); all date maths use IST.

**A task** is counted in days or in hours-per-day (0.25 to 8 hours). Planned effort = working days between start and end (or days x hours a day). Worth = planned effort in days x the department's marks per day.

- **85% daily / 15% finishing**: 85% of the worth is paid day by day while the task is In Progress (hours whole, every started hour counts, one person at most 8 hours a day; several tasks the same day share the 8 hours in whole hours: running clocks first, then work finished that day, then the rest). 15% is paid on finishing. A task running past a month gets each month's finishing share on that month's last working day and keeps it.
- **Early finish** earns nothing extra; unused days are not paid. A day-based task of 3+ days finished using under 40% of its plan waits for a manager (marks 0 until decided; 5% underuse deduction).
- **Late**: 5% of worth taken off once (10% if a manager gave it as high priority and it is late). Priority bonus (High 20%, Urgent/Critical 30%) only for work a manager gave to someone else.
- **Over budget**: work beyond 25% over plan is credited at 85%. **Rework** after a 60 minute grace at 80%. **Cancelled** tasks keep the daily marks for days worked. **Subtasks** are work like any task (own marks and days; the main task gives up the same hours; it keeps a small share while subtasks run).
- **+1 mark per finished task or subtask** (with work behind it).
- **Overtime**: weekend/holiday/outside-hours work earns marks plus a **10% outside-hours bonus** (`outside_hours_bonus_pct`). Day tasks need a manager-approved request; weekend-only tasks count by themselves. Cap 4 hours/day for evenings.
- **Calls** (Pre-sales and Tech): points per typical call (5), paid for length only against the department's typical call (customer rule removed 2026-12-11) (median of the last 90 days, kept between 15 and 60 minutes); at most 8 hours of calls a day.
- **Score out of 100** = your marks / **full marks** x 100, never above 100; full marks = average marks of the **better half** of the team in that period (this month only, no locking, all months from October). Tech: calls recover up to 10% of the missing points. Pre-sales: tasks and calls weigh the same (50/50). A quiet period cannot hand out 100 (full marks never below 25% of a busy person). Gold/Silver/Bronze = top three in a department each month (ties share). Only Employees are scored. Managers, heads, Admin, Management and Viewer are not scored.
- **Which month**: a task belongs to the month of its end date; marks split by days worked only if it runs into the end date's month. "Tasks finished" counts once, in the month it was completed or its end-date month if completed later.
- **Today** counts only the hours passed since 9:30 over a person's whole day (a task finished today keeps its whole day).
- **Leave**: days on approved leave earn nothing and do not count against the person; a leave hold never moves the end date.
- **Holds and review**: waiting time earns nothing; the end date moves one working day for each working day the task is still waiting at 18:30 and has waited 3+ hours that day. A task not overdue when put on hold never shows a past end date.
- **Dates** (`docs/13`): created / start / end / finished are four different things. A task may start up to **2 working days back**, no approval needed, the manager is told; only an admin can go further. The doer may move the end date later once by themselves (last 2 days, 1 to 3 working days, with a reason); other changes are requests. Finishing a late task: finish day at most 2 working days back.

### Shared work (`docs/15-SHARED-WORK.md`, built 2026-12-01)

`tasks.work_mode` is `group`, `relay` or empty.

- **Group project (`group`)**: one task, one status, many people at once. People are added directly (no invitation) from the task's department, no limit, either while creating the task or later ("Add person"); the manager is told when an employee does it. Each person is a `task_collaborators` row with `joined_on`, `left_on`, `past_spans`, and their own clock `timer_started_at`. Everyone on it can move it (start, hold, review, complete) for all. Marks: each person earns **75% of a day's marks while 2 or more are on it (100% alone)** (`group_task_pct`), from their join day to the day before they leave, leave days excluded; late 5% for those on it at the end date; +1 for those still on at completion; a person taken off keeps earlier days (added and removed the same day = never counted). Time typed by hand or corrected on a group project must name the person (the "Whose time?" picker and the Admin "Adjust time or finish date" form). A manager on a group project is treated as doing own work, so cannot sign it off; admin or head can.
- **Collaborators / relay (`relay`)**: one after another. Invited, join when they accept; each part has its own days and end date (`planned_start`, `planned_end`, `part_estimate`, helpers in `tasks/part-dates.ts`: `reflow`, `moveLaterParts`); the next person must have accepted before the current one can finish their part; finishing late shifts every later part; only a manager edits part dates; each person is scored on their own part as its own task. Tasks shared before 1 Dec 2026 keep the old "turns" behaviour.
- Code: `common/team.util.ts` (`isGroupProject`, `staysOf`, `doersOf`, `onGroupProject` ...), `tasks/collaborators.service.ts`, `tasks/tasks.service.ts` (`createGroupProject`, per-member timers `bankMemberTimer`, `moveTimerToMember`, `sweepMemberTimers`), `scorecards/task-credit.ts`, `scorecards/team-view.ts` (one "view" per member so the existing scoring runs unchanged), `notifications/notifications.service.ts` (`TEAM_NOTICES` fan-out, `notifyOne`), `common/mail-action-token.ts` (`mailActionsFor`: mail buttons signed for the person who receives the mail).
- Web: `features/tasks/{NewTaskForm,CollaboratorsWidget,GroupProject,CollaboratorInviteForm,SubtaskForm,TimeLogWidget,OutcomeAdjuster}.tsx`.
- **Not tried against a real database yet**: creating, adding to, removing from and handing over shared tasks (automated tests and read-only live-data checks only). The owner was asked to try one test group project and one test collaborator task and tell you what they see. Expect small fixes.

## 10. Testing on this machine (what works and what does not)

- **Smart App Control (Windows) blocks `libpq.dll` of the `embedded-postgres` package**, so a local PostgreSQL cannot run. No PostgreSQL, Docker or WSL is installed. **Do not try to get around it** (owner's rule).
- **Real-data checks that work**: start the Cloud SQL proxy `cloud-sql-proxy testing-sujeeth:us-central1:taskapp-db --address 127.0.0.1 --port 5497 --gcloud-auth` (port 5497; another project, HR Agent, listens on `[::1]:5499`; if gcloud says "Reauthentication failed" the owner must run `gcloud auth login`). Then run the built API (`apps/api/dist`) on port 3000 against the live database with the connection option `default_transaction_read_only=on`, `RUN_INLINE_JOBS=false`, `TZ=UTC`, mail and push stubbed, and a made-up `JWT_ACCESS_SECRET` to mint tokens per role. Allowed changes then fail at the database ("read-only transaction"). Queries take about 280 ms from here: keep the connection pool small (live limit 25), read in small batches.
- Screen checks: Playwright (`playwright-core` with the installed Microsoft Edge at `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`) against `vite` on `http://localhost:5173` with `VITE_HIDE_DEV_LOGIN=true`, routing `/api/v1/**` through the read-only API and intercepting every write (captured, not passed on). Browser-side mocks can pretend a task is a group project. Always check light and dark.
- Comparing scores between old and new code on live data: load holidays with `source != 'removed'`, score both versions at the same moment, run over every department and month (this found 0 differences for the group-project release across 30 scorecards).
- If a local copy of production data is ever needed (not possible now): never copy `integration_settings` (SMTP secrets), `web_push_subscriptions`, `web_push_keys`; run with `RUN_INLINE_JOBS=false`; tell the owner it holds real data; delete it and stop the servers when they have checked.
- Windows quirks: long here-documents can fail with ENAMETOOLONG; write patch scripts with the Write tool. On Git Bash use `MSYS_NO_PATHCONV=1` for URLs starting with `/`. gcloud on Windows prints the refresh secret's trailing newline as `\r\n`. VS Code chat does not run `!` commands. Signing in as other users needs the owner to run scripts in their own terminal.
- Scratch files from the previous session lived in the session temp folder and have been deleted; the handful of one-off production scripts that were kept are listed in section 16.

## 11. Notifications and mail

- `NotificationsService.notify` creates in-app notices, may send mail and desktop push; for group projects it also tells the other members (`alsoOnProject`); `notifyOne` tells one person. Mail has a "What to do" box, a clear button and facts; "rejected" is written as "declined".
- Reminder rules: a task left in To Do reminds only the assigned person (after 2 days, then every 2 days); reminders window 9:00 to 11:00; mail window starts 8:00; due-today mails for a finished task must never go out.
- All words: `apps/api/src/notifications/messages.ts`. Notifications and desktop alerts show a subject; the full text is on click.

## 12. Data model highlights (`apps/api/prisma/schema.prisma`)

`users`, `departments`, `roles`/`user_roles` (department override), `tasks` (self-parent for subtasks, `work_mode`, `assignee_id`, estimate fields, `held_days`, `marks_status`), `task_collaborators` (relay and group members), `time_logs`, `task_activity`, `user_activity` (permanent admin log; DB triggers forbid UPDATE/DELETE/TRUNCATE on it and on `access_change_log`; never add a purge), `task_date_notes`, `task_action_requests`, `request_reminders`, `calls`, `leave`, `holidays` (org calendar, `source != 'removed'`), `notifications`, `web_push_*`, `integration_settings` (encrypted), `scorecard settings` (`variable_scoring`, `group_task_pct`, `outside_hours_bonus_pct`, `overdue_penalty_pct`, `subtask_*`), `system_health` issues, `bug_reports`, `announcements`, `access_grants`. Every subtask must have an owner (CHECK constraint `tasks_subtask_has_owner`). API responses are converted to snake_case by an interceptor (`snake-case-response.interceptor.ts`).

## 13. Documentation (in `docs/`)

`11-OPERATIONS` (runbook), `12-SCORING-RULES`, `13-DATE-AND-COUNTING-RULES`, `14-ROLES`, `15-SHARED-WORK`, `16-MOBILE-APP`. Keep them current whenever a rule changes. `Pulse-Pending-Work.pdf` (root) is the plain-English list of pending work for the manager.

On 2026-12-08 the old design pages `00` to `10` were deleted at the owner's request (out of date). Some code comments still name them; they are in git history at commit `d4ebc0f`.

## 14. Memory notes (folder `C:\Users\GCP Intern 5\.claude\projects\c--Projects-Task-Management\memory\`)

16 notes plus the index `MEMORY.md`. They are loaded automatically. In short: `past-entry-rules` (past-dated work, now without approval), `marks-approval-and-reminders` (marks wait for a manager; Remind button), `release-and-ui-rules`, `no-unrequested-data-edits`, `round3-decisions-2026-11-12` (8-hour day, overtime, medals, leave, Head visibility), `ui-redesign-2026-11` (design tokens and layouts, Obsidian dark), `assistant-updates-log`, `profile-pictures-everywhere`, `feedback-local-checks-use-prod-copy`, `date-counting-rules`, `gantt-and-my-team`, `release-state-2026-11-30` (live revisions and rollback; updated 2026-12-01), `new-scoring-idea` (live scoring rules and the owner's decisions), `message-wording-rules`, `local-database-blocked`, and a note pointing here. Some older notes describe features that were later removed (back-dated request flow, What's new, Monitor page, "How marks are given"): trust the docs and this file when they disagree.

## 15. The clean-up of 2026-12-02 (what you will NOT find any more)

At the owner's request the previous session deleted: the old planning/review documents (`PROJECT_MASTER_REVIEW.md`, `PULSE_PRODUCTION_UPGRADE_PLAN.md`, `SYSTEM_DOCUMENTATION.md`), `START_LOCAL.ps1`, the monthly `scorecard-2026-11.md/.csv` exports, `docs/Pulse-Complete-Documentation.pdf`, `docs/UI-INVENTORY.md`, `docs/SMTP-ARCHITECTURE-AND-OPERATIONS.md`, `docs/SMTP-INTEGRATION-GUIDE.md`, the **mobile app** (`apps/mobile`, `patches/`, `docs/07-FRONTEND-MOBILE.md`), build leftovers (`dist/`, `.turbo/`), the old scratch folders and the old chat transcripts. What they contained, in case you need it:

- **Old Expo mobile app** (superseded on 2026-12-03 by the Capacitor phone app in `mobile/`, see section 18; the Expo app must not come back): (Expo React Native, `@taskapp/mobile`, about 32 files): a thin client that used `packages/api-client`. It was never part of production (the production images exclude it); it is recoverable from git history (it was tracked) if the owner ever wants it. `patches/` held 3 patch-package fixes for Expo and was only needed for it.
- **SMTP docs** (written mid-November, partly out of date; the code is the truth): settings live in table `integration_settings` (key `smtp`, JSON `config` plus the password in `encrypted_config`, AES-256-GCM with key `SECRETS_ENCRYPTION_KEY` from secret `taskapp-secrets-key`; the API never returns the password). Admin edits them in Admin, Integrations (permission `integration_settings.manage`; the "Send test email" button mails the calling admin only). `MailService.send` (`apps/api/src/notifications/mail/mail.service.ts`) builds a new transport per send (so changed settings apply at once); port 587/25 = STARTTLS, 465 = implicit TLS; no username = no login (Google Workspace SMTP relay mode `smtp-relay.gmail.com:587`, which only works if the Cloud Run egress IP is allowed in Google Admin, Gmail, Routing, SMTP relay service; the egress IP was never confirmed to be fixed, so if mail suddenly fails with "relay access denied" check Cloud NAT / the egress address first); host resolved to IPv4 first; timeouts 15 s connect and 30 s socket; one retry on timeouts, none on auth failure or rejected recipient. With no settings saved, mail is only logged ("mock email"), never sent; a mail failure never rolls back a task action. In-app notices are always created; e-mail can be switched off per type by the user, except the mandatory reminder types. Recipients are internal only (sign-in restricted to the company domain). Reminder de-duplication, one-delivery-per-day report claims and job advisory locks stop double sends. Mails are now HTML (shared light template) although the old doc said plain text. Known gaps: no per-user daily cap, no bounce or complaint handling, no durable outbox (a mail is lost if SMTP is down; the in-app notice remains, `sentAt` stays empty), no List-Unsubscribe header. SPF, DKIM and DMARC for the sending domain are DNS and Google Admin settings outside the code (not verified from the repo).
- **UI inventory**: a file-by-file list of web pages and components generated at the end of the redesign; the folder tree in section 3 and the code itself are the truth now.
- **Old planning docs**: a master review of the beta (architecture, entities), a "beta to production" upgrade plan written for another agent (its items were done long ago: server-side job tick, runaway timers, Google sign-in on the login page...), and a system documentation page. All superseded by the docs 11 to 15 and this file.
- Because `patches/` is gone, the root `package.json` `postinstall: patch-package` script and the `COPY patches/` lines of both Dockerfiles were removed in the same step. `patch-package` is still listed in root devDependencies and `package-lock.json` still lists the `apps/mobile` workspace on purpose (changing either would make `npm ci` complain; production builds already ran without `apps/mobile`). After these edits `npx turbo run build` passed locally and `npm ci --dry-run` accepted the lock. **A real Cloud Build has not run with the edited Dockerfiles yet: watch the `npm ci` step of the first deploy.** If it fails, run `npm install --package-lock-only` to refresh the lock, or ask the owner.
- Run `npx turbo run build` once after cloning or cleaning: `dist/` folders (api, web, packages) were deleted and are needed by local scripts and type checks.

## 16. Things a new session should do first

1. Read this file, the memory notes, `docs/12` to `docs/15`.
2. Run `git status` (do not clean anything), `cd apps/api && npx jest`, `npx turbo run build` to confirm everything is green.
3. Ask the owner how their test of a **group project** and a **collaborator (relay) task** went; fix what they find; deploy only when told.
4. Keep the open question list from the owner in mind: managers' and heads' own tasks earn no marks (options given earlier, not decided); the Gantt may come back.
5. Kept one-off scripts (they changed live data once each and must NOT be re-run): `apply-finish.cjs`, `apply-local.cjs`, `fix-208.cjs`, `grant-weekend3.cjs`, `fix-health-dec01.cjs`, `make-212-group.cjs`, `migrate-dec01.cjs`, in the session scratch folder (`%TEMP%\claude\7d81c61f753e0055\3d9c4d08-...\scratchpad`). They may be gone by the time you read this; they are examples of the style (one transaction, only the named record, report what changed).

## 17. How the owner works with you

- Answers in numbered form ("1-a, 2-b", "your pick"), pastes screenshots of what they see, checks every screen as every role. Wants fewer words on screen, plain English, and honest reports ("not tried against a real database" is a normal and welcome thing to say).
- Wants the real picture of data and scores before and after any change to scoring.
- Do not nag with questions you can decide yourself; do ask when a decision changes scores, data or the look in a way they have not chosen.

## 18. The phone app (added 2026-12-03, deployed the same night as api 00174-pp5 / web 00166-l2q; sign-in redirect change then live as web 00167-xvx (rollback web 00166-l2q, DB backup 1796294736575); first rollback api 00173-ttv / web 00165-kmp, DB backup 1796291034387; not committed)

Full guide: `docs/16-MOBILE-APP.md`. In short: one responsive web app plus a Capacitor shell in `mobile/` (outside the npm workspaces, excluded from the images) that loads the live site. Web and API changes reach phones by themselves. Rules:
- Menu places only in `apps/web/src/app/navigation.ts` (sidebar, phone tab bar and More sheet all read it).
- Phone layout lives in `apps/web/src/styles/mobile.css` (breakpoint 767 px, equal to `lib/useIsMobile.ts`). Pop-ups with `role="dialog" aria-modal="true"` (or the usual centred `fixed inset-0` layer) become bottom sheets by CSS. Check new screens at 390 x 844 (`apps/web` `npm run check:mobile`).
- Native features only through `lib/native/platform.ts`; before every web deploy run `cd mobile && npm run check` (fails when the web code needs a plugin the released app lacks).
- Backend: table `device_push_tokens` (migration `20261203000000_phone_app_push`), `DevicePushService`, routes `POST /notifications/devices` and `/devices/unregister`. Needs the FCM admin role on the API runtime service account (docs/16, 5.1).
- On deploy day: add the dated entry in `assistant/updates.content.ts`, take the usual DB backup.
- Sign-in in the app goes through the phone's browser and a locked hand-back link (docs/16, 2a), not the phone's account list; a phone whose Workspace account waits for admin device approval cannot sign in until IT approves it. After the web deploy, one real sign-in on a phone is still to be seen.
- Tables turn into cards on phones by themselves (`lib/usePhoneTables.ts` + `mobile.css`; opt out with `data-table="keep"`; `SortBar` sets `data-sortbar`). Every page, all roles, was checked at 390 px on 2026-12-03 and aligned.
- Releases: signed APK and Play bundle are built from `mobile/android` with JDK 21 (docs/16, "Releasing a new build"); first build is in `mobile/dist/` (git-ignored). The upload key `mobile/android/pulse-upload.jks` + `keystore.properties` exist only on the build computer: back them up. Raise `pulseVersionCode` every release.
- Release 2026-12-04 (owner said "yes deploy"): api 00175-t8t, web 00168-vt6; rollback api 00174-pp5, web 00167-xvx; DB backup 1796363327922. Holds app 1.0.1 download, loader fixes, CORS maxAge, favicon blue, and another session's System health daily mail and phone-friendly mail tiles. Gradle wrapper set back to 8.14.3 the same day.
- Release 2026-12-04 afternoon (owner said "yes deploy"): api 00176-8c9, web 00169-w2n; rollback api 00175-t8t, web 00168-vt6; DB backup 1796371151070. Holds the API through the web server, the phone tidy-up, and the Home "Recently finished" chip now counting the items listed.
- App 1.0.1 (2026-12-04, new icon colour) is in `mobile/dist/` and in `apps/web/public/downloads/Pulse.apk`. The API service account has the Firebase Cloud Messaging admin role since 2026-12-04 (phone alerts). The API allows browsers to remember its CORS answer for 2 hours (`maxAge` in main.ts), which removes one round trip per call.
- Release 2026-12-04 evening (owner said "deploy"): api 00177-pln, web 00170-f4c; rollback api 00176-8c9, web 00169-w2n; DB backup 1796381606004. Holds the review and audit fixes (mail buttons refuse switched-off users, held mails never sent twice, phone sign-in asks for a Continue tap, phone-only test alert, old Expo push code removed, job timers in the database) and the health-mail fix.
- API through the web server (live since 2026-12-04, web 00169-w2n): `apps/web/server.mjs` passes `/api/...` on to the API service (`API_ORIGIN`, set by `cloudbuild.yaml` from `_API_URL`), and the web is built with `_BROWSER_API_URL: ''`, so browsers and the phone app call pulse.econz.cloud only: no CORS permission check, and connections to the API are reused. The person's IP still reaches the API (X-Forwarded-For). To go back: build with `_BROWSER_API_URL` set to the API URL. Calling the API URL directly keeps working (Cloud Scheduler, smoke test).
- Phone tidy-up (live since 2026-12-04, web 00169-w2n), phones only (under 768px), desktop unchanged:
  - QuickChips with 3+ options becomes one drop-down (FilterBar.tsx).
  - Search and Filters share the first line of a filter bar (`.fm-wrap` order in mobile.css); "Clear all" is an X.
  - A FilterMenu that has sort carries `data-sortbar`, so a table's "Sort by" chip strip is hidden (the sort is in Filters).
  - NeuSelect shows its search box on phones only for lists over 8 options and never focuses it by itself (no keyboard popping up).
  - Calls hides its duplicate chips on phones (`.phone-hide`).
  - Stat tiles have a corner icon; the Home count cards sit three across.
  - The page banner has no icon tile; the scorecard month arrows and period share one row.
  - Timeline and Timesheet tables use three columns on phones (`data-phone-cols="3"`).
- Release 2026-12-07 (owner said "deploy"): api 00178-2gr, web 00171-grn; rollback api 00177-pln, web 00170-f4c; DB backup 1796622954062. Holds the phone realignment below. The same morning another session closed two slow-load reports in System health (data only, no code).
- Phone realignment (live since 2026-12-07, web 00171-grn), phones only, replaces parts of the tidy-up above:
  - Page banners are just their buttons (`.page-banner.m-plain`; `keepTitle` on PageHeader keeps the title). Number tiles are one compact row (`.stat-tile`, `.m-strip`, `.m-kpis`) without icons or explanation lines.
  - Notifications open as a small dropdown over a dimmed page (`.notif-panel`). Alerts banner is one line. The Filters button is an icon.
  - Dropdowns instead of chip rows or lists: role, holiday year, scorecard team style, employee period, "Clear" on Notifications.
  - Settings and Organisation sections are one row of tabs (`.m-tabs`); a task's next steps sit two to a row (`.step-grid.m-compact`).
- Second release 2026-12-07 (~12:55 IST, owner said "deploy all changes"): api 00179-bhg, web 00172-pvj; rollback api 00178-2gr, web 00171-grn; DB backup 1796627249912. Holds the second pass below. 557 tests and smoke passed.
- To see the phone layout on the laptop: run the read-only local API and vite, then open a 390px-wide Edge window with Playwright (`--force-device-scale-factor=1.1` so it fits the screen).
- Phone redesign, second pass (live since 2026-12-07, web 00172-pvj), phones only:
  - Table cards are a title line plus inline "label value" facts (`mobile.css`, "Tables become cards"). Self-explaining labels are hidden; `.m-log` (Access History) has none; `.m-brief` (Timeline, Timesheet) drops Department and Start. The old `data-phone-cols` is gone.
  - Home: open work first, short progress card, week and finished work below; 3 finished items with "Show all"; the Open Tasks tile is hidden (same number as the card). The alerts reminder shows on Home only.
  - All Tasks rows drop the status icon and department; call notes and notification text stop at two lines; scorecard sources sit side by side; Admin areas are two to a row without descriptions.
- Android-style redesign (2026-12-07, live). Owner chose: Android style, one floating + button with the AI icon at the top; approved Home, Tasks and Task page, then asked for every page. Home, Tasks and the task page have their own phone markup (`components/ui/Fab.tsx`, `PhoneTaskRow.tsx`). Every other page gets the look from shared rules at the end of `styles/mobile.css` ("Every page": no card boxes, underline tabs, one number strip, list rows, text buttons in rows) plus the class `m-extfab` on a page's "new ..." button and status tabs on the Board. A new page gets the look by using `neu-card`, `pill-tabs`/`seg`, `StatTile` and tables as usual. Desktop unchanged. At deploy: add an `updates.content.ts` entry.
- Phone follow-up (7 Dec, live): long admin rows show the name only and open on tap (`table.m-fold` or `data-fold` + `data-more`, handled in `lib/usePhoneTables.ts`); role members are plain rows; the doodle background stays on phones; the "Download Android app" card is hidden under 768px (computers only).
- Deletes (7 Dec, live): every DELETE request asks first, in `lib/confirmRules.ts` (add a rule only for better words). One yes covers one delete (`takeYes`). A removal sent any other way (clear notification, remove picture) must call `appConfirm` itself, before any on-screen change.
- Phone readability and alignment (8 Dec, live: api 00182-b8q / web 00175-kqz, rollback api 00181-gwv / web 00174-2lz, DB backup 1796713600213): doodle faded on phones (veil in `styles/mobile.css`, end of file); Timeline rows are a two-column grid (`m-timeline`); Home call line stacked (`WeekPlanner.tsx`); solid sticky tabs; full-width search boxes; person Timesheet score and day headers; Org tree arrows; Access History and on-hold reminder rows. Also: shared `m-grid` table class (two columns, label above value) on Archived Tasks and a person's "By task" tab; the week strip shows a small phone mark instead of "1 call" on phones; shorter search placeholders on Timesheet and Access History. Checked at 340px.
- Settings > Profile has a "Download Android app" button (`/downloads/Pulse.apk` in `apps/web/public/downloads/`); copy each new release APK there before the web deploy.
- Not verified: real phone, the full Google sign-in (the hand-back itself was tested on the emulator with a fake token), push delivery on a real phone, how smooth the animations feel, iPhone.
- Release 2026-12-08 (~11:45 IST, owner said "check everything and deploy"): api 00181-gwv, web 00174-2lz; rollback api 00180-gc5, web 00173-9dz; DB backup 1796709642892. Holds the desktop layout pass, quicker page movement, and the other chat's alert fix (no browser push while Pulse is closed, no double alerts) and Scorecard empty-date crash fix. 557 tests and smoke passed, no errors. Alerts not tried in a real browser.
- Release 2026-12-14 (~10:45 IST, owner said "deploy both" plus the other session's changes): api 00185-dfk, web 00178-77x; rollback api 00184-7w8, web 00177-n8z; DB backup "pre-deploy 2026-12-14". Holds: calls scored by length only (once-per-customer rule removed, past months change); Monday week mail and on-hold reminder mails stopped, on-hold lists removed from both morning digests; new email layout (other session). 557 tests, smoke passed, no errors. Mails not checked in a real inbox.
- Release 2026-12-24 (evening, owner said "deploy it" after the full audit, report kept on the owner's computer): api 00197-2lr, web 00189-cw2. NO database backup was taken. Rolling the CODE back to api 00195 / web 00188 is NOT safe: migrations 20261224100000 and 20261224110000 dropped columns/tables (users.push_token, sessions_valid_after, backdate_requests, recurring columns, task dependencies) that the old code still reads. Holds: time rounding, half-day cap, India time fixed, claim-first approvals, stop-clocks on deactivate, PROXY_SECRET (secret taskapp-proxy-secret on API and web), Node 22 images, upgrades (Nest 11, zod 4, firebase 13, firebase-admin 14, react-router 7, nodemailer 11), HSTS, max 3 API instances. The first API build (00196) failed to start because the Nest packages sit in apps/api/node_modules; the Dockerfile now copies that folder. Smoke passed, no errors, spoofed sign-in addresses get 429 after 20.
- Release 2026-12-24 (later, owner said finish the audit): api 00195, web 00188 (check `gcloud run services list`); rollback api 00194-88d, web 00187-vgf. Reports: Time tracked now reads hours from ScorecardsService.workedHours (day-based work was missing), throughput day is the organisation day, dashboard over-budget uses minutesAgainstPlan like TaskStatsService. By design, the scorecard hours column still shares an 8 hour day between parallel tasks while marks do not.
- Release 2026-12-24 (owner said deploy): api 00194-88d, web 00187-vgf; rollback api 00192-4lx, web 00185-cjh. Daily marks are now per task: 5 x hours/8, x75% when another task runs the same day (no more sum-then-split; a part day today pays only the hours passed). Scorecard rows always add up to the marks (tasks that earned marks but had no row now get one; overtime-only rows no longer show 0 days); the old 'planned too long' flag is gone. Audit script idea: run getUserScorecard for every employee and month and check items sum = tasks, total = tasks + calls, score 0 to 100, no adjustments.
- Release 2026-12-23 (evening, owner said fix everything pending and deploy): api 00192-4lx, web 00184-vkc (later web 00185 on 24 Dec: review queue checks every 60s instead of 30s); rollback api 00191-smd, web 00183-2hj. Holds the DAILY MARKS RULE (docs/12 section 0; `daily-marks.ts`; counted from 1 Oct 2026; 5 marks a day, 75% each when tasks run in parallel, cap 20, overtime above, no finishing/late/priority marks, calls as before) and the fix that every running task is paid its own day (`active` hours in task-credit.ts, found while checking one person's scores). Old scorecard tests rewritten (576 pass), assistant text and updates entry added. Smoke test passed.
- Release 2026-12-23 (~16:00 IST, owner said deploy everything except his UI session, which lives in the untracked `design/` folder, skipped by `.gcloudignore`): api 00191-smd, web 00183-2hj; rollback api 00190-kjp, web 00182-wg2; DB backup 'before deleting Drawing and BOM Reader, 23 Dec'. Adds `past_hours` (an hours-a-day task or subtask starting on a past day needs the hours of each past working day, `plannedDayList` in shared-types, boxes in NewTaskForm and SubtaskForm), database-full (P2037) as 503 + Retry-After with one report name, and housekeeping that closes short slow or full-database bursts. Same day, owner-named data edits: hard-deleted one named task with its notifications; created the owner's subtask 'Discovery Questionnaire Builder agent' under Demo AI Agents (In Progress, created 10:30 IST). The permanent `user_activity` history still mentions the deleted task (the database refuses changes to it). The daily scoring rule (`apps/api/src/scorecards/daily-marks.ts`, hooked in `scorecards.service.ts` before the call/task totals) is built locally and NOT live yet.
- Release 2026-12-22 (~12:35 IST, owner said "deploy everything", no backup by owner's choice): api 00190-kjp, web 00182-wg2; rollback api 00189-4wz, web 00181-gnd (DB backup "before 22 Dec deploy" is from the earlier release today). Adds main task hours = own + subtasks' on task page and in list rows for finished main tasks (not timesheets, which list subtasks on their own rows), and the other session's menus/date picker/search lists fitting small windows. 566 tests, smoke passed, no errors.
- Release 2026-12-22 (~12:00 IST, owner said "yes deploy it"): api 00189-4wz, web 00181-gnd; rollback api 00187-5tm, web 00180-njj; DB backup "before 22 Dec deploy". Holds: System health mail sends a problem once (first day), then only new items; half day greys out End date with a hint; a main task's hours used include its subtasks' hours (task page); also the other session's phone-app sign-in changes. Leave check: owner's 15-17 Dec leave was recounted at save, scorecards read leave live. Jithin's bug report left open (owner to say). Main-task hours in LIST rows still not rolled up. 566 tests, smoke passed, no errors.
- Release 2026-12-14 (~17:10 IST, owner said "build the one-tap version and deploy it for me to test manually"): api 00187-5tm, web 00180-njj; rollback api 00186-5rh, web 00179-xgz; DB backup 1797247175427. One-tap phone app sign-in ("Continue as <name>", docs/16 section on browser sign-in). Not tried on a real phone. Not on GitHub yet (93094d5 is the release before).
- Release 2026-12-14 (~13:05 IST, owner said "yes deploy it"): api 00186-5rh, web 00179-xgz; rollback api 00185-dfk, web 00178-77x; DB backup "before 14 Dec calendar and numbers release". Holds: Home week colours (blue worked, orange held by the 6:30 PM / 3 hour rule, nothing on off days), "Paused" on held day-based tasks, this week ends Sunday, one Resume work button, held end date on task page and Timeline, loading dots on Timesheet/Timeline tiles, leaderboard places, clean-month badge count. 563 tests, smoke passed, no errors.
- Release 2026-12-10 (~16:50 IST, owner said "deploy"): api 00184-7w8, web 00177-n8z; rollback api 00183-58k, web 00176-zj6; DB backup taken just before (Cloud SQL backup, description "pre-deploy 2026-12-10"). Holds: Projects scoring style removed (GCP-Tech task = project); only GCP-Tech and Pre-sales are scored, every other department logs tasks with no scoring/marks until an admin picks a style in Admin > Scoring rules (Sales/Support no longer scored by default); desktop alerts only from the open page, no doubles. 558 tests, smoke passed, no errors. Not seen in a browser.
- Release 2026-12-10 (~11:00 IST, owner said "check all the things made in every session and deploy"): api 00183-58k, web 00176-zj6; rollback api 00182-b8q, web 00175-kqz; DB backup 1796879814228. Holds the owner-cell hover note, one "Change my dates" menu option (Ask your manager link inside; Ask for more time kept only where dates cannot be edited), Home recently finished up to 6. 557 tests, phone check and smoke passed, no errors. Scorecard crash issue closed in System health (data write, that one record, owner named it). Not seen in a browser.
