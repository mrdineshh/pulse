-- Phone app (3 Dec 2026): one row per phone that agreed to receive push alerts from the Pulse app (Firebase Cloud Messaging token).
-- Additive only: nothing existing is touched.
CREATE TABLE "device_push_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "app_version" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),

    CONSTRAINT "device_push_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "device_push_tokens_token_key" ON "device_push_tokens"("token");

CREATE INDEX "device_push_tokens_user_id_idx" ON "device_push_tokens"("user_id");
