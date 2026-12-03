-- SLA policies can target one priority; tasks remember when work started so response time can be measured.
ALTER TABLE "sla_policies" ADD COLUMN "priority_id" TEXT;
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_priority_id_fkey" FOREIGN KEY ("priority_id") REFERENCES "priority_definitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD COLUMN "sla_response_at" TIMESTAMP(3);
