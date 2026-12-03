-- Leave: people tell their team they will be away; scoring is paused for those days.
CREATE TABLE "user_leaves" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_leaves_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "user_leaves_user_id_from_date_idx" ON "user_leaves"("user_id", "from_date");

-- A task deleted by a higher role can keep the marks for the work already done.
ALTER TABLE "tasks" ADD COLUMN "deleted_keeps_marks" BOOLEAN NOT NULL DEFAULT false;
