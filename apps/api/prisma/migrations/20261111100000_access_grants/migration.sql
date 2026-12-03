-- Scoped access grants: a feature for everyone, a department or a person, with an optional end date.
CREATE TABLE "user_access_grants" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "feature" VARCHAR(40) NOT NULL,
    "scope_type" VARCHAR(12) NOT NULL,
    "scope_id" TEXT,
    "note" VARCHAR(300),
    "expires_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_access_grants_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "user_access_grants_user_id_idx" ON "user_access_grants"("user_id");
ALTER TABLE "user_access_grants" ADD CONSTRAINT "user_access_grants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
