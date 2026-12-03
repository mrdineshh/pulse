ALTER TABLE "tasks" ADD COLUMN "assigned_by_higher" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "whats_new_seen" TEXT;

CREATE TABLE "kudos" (
  "id" TEXT NOT NULL,
  "from_id" TEXT NOT NULL,
  "to_id" TEXT NOT NULL,
  "task_id" TEXT,
  "message" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "kudos_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "kudos_to_id_created_at_idx" ON "kudos"("to_id", "created_at");
CREATE INDEX "kudos_from_id_created_at_idx" ON "kudos"("from_id", "created_at");

-- Tasks that a manager or higher already gave to somebody else count as "given by a higher role", so the priority marks apply to past work too.
UPDATE "tasks" t SET "assigned_by_higher" = true
WHERE t."deleted_at" IS NULL AND t."assignee_id" IS NOT NULL AND t."created_by_id" <> t."assignee_id"
  AND EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id" WHERE ur."user_id" = t."created_by_id" AND r."name" IN ('Admin', 'Management', 'Head', 'Manager'));
