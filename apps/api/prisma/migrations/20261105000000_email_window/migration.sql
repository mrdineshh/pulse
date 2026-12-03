-- Emails are only sent between 8:00 AM and 8:00 PM: the rest wait for the window to open.
ALTER TABLE "notifications" ADD COLUMN "scheduled_for" TIMESTAMP(3);
CREATE INDEX "notifications_channel_scheduled_for_idx" ON "notifications"("channel", "scheduled_for");
