-- Jinoy's Manager role was taken away by mistake on 6 Nov 2026 (about 8:35 PM India time). It is given back exactly as it was: Manager in his own
-- department, dated from when it was first given, and nobody is told again.
INSERT INTO "user_roles" ("id", "user_id", "role_id", "department_override", "created_at")
SELECT gen_random_uuid()::text, u."id", r."id", u."primary_department_id",
       COALESCE((SELECT min(n."created_at") FROM "notifications" n WHERE n."user_id" = u."id" AND n."type" = 'role_assigned' AND n."payload"->>'roleName' = 'Manager'), now())
FROM "users" u
JOIN "roles" r ON r."name" = 'Manager' AND r."department_id" IS NULL
WHERE lower(u."email") = 'jinoy.p@econz.net'
  AND NOT EXISTS (SELECT 1 FROM "user_roles" x WHERE x."user_id" = u."id" AND x."role_id" = r."id");

-- The same mistake also left an empty role called "New Role" (no permissions, nobody holds it). It is removed.
DELETE FROM "roles" r
WHERE r."name" = 'New Role' AND r."is_system_role" = false AND r."created_at" >= '2026-11-06'
  AND NOT EXISTS (SELECT 1 FROM "user_roles" x WHERE x."role_id" = r."id")
  AND NOT EXISTS (SELECT 1 FROM "role_permissions" p WHERE p."role_id" = r."id");

-- The "your Manager role was removed" notice that mistake produced is taken out of his notifications.
DELETE FROM "notifications"
WHERE "user_id" = (SELECT "id" FROM "users" WHERE lower("email") = 'jinoy.p@econz.net')
  AND "type" = 'role_revoked' AND "payload"->>'roleName' = 'Manager' AND "created_at" >= '2026-11-06';

-- The access history is permanent and is never edited, so the correction is written as its own entry beside the removal.
INSERT INTO "access_change_log" ("id", "actor_id", "actor_name", "target_id", "target_name", "action", "detail", "created_at")
SELECT gen_random_uuid()::text, a."id", a."full_name", j."id", j."full_name", 'role_assigned', 'Manager in one department (given back: the removal was a mistake)', now()
FROM "users" j
JOIN "users" a ON lower(a."email") = 'sujeeth.k@econz.net'
WHERE lower(j."email") = 'jinoy.p@econz.net'
  AND EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id" WHERE ur."user_id" = j."id" AND r."name" = 'Manager');
