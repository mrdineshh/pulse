-- A half-day task: NULL = a normal task, 'half' = half a day, 'morning' / 'afternoon' = half a day in that part of the day.
ALTER TABLE "tasks" ADD COLUMN "day_portion" TEXT;
