-- Thanks from a manager, head or administrator are marked, so the team can see appreciation from leadership.
ALTER TABLE "kudos" ADD COLUMN "by_manager" BOOLEAN NOT NULL DEFAULT false;
