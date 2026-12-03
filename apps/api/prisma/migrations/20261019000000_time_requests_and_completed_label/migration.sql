-- Employees request time instead of editing their own log; reviewers approve/reject.
CREATE TABLE IF NOT EXISTS "task_time_requests" (
    "id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "requester_id" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "logged_at" TIMESTAMP(3) NOT NULL,
    "status" "TaskActionRequestStatus" NOT NULL DEFAULT 'pending',
    "reviewer_id" TEXT,
    "reviewer_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),
    CONSTRAINT "task_time_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "task_time_requests_task_id_idx" ON "task_time_requests"("task_id");
CREATE INDEX IF NOT EXISTS "task_time_requests_requester_id_idx" ON "task_time_requests"("requester_id");
CREATE INDEX IF NOT EXISTS "task_time_requests_status_idx" ON "task_time_requests"("status");
ALTER TABLE "task_time_requests" ADD CONSTRAINT "task_time_requests_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_time_requests" ADD CONSTRAINT "task_time_requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_time_requests" ADD CONSTRAINT "task_time_requests_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One word for a finished task everywhere: the standard "Done" status is now labelled "Completed"
-- (same status, same key — only the display label of statuses still carrying the stock name changes).
UPDATE "workflow_statuses" SET "label" = 'Completed' WHERE "key" = 'done' AND "label" = 'Done';
