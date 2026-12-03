-- A task entered after its own end date (dates already in the past) goes to review, and someone above the assignee approves it.
ALTER TABLE "tasks" ADD COLUMN "requires_approval_to_finish" BOOLEAN NOT NULL DEFAULT false;
