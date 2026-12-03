-- Indexes for the hot paths added/used by this release (task lists, timer sweeps, timesheets,
-- notification bell, activity feed). All IF NOT EXISTS so the migration is safe to re-run.
CREATE INDEX IF NOT EXISTS "tasks_deleted_at_idx" ON "tasks"("deleted_at");
CREATE INDEX IF NOT EXISTS "tasks_created_by_id_idx" ON "tasks"("created_by_id");
CREATE INDEX IF NOT EXISTS "tasks_timer_started_at_idx" ON "tasks"("timer_started_at");
CREATE INDEX IF NOT EXISTS "time_logs_task_id_logged_at_idx" ON "time_logs"("task_id", "logged_at");
CREATE INDEX IF NOT EXISTS "time_logs_user_id_idx" ON "time_logs"("user_id");
CREATE INDEX IF NOT EXISTS "notifications_user_id_channel_created_at_idx" ON "notifications"("user_id", "channel", "created_at");
CREATE INDEX IF NOT EXISTS "activity_log_entries_task_id_created_at_idx" ON "activity_log_entries"("task_id", "created_at");
CREATE INDEX IF NOT EXISTS "activity_log_entries_action_idx" ON "activity_log_entries"("action");
CREATE INDEX IF NOT EXISTS "task_comments_task_id_idx" ON "task_comments"("task_id");
CREATE INDEX IF NOT EXISTS "task_attachments_task_id_idx" ON "task_attachments"("task_id");
