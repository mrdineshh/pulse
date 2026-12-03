-- AlterTable
ALTER TABLE "users" ADD COLUMN "onboarded_at" TIMESTAMP(3);

-- People who have already signed in have been through the first-sign-in set-up: never ask them again.
UPDATE "users" SET "onboarded_at" = NOW() WHERE "last_login_at" IS NOT NULL;
