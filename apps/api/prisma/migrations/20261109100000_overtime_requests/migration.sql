-- "I worked overtime" requests: a person asks their manager to count work done outside working hours, with a description and proof.
CREATE TABLE "overtime_requests" (
    "id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "day" VARCHAR(10) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "proof" TEXT NOT NULL,
    "status" "TaskActionRequestStatus" NOT NULL DEFAULT 'pending',
    "reviewer_id" TEXT,
    "reviewer_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "overtime_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "overtime_requests_task_id_status_idx" ON "overtime_requests"("task_id", "status");
CREATE INDEX "overtime_requests_user_id_day_idx" ON "overtime_requests"("user_id", "day");
CREATE INDEX "overtime_requests_status_idx" ON "overtime_requests"("status");

ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
