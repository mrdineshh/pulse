-- "I attended this call outside working hours": a request a manager approves or declines.
CREATE TABLE "call_overtime_requests" (
    "id" TEXT NOT NULL,
    "call_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "proof" TEXT NOT NULL DEFAULT '',
    "status" "TaskActionRequestStatus" NOT NULL DEFAULT 'pending',
    "reviewer_id" TEXT,
    "reviewer_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "call_overtime_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "call_overtime_requests_call_id_status_idx" ON "call_overtime_requests"("call_id", "status");
CREATE INDEX "call_overtime_requests_user_id_idx" ON "call_overtime_requests"("user_id");
CREATE INDEX "call_overtime_requests_status_idx" ON "call_overtime_requests"("status");

ALTER TABLE "call_overtime_requests" ADD CONSTRAINT "call_overtime_requests_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "customer_calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
