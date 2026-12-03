-- Short task number for readable page URLs (/tasks/<title-slug>-<number>). SERIAL back-fills every existing row.
ALTER TABLE "tasks" ADD COLUMN "task_number" SERIAL NOT NULL;
CREATE UNIQUE INDEX "tasks_task_number_key" ON "tasks"("task_number");
