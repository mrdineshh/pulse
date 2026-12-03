-- CreateEnum
CREATE TYPE "CallChangeRequestStatus" AS ENUM ('pending', 'approved', 'rejected');

-- CreateTable
CREATE TABLE "customer_calls" (
    "id" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "call_date" DATE NOT NULL,
    "duration_minutes" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "department_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "details_pending" BOOLEAN NOT NULL DEFAULT false,
    "converted_from_task_id" TEXT,
    "converted_from_task_title" TEXT,
    "converted_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_change_requests" (
    "id" TEXT NOT NULL,
    "call_id" TEXT NOT NULL,
    "requester_id" TEXT NOT NULL,
    "reviewer_id" TEXT,
    "status" "CallChangeRequestStatus" NOT NULL DEFAULT 'pending',
    "proposed" JSONB NOT NULL,
    "reason" TEXT,
    "reviewer_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "call_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_calls_owner_id_call_date_idx" ON "customer_calls"("owner_id", "call_date");

-- CreateIndex
CREATE INDEX "customer_calls_department_id_call_date_idx" ON "customer_calls"("department_id", "call_date");

-- CreateIndex
CREATE INDEX "customer_calls_details_pending_idx" ON "customer_calls"("details_pending");

-- CreateIndex
CREATE INDEX "call_change_requests_call_id_idx" ON "call_change_requests"("call_id");

-- CreateIndex
CREATE INDEX "call_change_requests_status_idx" ON "call_change_requests"("status");

-- AddForeignKey
ALTER TABLE "customer_calls" ADD CONSTRAINT "customer_calls_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_calls" ADD CONSTRAINT "customer_calls_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_calls" ADD CONSTRAINT "customer_calls_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_change_requests" ADD CONSTRAINT "call_change_requests_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "customer_calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_change_requests" ADD CONSTRAINT "call_change_requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_change_requests" ADD CONSTRAINT "call_change_requests_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
