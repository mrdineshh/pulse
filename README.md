# Pulse

Task, call and scoring app for econz.net. Live at https://pulse.econz.cloud.

## Stack

- **API:** NestJS, TypeScript, Prisma, PostgreSQL: `apps/api`
- **Web (also the phone layout):** Vite, React, TypeScript, Tailwind: `apps/web`
- **Phone app:** Capacitor shell that loads the live site: `mobile`
- **Shared:** `packages/shared-types`, `packages/api-client`
- **Infrastructure:** Terraform in `infra/` (written, not used; production was set up by hand)

## Local development

Needs Node 22+ and PostgreSQL.

```bash
npm install
cd apps/api
cp .env.example .env
npx prisma migrate dev
npx prisma db seed        # creates only the Admin account
npm run dev
npm run dev --workspace=@taskapp/web   # second terminal
```

Locally, the "dev sign-in (mock)" field on the login page accepts a seeded e-mail. Production refuses to start with it.

## Documents

| File | About |
|---|---|
| [Pulse-Pending-Work.pdf](Pulse-Pending-Work.pdf) | What is left to do, with follow-ups |
| [docs/11-OPERATIONS.md](docs/11-OPERATIONS.md) | Deploying, secrets, jobs, backups |
| [docs/12-SCORING-RULES.md](docs/12-SCORING-RULES.md) | Marks and scores |
| [docs/13-DATE-AND-COUNTING-RULES.md](docs/13-DATE-AND-COUNTING-RULES.md) | Dates and time counting |
| [docs/14-ROLES.md](docs/14-ROLES.md) | Roles and permissions |
| [docs/15-SHARED-WORK.md](docs/15-SHARED-WORK.md) | Tasks shared by several people |
| [docs/16-MOBILE-APP.md](docs/16-MOBILE-APP.md) | Phone app |
