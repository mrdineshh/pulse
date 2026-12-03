-- Reminder log: remembers which mandatory reminder went to whom, so nobody is reminded of the same thing every minute.
CREATE TABLE "reminder_log" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_key" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reminder_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reminder_log_kind_subject_key_user_id_idx" ON "reminder_log"("kind", "subject_key", "user_id");
CREATE INDEX "reminder_log_sent_at_idx" ON "reminder_log"("sent_at");

-- Sessions: a token issued before this moment is no longer valid (signs the person out everywhere).
ALTER TABLE "users" ADD COLUMN "sessions_valid_after" TIMESTAMP(3);

-- First-sign-in set-up: people who used Pulse before get the shorter set-up (alerts and the overview, no department
-- question); brand new people get all of it. Everyone is asked once, and never again once they have finished.
ALTER TABLE "users" ADD COLUMN "onboarding_kind" TEXT NOT NULL DEFAULT 'full';
UPDATE "users" SET "onboarded_at" = NULL, "onboarding_kind" = 'existing' WHERE "last_login_at" IS NOT NULL;

-- Subtasks are now just a start and an end date, counted in days, and are not timed.
UPDATE "tasks" t
SET "estimate_unit" = 'days',
    "estimate_value" = GREATEST(1, ROUND(EXTRACT(EPOCH FROM (COALESCE(t."due_date", t."start_date") - COALESCE(t."start_date", t."due_date"))) / 86400) + 1),
    "estimate_submitted_at" = COALESCE(t."estimate_submitted_at", NOW())
FROM "tasks" p
WHERE t."parent_task_id" = p."id" AND p."is_group" = false AND t."deleted_at" IS NULL;
