-- A role can be held per department.
DROP INDEX IF EXISTS "user_roles_user_id_role_id_key";
CREATE UNIQUE INDEX "user_roles_user_id_role_id_department_override_key" ON "user_roles"("user_id", "role_id", "department_override");

-- A person can head more than one department.
DROP INDEX IF EXISTS "departments_head_user_id_key";

-- Per-user access: permission overrides and suspension.
ALTER TABLE "users" ADD COLUMN "access_suspended_at" TIMESTAMP(3), ADD COLUMN "access_suspended_until" TIMESTAMP(3), ADD COLUMN "access_suspended_reason" TEXT;
CREATE TABLE "user_permission_overrides" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "permission_key" TEXT NOT NULL,
  "effect" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_permission_overrides_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_permission_overrides_user_id_permission_key_key" ON "user_permission_overrides"("user_id", "permission_key");
ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- On Hold: since when, waiting on whom, reminders, and the SLA time already paused.
ALTER TABLE "tasks" ADD COLUMN "on_hold_since" TIMESTAMP(3), ADD COLUMN "on_hold_waiting_on" TEXT, ADD COLUMN "on_hold_reminded_at" TIMESTAMP(3), ADD COLUMN "sla_hold_minutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "organization_settings" ADD COLUMN "on_hold_reminder_days" INTEGER NOT NULL DEFAULT 3;
-- Tasks already on hold start their hold clock now.
UPDATE "tasks" SET "on_hold_since" = CURRENT_TIMESTAMP WHERE "on_hold_reason_id" IS NOT NULL AND "deleted_at" IS NULL;
