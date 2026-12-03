-- A manager can approve a subtask date change with or without the extra bonus the longer dates would earn.
ALTER TABLE "tasks" ADD COLUMN "subtask_bonus_cap" DOUBLE PRECISION;
ALTER TABLE "subtask_change_requests" ADD COLUMN "bonus_decision" VARCHAR(10);
