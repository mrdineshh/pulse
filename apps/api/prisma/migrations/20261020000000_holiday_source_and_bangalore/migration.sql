-- Holidays: remember where each one came from (auto-synced vs admin-added vs switched off).
ALTER TABLE "holidays" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'custom';

-- Office location is Bangalore (Karnataka), India. Move existing Tamil Nadu users over; the
-- holiday calendar is renamed only when no Karnataka calendar exists yet (unique country+state).
UPDATE "users" SET "work_state" = 'Karnataka' WHERE "work_country" = 'India' AND "work_state" = 'Tamil Nadu';
UPDATE "holiday_calendars" SET "state" = 'Karnataka'
WHERE "country" = 'India' AND "state" = 'Tamil Nadu'
  AND NOT EXISTS (SELECT 1 FROM "holiday_calendars" WHERE "country" = 'India' AND "state" = 'Karnataka');
