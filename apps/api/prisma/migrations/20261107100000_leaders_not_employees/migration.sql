-- Managers, heads of department and Management have their own role and are not scored as employees, so they no longer also hold Employee.
-- (Admin alone is not a leadership role: an admin who is also an employee keeps Employee and is scored.)
-- The access history is permanent, so each removal is written as an entry first.
INSERT INTO "access_change_log" ("id", "actor_id", "actor_name", "target_id", "target_name", "action", "detail", "created_at")
SELECT gen_random_uuid()::text, a."id", a."full_name", u."id", u."full_name", 'role_removed',
       'Employee role removed: managers, heads and Management are not scored as employees', now()
FROM "users" u
JOIN "users" a ON lower(a."email") = 'sujeeth.k@econz.net'
WHERE EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id" WHERE ur."user_id" = u."id" AND r."name" IN ('Manager','Head','Management'))
  AND EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id" WHERE ur."user_id" = u."id" AND r."name" = 'Employee');

DELETE FROM "user_roles" ur
USING "roles" e
WHERE ur."role_id" = e."id" AND e."name" = 'Employee'
  AND EXISTS (SELECT 1 FROM "user_roles" x JOIN "roles" r ON r."id" = x."role_id" WHERE x."user_id" = ur."user_id" AND r."name" IN ('Manager','Head','Management'));
