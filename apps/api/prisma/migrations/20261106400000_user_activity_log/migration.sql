-- Everything people do in Pulse, with the exact time (clicks, pages, changes sent to the server, sign-ins).
CREATE TABLE "user_activity" (
  "id" TEXT NOT NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "user_id" TEXT,
  "user_name" TEXT,
  "kind" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "path" TEXT,
  "target" TEXT,
  "method" TEXT,
  "status" INTEGER,
  "duration_ms" INTEGER,
  "detail" JSONB,
  "ip" TEXT,
  "user_agent" TEXT,
  "session_id" TEXT,
  CONSTRAINT "user_activity_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "user_activity_occurred_at_idx" ON "user_activity"("occurred_at");
CREATE INDEX "user_activity_user_id_occurred_at_idx" ON "user_activity"("user_id", "occurred_at");
CREATE INDEX "user_activity_kind_occurred_at_idx" ON "user_activity"("kind", "occurred_at");

-- A main task whose history was never written (it was created outside the app) gets its "created" entry, so its log is never blank.
INSERT INTO "activity_log_entries" ("id", "task_id", "actor_id", "action", "metadata", "created_at")
SELECT gen_random_uuid()::text, t."id", t."created_by_id", 'created', '{"backfilled": true}'::jsonb, t."created_at"
FROM "tasks" t
WHERE t."deleted_at" IS NULL AND NOT EXISTS (SELECT 1 FROM "activity_log_entries" a WHERE a."task_id" = t."id");
