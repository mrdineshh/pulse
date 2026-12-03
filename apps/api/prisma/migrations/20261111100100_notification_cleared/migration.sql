-- A person can clear a notification from their list. It is hidden, not deleted.
ALTER TABLE "notifications" ADD COLUMN "cleared_at" TIMESTAMP(3);
