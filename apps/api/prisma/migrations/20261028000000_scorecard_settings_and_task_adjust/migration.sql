-- Scoring rules beyond the weights (over-budget tolerance, weekly calls target, rework grace), editable by admins.
ALTER TABLE "scorecard_config" ADD COLUMN "settings" JSONB;
