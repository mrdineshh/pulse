-- Everyone holds the Employee role; other roles are added on top. Give it back to anyone who lost it.
INSERT INTO "user_roles" ("id", "user_id", "role_id", "department_override", "created_at")
SELECT gen_random_uuid()::text, u."id", r."id", u."primary_department_id", CURRENT_TIMESTAMP
FROM "users" u
CROSS JOIN (SELECT "id" FROM "roles" WHERE "name" = 'Employee' AND "department_id" IS NULL LIMIT 1) r
WHERE NOT EXISTS (SELECT 1 FROM "user_roles" ur WHERE ur."user_id" = u."id" AND ur."role_id" = r."id");
