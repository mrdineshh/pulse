ALTER TABLE "tasks" ADD COLUMN "held_days" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "tasks" ADD COLUMN "last_review_submitted_at" TIMESTAMP(3);
ALTER TABLE "task_collaborators" ADD COLUMN "estimate_unit" TEXT;
ALTER TABLE "task_collaborators" ADD COLUMN "estimate_value" DOUBLE PRECISION;
ALTER TABLE "subtask_change_requests" ADD COLUMN "proposed_unit" TEXT;
ALTER TABLE "subtask_change_requests" ADD COLUMN "proposed_hours" DOUBLE PRECISION;

CREATE TABLE "task_date_notes" (
  "id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "from_date" DATE,
  "to_date" DATE,
  "days" INTEGER NOT NULL DEFAULT 0,
  "reason" TEXT NOT NULL,
  "actor_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_date_notes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_date_notes_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "task_date_notes_task_id_created_at_idx" ON "task_date_notes"("task_id", "created_at");

-- When each task was last sent for review (so lateness is judged on that day for work that waited for approval).
UPDATE "tasks" t SET "last_review_submitted_at" = x.at
  FROM (
    SELECT a."task_id", MAX(a."created_at") AS at
      FROM "activity_log_entries" a
      JOIN "workflow_statuses" s ON s."id" = a."metadata"->>'to'
     WHERE a."action" = 'status_changed' AND s."is_review_status" = true
     GROUP BY a."task_id"
  ) x
 WHERE x."task_id" = t."id";

-- New features must never hold back anybody's marks: everything that is still waiting for an approval nobody knew about gets its marks now.
UPDATE "tasks" SET "marks_status" = 'approved', "marks_decided_at" = NOW(), "marks_decision_note" = 'Marks given to every task that was waiting when the new rules started'
 WHERE "marks_status" = 'pending';

-- People who already handed a shared task over keep the type (days or hours per day) their part had.
UPDATE "task_collaborators" c SET "estimate_unit" = t."estimate_unit"::text, "estimate_value" = t."estimate_value"
  FROM "tasks" t
 WHERE t."id" = c."task_id" AND c."finished_at" IS NOT NULL AND c."estimate_unit" IS NULL AND t."estimate_unit" IS NOT NULL;
