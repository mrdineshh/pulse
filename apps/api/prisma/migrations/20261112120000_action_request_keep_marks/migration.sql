-- The person asking to archive or delete a task says whether the marks for the work already done should stay.
ALTER TABLE "task_action_requests" ADD COLUMN "keep_marks" BOOLEAN NOT NULL DEFAULT false;
