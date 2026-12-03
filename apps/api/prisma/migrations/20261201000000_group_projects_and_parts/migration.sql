-- Group projects (several people, one task, one status) and collaborators with their own days (1 Dec 2026).
ALTER TYPE "CollaboratorStatus" ADD VALUE IF NOT EXISTS 'left';

ALTER TABLE "tasks" ADD COLUMN "work_mode" TEXT;

ALTER TABLE "task_collaborators"
  ADD COLUMN "joined_on" DATE,
  ADD COLUMN "left_on" DATE,
  ADD COLUMN "past_spans" JSONB,
  ADD COLUMN "timer_started_at" TIMESTAMP(3),
  ADD COLUMN "part_estimate" DOUBLE PRECISION;

CREATE INDEX "task_collaborators_timer_started_at_idx" ON "task_collaborators"("timer_started_at");
