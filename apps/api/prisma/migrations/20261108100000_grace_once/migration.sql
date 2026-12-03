-- The day of grace after an end date is given once per task. A task whose end date was reset after it was reached (reopened, sent back,
-- handed to a new owner) has already had it.
ALTER TABLE "tasks" ADD COLUMN "grace_days" INTEGER NOT NULL DEFAULT 1;
UPDATE "tasks" t SET "grace_days" = 0
WHERE EXISTS (SELECT 1 FROM "task_date_notes" n WHERE n."task_id" = t."id" AND n."kind" IN ('reopened', 'sent_back', 'reassigned'));
