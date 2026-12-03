-- CreateEnum
CREATE TYPE "CollaboratorStatus" AS ENUM ('invited', 'accepted', 'declined');

-- CreateEnum
CREATE TYPE "CollaboratorPart" AS ENUM ('waiting', 'active', 'done');

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "collaborated" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "task_collaborators" (
    "id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "invited_by_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "status" "CollaboratorStatus" NOT NULL DEFAULT 'invited',
    "part" "CollaboratorPart" NOT NULL DEFAULT 'waiting',
    "is_owner" BOOLEAN NOT NULL DEFAULT false,
    "part_description" TEXT,
    "planned_start" DATE,
    "planned_end" DATE,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "minutes_logged" INTEGER NOT NULL DEFAULT 0,
    "responded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_collaborators_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_collaborators_user_id_status_idx" ON "task_collaborators"("user_id", "status");

-- CreateIndex
CREATE INDEX "task_collaborators_task_id_position_idx" ON "task_collaborators"("task_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "task_collaborators_task_id_user_id_key" ON "task_collaborators"("task_id", "user_id");

-- AddForeignKey
ALTER TABLE "task_collaborators" ADD CONSTRAINT "task_collaborators_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_collaborators" ADD CONSTRAINT "task_collaborators_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_collaborators" ADD CONSTRAINT "task_collaborators_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
