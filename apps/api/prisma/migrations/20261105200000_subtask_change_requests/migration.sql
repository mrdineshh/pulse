CREATE TABLE "subtask_change_requests" (
  "id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "requester_id" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "proposed_start_date" DATE,
  "proposed_due_date" DATE,
  "proposed_assignee_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "reviewer_id" TEXT,
  "reviewer_note" TEXT,
  "decided_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subtask_change_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "subtask_change_requests_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "subtask_change_requests_status_created_at_idx" ON "subtask_change_requests"("status", "created_at");
CREATE INDEX "subtask_change_requests_task_id_idx" ON "subtask_change_requests"("task_id");
