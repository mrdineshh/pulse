-- 2026-12-24 audit clean-up: things nothing reads or writes any more, and indexes for columns that are joined often.
-- Owner decisions: past-entry requests table dropped (the 14-day rules replaced it), recurring tasks are not planned,
-- task dependencies were removed from the app earlier (0 rows).

DROP TABLE IF EXISTS "backdate_requests";
DROP TABLE IF EXISTS "task_dependencies";
DROP TYPE IF EXISTS "TaskDependencyType";

ALTER TABLE "tasks" DROP COLUMN IF EXISTS "is_recurring";
ALTER TABLE "tasks" DROP COLUMN IF EXISTS "recurrence_rule";
ALTER TABLE "tasks" DROP COLUMN IF EXISTS "recurrence_index";
ALTER TABLE "tasks" DROP COLUMN IF EXISTS "recurrence_parent_id";
ALTER TABLE "tasks" DROP COLUMN IF EXISTS "requires_approval_to_finish";
ALTER TABLE "users" DROP COLUMN IF EXISTS "push_token";

CREATE INDEX IF NOT EXISTS "users_manager_id_idx" ON "users"("manager_id");
CREATE INDEX IF NOT EXISTS "users_primary_department_id_idx" ON "users"("primary_department_id");
CREATE INDEX IF NOT EXISTS "activity_log_entries_actor_id_idx" ON "activity_log_entries"("actor_id");
CREATE INDEX IF NOT EXISTS "task_comments_author_id_idx" ON "task_comments"("author_id");
CREATE INDEX IF NOT EXISTS "tasks_priority_id_idx" ON "tasks"("priority_id");
