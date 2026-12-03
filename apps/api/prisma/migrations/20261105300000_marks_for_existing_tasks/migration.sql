-- Every task and subtask that exists now gets its marks: nothing is left waiting for an approval that was introduced a day ago.
UPDATE "tasks" SET "marks_status" = 'approved', "marks_decided_at" = NOW(), "marks_decision_note" = 'Marks given to every existing task and subtask' WHERE "marks_status" = 'pending';
