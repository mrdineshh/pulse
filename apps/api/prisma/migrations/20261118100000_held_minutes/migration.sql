-- Time on hold or in review is counted by the hour (working minutes), not in half days.
ALTER TABLE "tasks" ADD COLUMN "held_minutes" INTEGER;
