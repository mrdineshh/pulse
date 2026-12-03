-- The "only one task can run at a time" notices no longer apply (any number of tasks can be In Progress), so they are removed from everybody's list.
DELETE FROM "notifications" WHERE "type" = 'one_task_reminder';
