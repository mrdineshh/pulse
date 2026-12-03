import { PrismaClient } from '@prisma/client';

/**
 * Removes a task (or subtask) so completely that nothing of it is left: the task itself and everything attached to it (time logs, comments,
 * activity log, attachments, collaborators, dependencies, approvals, time and archive requests), plus the traces other tables keep
 * that have no foreign key: notifications and reminders about it, and lines in other tasks' activity logs that mention it.
 * Scoring is worked out live from tasks, so it disappears with the task. The report cache is cleared so no old count survives.
 *
 *   DATABASE_URL=... npx ts-node prisma/purge-task.ts <task-id>             shows exactly what would be removed (changes nothing)
 *   DATABASE_URL=... npx ts-node prisma/purge-task.ts <task-id> --confirm   removes it, in one transaction
 *
 * Deleting is permanent. Attachment files in storage are listed, never deleted by this script.
 */
function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required.');
    process.exit(1);
  }
  return url;
}

const prisma = new PrismaClient({ datasources: { db: { url: requireDatabaseUrl() } } });

async function main() {
  const id = process.argv[2];
  const confirm = process.argv.includes('--confirm');
  if (!id || id.startsWith('--')) {
    console.error('Usage: purge-task.ts <task-id> [--confirm]');
    process.exit(1);
  }

  const task = await prisma.task.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      taskNumber: true,
      parentTaskId: true,
      parentTask: { select: { title: true } },
      assignee: { select: { fullName: true } },
      status: { select: { label: true } },
      startDate: true,
      dueDate: true,
      createdAt: true,
      _count: { select: { subtasks: true, timeLogs: true, comments: true, attachments: true, collaborators: true, activityLog: true } },
    },
  });
  if (!task) {
    console.error(`No task with id ${id}.`);
    process.exit(1);
  }
  if (task._count.subtasks > 0) {
    console.error(`"${task.title}" has ${task._count.subtasks} subtasks of its own. Purge those first, or purge them one by one: this script removes one task at a time.`);
    process.exit(1);
  }

  const notifications = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM notifications WHERE payload->>'taskId' = ${id}`;
  const reminders = await prisma.reminderLog.count({ where: { subjectKey: id } });
  // lines in OTHER tasks' activity logs that mention this task (for instance "subtask added" on its main task)
  const mentions = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM activity_log_entries WHERE task_id <> ${id} AND metadata::text LIKE ${'%' + id + '%'}`;
  const calls = await prisma.customerCall.count({ where: { convertedFromTaskId: id } });
  const backdated = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "backdate_requests" WHERE created_entity_id = ${id}`.catch(() => []);

  console.log(`\n${confirm ? 'REMOVING' : 'DRY RUN, nothing is changed'}: "${task.title}" (#${task.taskNumber})`);
  console.log(`  ${task.parentTask ? `subtask of "${task.parentTask.title}"` : 'main task'} · ${task.status.label} · ${task.assignee?.fullName ?? 'unassigned'} · created ${task.createdAt.toISOString().slice(0, 10)}`);
  console.log('  will be removed:');
  console.log(`    the task itself                         1`);
  console.log(`    time logs                               ${task._count.timeLogs}`);
  console.log(`    comments (work notes and updates)       ${task._count.comments}`);
  console.log(`    activity log entries on it              ${task._count.activityLog}`);
  console.log(`    attachments (records)                   ${task._count.attachments}`);
  console.log(`    collaborators                           ${task._count.collaborators}`);
  console.log(`    notifications about it                  ${notifications.length}`);
  console.log(`    reminder records                        ${reminders}`);
  console.log(`    mentions in other tasks' activity logs  ${mentions.length}`);
  console.log(`    its approvals, dependencies, requests and custom fields go with it automatically`);
  if (calls > 0) console.log(`  NOTE: ${calls} customer call(s) were created from this task. They are separate records and are kept (their "converted from" link is cleared).`);
  if (backdated.length > 0) console.log(`  NOTE: ${backdated.length} back-dated request(s) point at it; the link is cleared.`);
  if (task._count.attachments > 0) console.log('  NOTE: attachment FILES in storage are not deleted by this script.');

  if (!confirm) {
    console.log('\nRun again with --confirm to remove it.');
    return;
  }

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`DELETE FROM notifications WHERE payload->>'taskId' = ${id}`;
    await tx.reminderLog.deleteMany({ where: { subjectKey: id } });
    await tx.$executeRaw`DELETE FROM activity_log_entries WHERE task_id <> ${id} AND metadata::text LIKE ${'%' + id + '%'}`;
    await tx.customerCall.updateMany({ where: { convertedFromTaskId: id }, data: { convertedFromTaskId: null, convertedFromTaskTitle: null } });
    await tx.$executeRaw`UPDATE "backdate_requests" SET created_entity_id = NULL WHERE created_entity_id = ${id}`.catch(() => 0);
    await tx.task.delete({ where: { id } }); // everything with a foreign key to it goes with it
    await tx.reportAggregateCache.deleteMany({}); // rebuilt on the next refresh, so no old count survives
  });
  const left = await prisma.task.count({ where: { id } });
  console.log(left === 0 ? '\nDone: the task and everything attached to it is gone.' : '\nWARNING: the task is still there.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
