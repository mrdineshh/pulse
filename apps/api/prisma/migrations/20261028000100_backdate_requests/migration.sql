-- CreateTable
CREATE TABLE "backdate_requests" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "requester_id" TEXT NOT NULL,
    "department_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "oldest_date" DATE NOT NULL,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewer_id" TEXT,
    "reviewer_note" TEXT,
    "created_entity_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "backdate_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "backdate_requests_status_idx" ON "backdate_requests"("status");

-- CreateIndex
CREATE INDEX "backdate_requests_requester_id_idx" ON "backdate_requests"("requester_id");

-- AddForeignKey
ALTER TABLE "backdate_requests" ADD CONSTRAINT "backdate_requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backdate_requests" ADD CONSTRAINT "backdate_requests_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
