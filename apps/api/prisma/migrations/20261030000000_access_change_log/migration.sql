-- CreateTable
CREATE TABLE "access_change_log" (
    "id" TEXT NOT NULL,
    "actor_id" TEXT,
    "actor_name" TEXT,
    "target_id" TEXT NOT NULL,
    "target_name" TEXT,
    "action" TEXT NOT NULL,
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_change_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "access_change_log_target_id_idx" ON "access_change_log"("target_id");

-- CreateIndex
CREATE INDEX "access_change_log_created_at_idx" ON "access_change_log"("created_at");
