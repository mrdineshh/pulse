import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { STANDARD_TRANSITION_PAIRS } from './standard-workflow';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  /**
   * A database that is restarting must fail fast (a few seconds), not hold every request for 15 to 20 seconds: the connection and
   * pool waits are capped here unless the connection address already sets them.
   */
  constructor() {
    const url = process.env.DATABASE_URL;
    if (url && !/connect_timeout=/.test(url)) {
      const extra = `connect_timeout=8&pool_timeout=10`;
      super({ datasources: { db: { url: `${url}${url.includes('?') ? '&' : '?'}${extra}` } } });
    } else {
      super();
    }
  }

  async onModuleInit() {
    await this.$connect();
    await this.ensureStandardTransitions();
    await this.ensureOnHoldStatus();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Gives a workflow that has statuses but NO transitions at all the standard transition graph,
   * so a legacy/just-created workflow is usable out of the box. A workflow that already has any
   * transition is left strictly alone: admins curate that graph (including deleting transitions),
   * and re-adding the "missing" ones on every boot would silently undo their configuration.
   */
  async ensureStandardTransitions() {
    try {
      const workflows = await this.workflowDefinition.findMany({
        include: { statuses: true, _count: { select: { transitions: true } } },
      });

      for (const wf of workflows) {
        if (wf._count.transitions > 0 || wf.statuses.length < 2) continue;
        const idByKey = new Map(wf.statuses.map((s) => [s.key, s.id]));
        const data = STANDARD_TRANSITION_PAIRS.flatMap(([fromKey, toKey]) => {
          const fromStatusId = idByKey.get(fromKey);
          const toStatusId = idByKey.get(toKey);
          return fromStatusId && toStatusId ? [{ workflowId: wf.id, fromStatusId, toStatusId }] : [];
        });
        if (data.length) {
          await this.workflowTransition.createMany({ data, skipDuplicates: true });
          this.logger.log(`Seeded ${data.length} standard transitions for workflow "${wf.name}"`);
        }
      }
    } catch (err) {
      this.logger.warn(`Failed to ensure standard transitions: ${err}`);
    }
  }

  /**
   * Every workflow needs one On Hold status (a status that asks for a reason): without it the "Put on hold" button has nowhere to
   * move a task, and pausing work, its clock and its scoring is impossible. A workflow that has none gets one, with the moves
   * that make sense: from In Progress (and In Review) into it, and back to In Progress or to Cancelled out of it. A workflow that
   * already has any status that asks for a reason is left alone.
   */
  async ensureOnHoldStatus() {
    try {
      const workflows = await this.workflowDefinition.findMany({ include: { statuses: true } });
      for (const wf of workflows) {
        if (wf.statuses.some((st) => st.requiresHoldReason)) continue;
        const work = wf.statuses.find((st) => st.key === 'in_progress') ?? wf.statuses.find((st) => st.category === 'in_progress' && !st.isReviewStatus);
        if (!work) continue;
        const existing = wf.statuses.find((st) => st.key === 'on_hold');
        const hold = existing
          ? await this.workflowStatus.update({ where: { id: existing.id }, data: { requiresHoldReason: true } })
          : await this.workflowStatus.create({
              data: {
                workflowId: wf.id,
                key: 'on_hold',
                label: 'On Hold',
                category: 'in_progress',
                color: '#a855f7',
                displayOrder: Math.max(0, ...wf.statuses.map((st) => st.displayOrder)) + 1,
                requiresHoldReason: true,
              },
            });
        const review = wf.statuses.find((st) => st.isReviewStatus);
        const cancelled = wf.statuses.find((st) => st.category === 'cancelled');
        const pairs: [string, string][] = [
          [work.id, hold.id],
          [hold.id, work.id],
          ...(review ? ([[review.id, hold.id]] as [string, string][]) : []),
          ...(cancelled ? ([[hold.id, cancelled.id]] as [string, string][]) : []),
        ];
        await this.workflowTransition.createMany({
          data: pairs.map(([fromStatusId, toStatusId]) => ({ workflowId: wf.id, fromStatusId, toStatusId })),
          skipDuplicates: true,
        });
        this.logger.log(`Added the On Hold status to workflow "${wf.name}"`);
      }
    } catch (err) {
      this.logger.warn(`Failed to ensure the On Hold status: ${err}`);
    }
  }
}
