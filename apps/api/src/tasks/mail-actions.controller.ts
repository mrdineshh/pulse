import { Body, Controller, Get, Header, Post, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Public } from '../common/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { TasksService } from './tasks.service';
import { escapeHtml } from '../notifications/mail/mail-template';
import { verifyMailAction } from '../common/mail-action-token';
import { orgTodayUtcMidnight } from '../common/time.util';
import { isWorkingDay } from '@taskapp/shared-types';
import type { AccessTokenPayload } from '../auth/auth.service';
import { isDoer } from '../common/team.util';
import { AccessService } from '../common/access.service';

/**
 * The two buttons in the "due today" email: mark the task complete, or ask for more time. Opening a link only shows a confirmation page;
 * the change is made when the person presses the button on that page, so a mail scanner that opens every link changes nothing.
 * Someone who still has their one free extension (a main task, up to the end date itself) gets up to 3 working days added at once; more
 * days, or a second time, sends the manager a request with the new end date, applied when they approve it. A manager or higher, who
 * changes dates anyway, adds the days directly.
 */
@ApiExcludeController()
@Controller('mail-actions')
export class MailActionsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly rbac: RbacService,
    private readonly config: ConfigService,
  ) {}

  private origin(): string {
    return (this.config.get<string>('APP_BASE_URL') ?? this.config.get<string>('ALLOWED_ORIGIN') ?? '').split(/[,|]/)[0]?.trim().replace(/\/$/, '') ?? '';
  }

  private page(title: string, body: string, tone: 'ok' | 'bad' | 'info' = 'info'): string {
    const origin = this.origin();
    const color = tone === 'ok' ? '#14714a' : tone === 'bad' ? '#a3243a' : '#1a4db3';
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Pulse</title>
<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;600;700;800&display=swap" rel="stylesheet"></head>
<body style="margin:0;min-height:100vh;background:#eef3fc;font-family:'Figtree','Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f1a2e">
<div style="max-width:520px;margin:0 auto;padding:48px 16px">
  <div style="display:flex;align-items:center;gap:10px;padding:22px 30px;border-radius:24px;color:#fff;font-weight:800;font-size:18px;background:linear-gradient(160deg,#0b2161,#123a92 55%,#1a4fbe);box-shadow:0 18px 36px -20px rgba(11,33,97,.65)">${origin ? `<span style="display:block;background:#fff;border-radius:12px;padding:5px;line-height:0"><img src="${escapeHtml(origin)}/pulse-logo.png" width="28" height="28" alt=""></span>` : ''}Pulse</div>
  <div style="margin-top:14px;background:#fff;border:1px solid #e3e8f2;border-radius:24px;padding:28px 30px;box-shadow:0 10px 28px -18px rgba(15,42,100,.35)">
    <h1 style="margin:0 0 12px;font-size:22px;color:${color}">${escapeHtml(title)}</h1>
    ${body}
    ${origin ? `<p style="margin:24px 0 0"><a href="${escapeHtml(origin)}" style="color:#1d5bd8;font-weight:800;text-decoration:none">Open Pulse &rarr;</a></p>` : ''}
  </div>
</div></body></html>`;
  }

  private btn(label: string, color = '#1d5bd8'): string {
    return `<button type="submit" style="cursor:pointer;border:0;border-radius:999px;padding:12px 26px;font-size:15px;font-weight:800;color:#fff;background:${color}">${escapeHtml(label)}</button>`;
  }

  private async payloadFor(userId: string): Promise<AccessTokenPayload> {
    const [user, effective] = await Promise.all([this.prisma.user.findUniqueOrThrow({ where: { id: userId } }), this.rbac.getEffectivePermissions(userId)]);
    return { sub: user.id, email: user.email, permissions: effective.permissionKeys, departmentIds: effective.departmentIds, hasOrgWideRole: effective.hasOrgWideRole, orgPermissions: effective.orgPermissionKeys, departmentPermissions: effective.departmentPermissions, grants: effective.grants };
  }

  /** The task, if the link is good and the person is still its owner and it is still open. */
  private async load(token: string | undefined, action: 'complete' | 'extend') {
    const v = verifyMailAction(token);
    if (!v || v.action !== action) return { error: 'This link is not valid any more. Open Pulse to do it there.' as const };
    const task = await this.prisma.task.findFirst({
      where: { id: v.taskId, deletedAt: null },
      select: { id: true, title: true, assigneeId: true, workflowId: true, dueDate: true, parentTaskId: true, status: { select: { category: true, label: true } } },
    });
    if (!task) return { error: 'That task no longer exists.' as const };
    const who = await this.prisma.user.findUnique({ where: { id: v.userId }, select: { isActive: true, accessSuspendedAt: true, accessSuspendedUntil: true } });
    if (!who?.isActive || AccessService.isSuspended(who)) return { error: 'Your Pulse access is switched off, so this link cannot change anything.' as const };
    if (!(await isDoer(this.prisma, task, v.userId))) return { error: 'This task belongs to someone else now, so this link cannot change it.' as const };
    if (await this.prisma.userRole.count({ where: { userId: v.userId, role: { name: 'Viewer' } } })) return { error: 'Your access is now for looking only, so this link cannot change anything.' as const };
    if (task.status.category === 'done' || task.status.category === 'cancelled') return { error: `This task is already ${task.status.label.toLowerCase()}.`, done: true as const };
    return { v, task };
  }

  // ── mark complete ─────────────────────────────────────────────────────────

  @Public()
  @Get('complete')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async completeForm(@Query('t') t?: string) {
    const r = await this.load(t, 'complete');
    if ('error' in r) return this.page('Mark as complete', `<p>${escapeHtml(r.error ?? '')}</p>`, r.done ? 'ok' : 'bad');
    return this.page(
      'Mark this task as complete?',
      `<p style="font-size:15px;line-height:23px"><strong>${escapeHtml(r.task.title)}</strong></p><p style="color:#475569;font-size:14px">It will be marked Completed today.</p>
       <form method="post" action="/api/v1/mail-actions/complete"><input type="hidden" name="t" value="${escapeHtml(t ?? '')}">${this.btn('Yes, mark it complete', '#16a34a')}</form>`,
    );
  }

  @Public()
  @Post('complete')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async complete(@Body() body: Record<string, string>) {
    const r = await this.load(body?.t, 'complete');
    if ('error' in r) return this.page('Mark as complete', `<p>${escapeHtml(r.error ?? '')}</p>`, r.done ? 'ok' : 'bad');
    try {
      const done = await this.prisma.workflowStatus.findFirst({ where: { workflowId: r.task.workflowId, category: 'done', isReviewStatus: false }, orderBy: { displayOrder: 'asc' } });
      if (!done) return this.page('Could not complete it', '<p>This task has no Completed status. Open Pulse to finish it there.</p>', 'bad');
      // (outside working hours this asks them to open Pulse and say when it was finished)
      await this.tasks.transition(await this.payloadFor(r.v.userId), r.task.id, done.id, undefined, undefined, { ask: true });
      return this.page('Done: marked as complete', `<p><strong>${escapeHtml(r.task.title)}</strong> is now Completed. Thank you!</p>`, 'ok');
    } catch (err) {
      return this.page('Could not complete it', `<p>${escapeHtml((err as Error).message || 'Something went wrong.')}</p><p style="color:#475569;font-size:14px">Open Pulse to finish it there.</p>`, 'bad');
    }
  }

  // ── ask for more time (a manager or higher adds the days directly) ──────

  /** The date that many working days after the current end (or after today, when the end has passed). `earliest` is the day after that. */
  private endAfter(earliest: string, days: number): string {
    let day = new Date(`${earliest}T00:00:00Z`);
    for (let counted = 0, guard = 0; guard < 400; guard++) {
      if (isWorkingDay(day)) counted++;
      if (counted >= days) break;
      day = new Date(day.getTime() + 86_400_000);
    }
    return day.toISOString().slice(0, 10);
  }

  @Public()
  @Get('extend')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async extendForm(@Query('t') t?: string) {
    const r = await this.load(t, 'extend');
    if ('error' in r) return this.page('More time', `<p>${escapeHtml(r.error ?? '')}</p>`, r.done ? 'ok' : 'bad');
    const token = `<input type="hidden" name="t" value="${escapeHtml(t ?? '')}">`;
    const box = 'width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:12px;padding:10px;font:inherit;margin-bottom:12px';
    const choice = await this.tasks.endDateChoice(await this.payloadFor(r.v.userId), r.task.id).catch(() => null);
    const label = (text: string) => `<label style="display:block;font-size:13px;font-weight:700;color:#475569;margin-bottom:6px">${text}</label>`;
    const name = `<p style="font-size:15px"><strong>${escapeHtml(r.task.title)}</strong></p>`;
    if (!choice?.manager) {
      const how = choice?.may
        ? 'Up to 3 working days are added at once. You can do this one time on this task. For more days, your manager gets a request.'
        : 'Your manager gets this request. The end date changes when they approve it.';
      return this.page(
        'Ask for more time',
        `${name}<p style="color:#475569;font-size:14px;line-height:21px">${how}</p>
         <form method="post" action="/api/v1/mail-actions/extend">${token}${label('How many more working days do you need?')}
         <input type="number" name="days" min="1" max="30" step="1" value="1" required style="${box}">
         ${label('Why do you need them?')}<textarea name="note" rows="3" maxlength="300" minlength="5" required style="${box}"></textarea>${this.btn(choice?.may ? 'Add the time' : 'Send the request')}</form>`,
      );
    }
    return this.page(
      'Add more days',
      `${name}<form method="post" action="/api/v1/mail-actions/extend">${token}${label('New end date')}
       <input type="date" name="date" min="${choice.earliest}" required style="${box}">
       ${label('Why is more time needed?')}<textarea name="reason" rows="2" maxlength="400" minlength="5" required style="${box}"></textarea>${this.btn('Save the new date')}</form>`,
    );
  }

  @Public()
  @Post('extend')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async extend(@Body() body: Record<string, string>) {
    const r = await this.load(body?.t, 'extend');
    if ('error' in r) return this.page('More time', `<p>${escapeHtml(r.error ?? '')}</p>`, r.done ? 'ok' : 'bad');
    try {
      const actor = await this.payloadFor(r.v.userId);
      // (the request page has a number of days and a note, the manager page has a date)
      if (!body?.date) {
        const days = Number(body?.days);
        const why = String(body?.note ?? '').trim();
        if (!Number.isInteger(days) || days < 1 || days > 30) return this.page('How many days?', '<p>Choose between 1 and 30 working days.</p>', 'bad');
        const choice = await this.tasks.endDateChoice(actor, r.task.id);
        const until = this.endAfter(choice.earliest, days);
        const dmy = `${until.slice(8, 10)}-${until.slice(5, 7)}-${until.slice(0, 4)}`;
        // the one free extension: up to 3 working days, added at once (the same rule as inside the app)
        if (choice.may && !choice.manager && days <= 3) {
          await this.tasks.update(actor, r.task.id, { due_date: until, date_reason: why } as never);
          return this.page('Time added', `<p><strong>${escapeHtml(r.task.title)}</strong> now ends on ${dmy}. This was your one free extension on this task.</p>`, 'ok');
        }
        const note = `Needs ${days} more working day${days === 1 ? '' : 's'}. ${why}`;
        try {
          await this.tasks.requestSubtaskChange(actor, r.task.id, { note, due_date: until });
        } catch (err) {
          // a subtask cannot end after its main task: the manager still gets the request, to move the main task first
          if (!/after its main task/.test((err as Error).message)) throw err;
          await this.tasks.requestSubtaskChange(actor, r.task.id, { note: `${note} (until ${dmy}, past the end of the main task)` });
        }
        return this.page('Request sent', `<p>Your manager has been asked for ${days} more working day${days === 1 ? '' : 's'} (until ${dmy}). You will hear back in Pulse.</p>`, 'ok');
      }
      const date = String(body?.date ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return this.page('Choose a date', '<p>Please pick the new end date.</p>', 'bad');
      const today = new Date(await orgTodayUtcMidnight(this.prisma)).toISOString().slice(0, 10);
      if (date <= today) return this.page('Choose a later date', '<p>The new end date must be after today.</p>', 'bad');
      await this.tasks.update(actor, r.task.id, { due_date: date, date_reason: String(body?.reason ?? '').trim() } as never);
      return this.page('Date saved', `<p><strong>${escapeHtml(r.task.title)}</strong> is now ending on ${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}.</p>`, 'ok');
    } catch (err) {
      return this.page('Could not do that', `<p>${escapeHtml((err as Error).message || 'Something went wrong.')}</p><p style="color:#475569;font-size:14px">Open Pulse to change it there, or ask your manager.</p>`, 'bad');
    }
  }
}
