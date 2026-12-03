-- 1. Every subtask has an owner. A subtask left without one (task #33, "Building the app to a working prototype") is given to the owner of
--    its main task, and the change is written in its history.
WITH fixed AS (
  UPDATE "tasks" t
  SET "assignee_id" = COALESCE(p."assignee_id", t."created_by_id")
  FROM "tasks" p
  WHERE t."parent_task_id" = p."id" AND t."assignee_id" IS NULL
  RETURNING t."id" AS task_id, t."assignee_id" AS owner_id
)
INSERT INTO "activity_log_entries" ("id", "task_id", "actor_id", "action", "metadata", "created_at")
SELECT gen_random_uuid()::text, f.task_id, (SELECT "id" FROM "users" WHERE lower("email") = 'sujeeth.k@econz.net'), 'reassigned',
       jsonb_build_object('from', NULL::text, 'to', f.owner_id, 'note', 'Every subtask needs an owner: given to the owner of its main task'), now()
FROM fixed f;

-- ...and it can never happen again: the database itself refuses a subtask without an owner.
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_subtask_has_owner" CHECK ("parent_task_id" IS NULL OR "assignee_id" IS NOT NULL);

-- 2. The permanent history. Everything that was recorded about people's work so far is copied into the activity log the admin reads.
--    (Clicks and pages were not recorded before today, so they cannot be recovered; everything else is.)
-- 2a. every task event (created, started, finished, edited, commented, time logged, reassigned, reminders ...)
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, a."created_at", a."actor_id", u."full_name", 'history', a."action",
       CASE WHEN a."task_id" IS NULL THEN NULL ELSE '/tasks/' || a."task_id" END,
       CASE WHEN t."id" IS NULL THEN NULL ELSE '#' || t."task_number" || ' ' || t."title" END,
       a."metadata"
FROM "activity_log_entries" a
LEFT JOIN "users" u ON u."id" = a."actor_id"
LEFT JOIN "tasks" t ON t."id" = a."task_id";

-- 2b. customer calls that were logged
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, c."created_at", COALESCE(c."created_by_id", c."owner_id"), u."full_name", 'history', 'call_logged',
       '/tasks?view=calls&call=' || c."id", c."customer_name",
       jsonb_build_object('call_date', c."call_date", 'minutes', c."duration_minutes", 'converted_from_task', c."converted_from_task_title")
FROM "customer_calls" c LEFT JOIN "users" u ON u."id" = COALESCE(c."created_by_id", c."owner_id");

-- 2c. requests, and the decisions on them
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."created_at", r."requester_id", u."full_name", 'history', 'request_backdate', NULL, r."kind", jsonb_build_object('oldest_date', r."oldest_date", 'status', r."status")
FROM "backdate_requests" r LEFT JOIN "users" u ON u."id" = r."requester_id";
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."decided_at", r."reviewer_id", u."full_name", 'history', 'decision_backdate', NULL, r."kind", jsonb_build_object('decision', r."status", 'note', r."reviewer_note")
FROM "backdate_requests" r LEFT JOIN "users" u ON u."id" = r."reviewer_id" WHERE r."decided_at" IS NOT NULL;

INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."created_at", r."requester_id", u."full_name", 'history', 'request_time', '/tasks/' || r."task_id", '#' || t."task_number" || ' ' || t."title", jsonb_build_object('note', r."note", 'status', r."status")
FROM "task_time_requests" r LEFT JOIN "users" u ON u."id" = r."requester_id" LEFT JOIN "tasks" t ON t."id" = r."task_id";
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."decided_at", r."reviewer_id", u."full_name", 'history', 'decision_time', '/tasks/' || r."task_id", '#' || t."task_number" || ' ' || t."title", jsonb_build_object('decision', r."status", 'note', r."reviewer_note")
FROM "task_time_requests" r LEFT JOIN "users" u ON u."id" = r."reviewer_id" LEFT JOIN "tasks" t ON t."id" = r."task_id" WHERE r."decided_at" IS NOT NULL;

INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."created_at", r."requester_id", u."full_name", 'history', 'request_' || r."action_type", '/tasks/' || r."task_id", '#' || t."task_number" || ' ' || t."title", jsonb_build_object('status', r."status")
FROM "task_action_requests" r LEFT JOIN "users" u ON u."id" = r."requester_id" LEFT JOIN "tasks" t ON t."id" = r."task_id";
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."decided_at", r."reviewer_id", u."full_name", 'history', 'decision_' || r."action_type", '/tasks/' || r."task_id", '#' || t."task_number" || ' ' || t."title", jsonb_build_object('decision', r."status", 'note', r."reviewer_note")
FROM "task_action_requests" r LEFT JOIN "users" u ON u."id" = r."reviewer_id" LEFT JOIN "tasks" t ON t."id" = r."task_id" WHERE r."decided_at" IS NOT NULL;

INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."created_at", r."requester_id", u."full_name", 'history', 'request_subtask_change', '/tasks/' || r."task_id", '#' || t."task_number" || ' ' || t."title", jsonb_build_object('note', r."note", 'status', r."status")
FROM "subtask_change_requests" r LEFT JOIN "users" u ON u."id" = r."requester_id" LEFT JOIN "tasks" t ON t."id" = r."task_id";
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."decided_at", r."reviewer_id", u."full_name", 'history', 'decision_subtask_change', '/tasks/' || r."task_id", '#' || t."task_number" || ' ' || t."title", jsonb_build_object('decision', r."status", 'note', r."reviewer_note")
FROM "subtask_change_requests" r LEFT JOIN "users" u ON u."id" = r."reviewer_id" LEFT JOIN "tasks" t ON t."id" = r."task_id" WHERE r."decided_at" IS NOT NULL;

INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."created_at", r."requester_id", u."full_name", 'history', 'request_call_change', '/tasks?view=calls&call=' || r."call_id", c."customer_name", jsonb_build_object('status', r."status")
FROM "call_change_requests" r LEFT JOIN "users" u ON u."id" = r."requester_id" LEFT JOIN "customer_calls" c ON c."id" = r."call_id";
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."decided_at", r."reviewer_id", u."full_name", 'history', 'decision_call_change', '/tasks?view=calls&call=' || r."call_id", c."customer_name", jsonb_build_object('decision', r."status", 'note', r."reviewer_note")
FROM "call_change_requests" r LEFT JOIN "users" u ON u."id" = r."reviewer_id" LEFT JOIN "customer_calls" c ON c."id" = r."call_id" WHERE r."decided_at" IS NOT NULL;

-- 2d. review decisions and marks decisions
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, r."resolved_at", r."reviewer_id", u."full_name", 'history', 'review_decision', '/tasks/' || r."task_id", '#' || t."task_number" || ' ' || t."title", jsonb_build_object('decision', r."decision")
FROM "task_reviews" r LEFT JOIN "users" u ON u."id" = r."reviewer_id" LEFT JOIN "tasks" t ON t."id" = r."task_id" WHERE r."resolved_at" IS NOT NULL;
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, t."marks_requested_at", t."assignee_id", u."full_name", 'history', 'marks_requested', '/tasks/' || t."id", '#' || t."task_number" || ' ' || t."title", jsonb_build_object('reason', t."marks_pending_reason")
FROM "tasks" t LEFT JOIN "users" u ON u."id" = t."assignee_id" WHERE t."marks_requested_at" IS NOT NULL;
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, t."marks_decided_at", t."marks_decided_by_id", u."full_name", 'history', 'marks_decision', '/tasks/' || t."id", '#' || t."task_number" || ' ' || t."title", jsonb_build_object('decision', t."marks_status", 'note', t."marks_decision_note")
FROM "tasks" t LEFT JOIN "users" u ON u."id" = t."marks_decided_by_id" WHERE t."marks_decided_at" IS NOT NULL;

-- 2e. changes to roles and access, and each person's latest sign-in on record
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, l."created_at", l."actor_id", l."actor_name", 'history', 'access_' || l."action", NULL, l."target_name", jsonb_build_object('detail', l."detail")
FROM "access_change_log" l;
INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
SELECT gen_random_uuid()::text, u."last_login_at", u."id", u."full_name", 'auth', 'login', NULL, NULL, jsonb_build_object('note', 'latest sign-in on record before the activity log started')
FROM "users" u WHERE u."last_login_at" IS NOT NULL;

-- 3. From now on every task event is copied into the activity log by the database itself, whichever part of Pulse wrote it.
CREATE OR REPLACE FUNCTION mirror_task_activity() RETURNS trigger AS $$
BEGIN
  INSERT INTO "user_activity" ("id", "occurred_at", "user_id", "user_name", "kind", "action", "path", "target", "detail")
  SELECT gen_random_uuid()::text, NEW."created_at", NEW."actor_id", (SELECT "full_name" FROM "users" WHERE "id" = NEW."actor_id"), 'history', NEW."action",
         CASE WHEN NEW."task_id" IS NULL THEN NULL ELSE '/tasks/' || NEW."task_id" END,
         (SELECT '#' || "task_number" || ' ' || "title" FROM "tasks" WHERE "id" = NEW."task_id"),
         NEW."metadata";
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "activity_log_entries_mirror" AFTER INSERT ON "activity_log_entries" FOR EACH ROW EXECUTE FUNCTION mirror_task_activity();

-- 4. The history is permanent: nobody, whatever their role, can change or delete a row of it (not through Pulse and not by a database command).
CREATE OR REPLACE FUNCTION history_is_permanent() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'The activity history is permanent: it cannot be changed or deleted.';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "user_activity_no_update" BEFORE UPDATE ON "user_activity" FOR EACH ROW EXECUTE FUNCTION history_is_permanent();
CREATE TRIGGER "user_activity_no_delete" BEFORE DELETE ON "user_activity" FOR EACH ROW EXECUTE FUNCTION history_is_permanent();
CREATE TRIGGER "user_activity_no_truncate" BEFORE TRUNCATE ON "user_activity" FOR EACH STATEMENT EXECUTE FUNCTION history_is_permanent();
CREATE TRIGGER "access_change_log_no_update" BEFORE UPDATE ON "access_change_log" FOR EACH ROW EXECUTE FUNCTION history_is_permanent();
CREATE TRIGGER "access_change_log_no_delete" BEFORE DELETE ON "access_change_log" FOR EACH ROW EXECUTE FUNCTION history_is_permanent();
