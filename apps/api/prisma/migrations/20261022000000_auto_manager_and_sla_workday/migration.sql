ALTER TABLE "users" ADD COLUMN "manager_is_auto" BOOLEAN NOT NULL DEFAULT false;

-- SLA working day is 9 hours (was 24): policies written in whole working days shrink from 1440 to 540 minutes per day.
UPDATE "sla_policies" SET "response_time_minutes" = "response_time_minutes" / 1440 * 540 WHERE "response_time_minutes" % 1440 = 0;
UPDATE "sla_policies" SET "resolution_time_minutes" = "resolution_time_minutes" / 1440 * 540 WHERE "resolution_time_minutes" % 1440 = 0;
