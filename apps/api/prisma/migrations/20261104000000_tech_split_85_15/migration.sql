-- The Tech team's score is now 85% tasks and 15% calls (it was 75/25). A saved value of 75 is the old default, so it moves too;
-- any other value an admin chose is left alone.
UPDATE "scorecard_config"
SET "settings" = jsonb_set("settings", '{styles,tech,task_share_pct}', '85'::jsonb)
WHERE "settings" #>> '{styles,tech,task_share_pct}' = '75';
