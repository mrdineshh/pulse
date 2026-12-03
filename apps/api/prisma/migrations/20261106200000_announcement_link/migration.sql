-- The announcement about the new score opens the What's new window when it is clicked.
UPDATE "notifications" SET "payload" = jsonb_set("payload"::jsonb, '{link}', '"/?whatsnew=1"')
WHERE "type" = 'announcement' AND "payload"->>'title' = 'Your score out of 100 now follows your department';
