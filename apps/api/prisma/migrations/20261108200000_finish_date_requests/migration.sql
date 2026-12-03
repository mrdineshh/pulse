-- A person who says a late finish really happened on an earlier day now has to ask: a manager, head or admin decides.
ALTER TYPE "TaskActionType" ADD VALUE IF NOT EXISTS 'finish_date';
