-- Past entries (work created after its start date, up to two weeks back) are recorded without a request.
ALTER TABLE "tasks" ADD COLUMN "entered_for_past_dates" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tasks" ADD COLUMN "overdue_waived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tasks" ADD COLUMN "overdue_marked_by_id" TEXT;
ALTER TABLE "tasks" ADD COLUMN "overdue_marked_at" TIMESTAMP(3);

