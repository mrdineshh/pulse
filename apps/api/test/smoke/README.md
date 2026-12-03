# API smoke tests

End-to-end checks of the rules that matter most (task scheduling edits, review gate, timers and the daily
cap, pagination, scoping between departments/roles, notifications, deactivation, recurrence, approvals,
custom fields, reports). They hit a running API over HTTP.

**Run them only against a throwaway database** — they create users and tasks, and `api-smoke-jobs.js`
refuses to start unless `DATABASE_URL` points at localhost.

```bash
docker compose up -d                               # Postgres from apps/api/docker-compose.yml
export DATABASE_URL=postgresql://taskapp:taskapp@localhost:5432/taskapp_dev?schema=public
npx prisma migrate deploy && npx ts-node prisma/seed.ts
AUTH_PROVIDERS=dev ALLOWED_EMAIL_DOMAIN=econz.net RUN_INLINE_JOBS=false JOBS_TOKEN=local-jobs-token \
  JWT_ACCESS_SECRET=local-access-secret-0123456789abcdef JWT_REFRESH_SECRET=local-refresh-secret-0123456789abcd \
  PORT=3100 node dist/src/main.js &
node test/smoke/api-smoke.js
node test/smoke/api-smoke-jobs.js
```
