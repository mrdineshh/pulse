-- Marks approval: finished-without-work and past-dated tasks wait for a manager's decision.
ALTER TABLE "tasks"
  ADD COLUMN "marks_status" TEXT,
  ADD COLUMN "marks_pending_reason" TEXT,
  ADD COLUMN "marks_requested_at" TIMESTAMP(3),
  ADD COLUMN "marks_awarded" DOUBLE PRECISION,
  ADD COLUMN "marks_credit_date" DATE,
  ADD COLUMN "marks_decided_by_id" TEXT,
  ADD COLUMN "marks_decided_at" TIMESTAMP(3),
  ADD COLUMN "marks_decision_note" TEXT;

-- Everything finished before this change keeps (and now gets) its marks: approved with the normal calculation.
UPDATE "tasks" t
   SET "marks_status" = 'approved',
       "marks_decided_at" = NOW(),
       "marks_decision_note" = 'Existing task: marks assigned automatically when approval was introduced'
  FROM "workflow_statuses" s
 WHERE t."status_id" = s."id" AND s."category" = 'done' AND t."marks_status" IS NULL;

CREATE TABLE "request_reminders" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "target_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "request_reminders_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "request_reminders_kind_target_id_created_at_idx" ON "request_reminders"("kind", "target_id", "created_at");
