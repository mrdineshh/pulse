import { Injectable, Logger } from '@nestjs/common';
import { effectiveSendMinutes, isMailTime } from '../common/mail-window';
import type { ReportSchedule } from '@prisma/client';
import { reportConfigSchema } from '@taskapp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { JobLockService } from '../common/job-lock.service';
import { getOrgTimezone, zonedDayStart } from '../common/time.util';
import { RbacService } from '../rbac/rbac.service';
import { MailService } from '../notifications/mail/mail.service';
import type { AccessTokenPayload } from '../auth/auth.service';
import { ReportsService } from './reports.service';

/**
 * Scheduled report email delivery. Cloud Scheduler's one-minute tick calls checkAndDeliver (see jobs.controller.ts), which looks
 * for schedules whose send_at has passed today and haven't already run today.
 */
class MailNotSentError extends Error {}

@Injectable()
export class ReportScheduleDeliveryService {
  private readonly logger = new Logger(ReportScheduleDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: JobLockService,
    private readonly rbac: RbacService,
    private readonly mail: MailService,
    private readonly reports: ReportsService,
  ) {}

  private readonly LOCK_KEY = 4_200_117_322;



  async checkAndDeliver() {
    return this.locks.runExclusive(this.LOCK_KEY, () => this.runDue(), 'report-delivery');
  }

  private async runDue() {
    const now = new Date();
    const tz = await getOrgTimezone(this.prisma);
    const schedules = await this.prisma.reportSchedule.findMany({
      where: { isActive: true },
      include: { savedReport: true },
    });

    let delivered = 0;
    // reports are mails too: nothing is delivered outside 8:00 AM to 8:00 PM (a report set for 6 AM goes at 8 AM)
    if (!isMailTime(now, tz)) return { delivered: 0 };
    for (const schedule of schedules) {
      if (!this.isDue(schedule, now, tz)) continue;
      // Claim today's run before sending so a slow send (or an overlapping tick) can't deliver twice.
      const previousRunAt = schedule.lastRunAt;
      const dayStart = zonedDayStart(now, tz);
      const claimed = await this.prisma.reportSchedule.updateMany({
        where: { id: schedule.id, OR: [{ lastRunAt: null }, { lastRunAt: { lt: dayStart } }] },
        data: { lastRunAt: now },
      });
      if (claimed.count === 0) continue;
      try {
        await this.deliver(schedule);
        delivered++;
      } catch (err) {
        // Only a mail failure is retried (the mail server may come back today); a report that cannot be built would fail every minute, so it is tried once a day.
        if (!(err instanceof MailNotSentError)) {
          this.logger.error(`Delivery failed for schedule ${schedule.id} (not retried today): ${(err as Error).message}`, (err as Error).stack);
          continue;
        }
        await this.prisma.reportSchedule.update({ where: { id: schedule.id }, data: { lastRunAt: previousRunAt } }).catch(() => undefined);
        this.logger.error(`Delivery failed for schedule ${schedule.id}: ${(err as Error).message}`, (err as Error).stack);
      }
    }
    if (delivered > 0) this.logger.log(`Delivered ${delivered} scheduled report(s)`);
    return { delivered };
  }

  /** Schedule times are expressed in the organization's timezone (Schedule.sendAt = "HH:MM"). */
  private isDue(schedule: ReportSchedule, now: Date, timeZone: string): boolean {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const part = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const localMinutes = Number(part('hour')) * 60 + Number(part('minute'));
    if (localMinutes < effectiveSendMinutes(schedule.sendAt)) return false;
    const localDow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(part('weekday'));
    if (schedule.frequency === 'weekly' && schedule.dayOfWeek !== null && localDow !== schedule.dayOfWeek) return false;
    if (schedule.frequency === 'monthly' && schedule.dayOfMonth !== null && Number(part('day')) !== schedule.dayOfMonth) return false;
    return true;
  }

  private async deliver(schedule: ReportSchedule & { savedReport: { id: string; name: string; createdById: string; config: unknown } }) {
    const config = reportConfigSchema.parse(schedule.savedReport.config);
    const asUser = await this.buildPayloadForUser(schedule.savedReport.createdById);
    const { buffer, contentType, extension } = await this.reports.renderForUser(
      asUser,
      schedule.savedReport.name,
      config,
      schedule.exportFormat,
    );

    const recipients = await this.resolveRecipientEmails(schedule);
    let sent = 0;
    for (const email of recipients) {
      const ok = await this.mail.send(
        email,
        `Scheduled report: ${schedule.savedReport.name}`,
        `Your scheduled report "${schedule.savedReport.name}" is attached.`,
        [{ filename: `report.${extension}`, content: buffer, contentType }],
      );
      if (ok) sent++;
    }
    // MailService swallows send errors, so without this a report whose mail never went out
    // (SMTP down or unconfigured) would still count as delivered and not be retried today.
    // If only some recipients failed, keep the claim — retrying would email the rest twice.
    if (recipients.length > 0 && sent === 0) throw new MailNotSentError(`no recipient could be emailed (0 of ${recipients.length})`);
    if (sent < recipients.length) this.logger.warn(`Schedule ${schedule.id}: emailed ${sent} of ${recipients.length} recipients`);

  }

  private async resolveRecipientEmails(schedule: ReportSchedule): Promise<string[]> {
    const userIds = new Set(schedule.recipientUserIds);
    if (schedule.recipientRoleIds.length > 0) {
      const roleMembers = await this.prisma.userRole.findMany({
        where: { roleId: { in: schedule.recipientRoleIds } },
        select: { userId: true },
      });
      roleMembers.forEach((m) => userIds.add(m.userId));
    }
    if (userIds.size === 0) return [];
    const users = await this.prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { email: true } });
    return users.map((u) => u.email);
  }

  /** Runs with the report creator's effective RBAC scope, since a scheduled delivery has no live user session. */
  private async buildPayloadForUser(userId: string): Promise<AccessTokenPayload> {
    const [user, effective] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId } }),
      this.rbac.getEffectivePermissions(userId),
    ]);
    return {
      sub: user.id,
      email: user.email,
      permissions: effective.permissionKeys,
      departmentIds: effective.departmentIds,
      hasOrgWideRole: effective.hasOrgWideRole,
    };
  }
}
