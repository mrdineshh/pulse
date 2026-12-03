-- An overtime claim can cover more than one day.
ALTER TABLE "overtime_requests" ADD COLUMN "end_day" VARCHAR(10);
