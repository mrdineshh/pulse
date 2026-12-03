-- Time on hold is counted in half days (a half counts when the task was on hold at its middle).
ALTER TABLE "tasks" ADD COLUMN "held_halves" INTEGER;
