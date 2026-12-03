import { Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { getOrgTimezone } from '../../common/time.util';
import { isMailTime } from '../../common/mail-window';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import { promises as dns } from 'dns';
import { PrismaService } from '../../prisma/prisma.service';
import { decryptSecret } from '../../common/crypto/kms.util';
import { renderEmailHtml } from './mail-template';

interface SmtpConfig {
  host: string;
  port: number;
  from_address: string;
  use_tls: boolean;
  username: string;
}

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

/**
 * Sends transactional email via the Admin-UI-configured SMTP settings
 * (docs/01-ARCHITECTURE.md §2.9, §2.9a) — never a deployment secret.
 *
 * Until an Admin saves real SMTP credentials via /integration-settings/smtp
 * (and until real GCP/Google Workspace SMTP access is provided), this logs
 * the "sent" email instead of making a network call, so the notification
 * flow can be exercised end-to-end against mocked data.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Sends one email. By default failures are logged and swallowed (a bad SMTP send must not fail
   * the task operation that triggered it); pass `throwOnError` to surface the real SMTP error —
   * used by the admin "Send test email" button so a misconfiguration is actually visible.
   *
   * Resolves to true only when the server accepted the message. Callers that record "delivered"
   * (notification.sentAt, scheduled reports) must check it: false means it was logged-only
   * (SMTP not configured) or the send failed.
   */
  async send(
    to: string,
    subject: string,
    body: string,
    attachments: MailAttachment[] = [],
    opts: { throwOnError?: boolean; html?: string; ignoreWindow?: boolean } = {},
  ): Promise<boolean> {
    const attachmentNote = attachments.length > 0 ? ` attachments=[${attachments.map((a) => a.filename).join(', ')}]` : '';
    // Whatever the mail is, it only leaves between 8:00 AM and 8:00 PM (organisation time). Callers that can wait hold it and try later.
    // (A mail that follows something a person just did, like sending work for review at 9 PM, is the one exception: see ignoreWindow.)
    if (!opts.ignoreWindow && !isMailTime(new Date(), await getOrgTimezone(this.prisma))) {
      this.logger.warn(`Email to=${to} subject="${subject}" not sent: emails go out between 8:00 AM and 8:00 PM only`);
      if (opts.throwOnError) throw new Error('Emails are only sent between 8:00 AM and 8:00 PM. Try again then.');
      return false;
    }
    const setting = await this.prisma.integrationSetting.findUnique({ where: { key: 'smtp' } });
    if (!setting) {
      this.logger.warn(`[mock email — no SMTP configured] to=${to} subject="${subject}"${attachmentNote}\n${body}`);
      if (opts.throwOnError) throw new Error('SMTP is not configured yet — save the host, port and credentials first.');
      return false;
    }

    const config = setting.config as unknown as SmtpConfig;
    // A login is optional: Google's SMTP relay accepts mail from an allowed IP address with no username or password.
    let password: string | null = null;
    if (config?.username && setting.encryptedConfig) {
      try {
        password = decryptSecret(setting.encryptedConfig);
      } catch {
        // The stored password can't be opened — SECRETS_ENCRYPTION_KEY changed since it was saved.
        const reason = 'The saved SMTP password can no longer be decrypted (the encryption key changed) — re-enter it under Admin → Integrations.';
        this.logger.error(`${reason} to=${to} subject="${subject}"`);
        if (opts.throwOnError) throw new Error(reason);
        return false;
      }
    }

    if (!config?.host || (config.username && !password)) {
      this.logger.warn(`[mock email — incomplete SMTP config] to=${to} subject="${subject}"${attachmentNote}`);
      if (opts.throwOnError) throw new Error('SMTP settings are incomplete — a host is required, and a password whenever a username is set.');
      return false;
    }

    // A fresh transporter per send, not a cached/pooled one — SMTP settings are editable at
    // runtime via the Admin UI with no redeploy, and this app's email volume is low enough that
    // connection reuse isn't worth the staleness risk (an Admin changing credentials mid-run
    // shouldn't have the old ones linger in a pool).
    // Connect over IPv4: the app's fixed outbound address (Cloud NAT) is IPv4 only, so an IPv6 route would just time out.
    const ipv4 = await dns.resolve4(config.host).then((a) => a[0]).catch(() => null);
    const senderDomain = /@([^>\s]+)/.exec(config.from_address ?? '')?.[1];
    const port = Number(config.port) || 587;
    const transporter: Transporter = createTransport({
      host: ipv4 ?? config.host,
      ...(senderDomain ? { name: senderDomain } : {}),
      tls: { servername: config.host },
      port,
      // Port 465 is implicit TLS; 587/25 start plain and upgrade via STARTTLS. Setting
      // secure:true on 587 (what "use TLS" used to do) makes the handshake fail outright.
      secure: port === 465,
      requireTLS: config.use_tls !== false && port !== 465,
      auth: config.username ? { user: config.username, pass: password } : undefined,
      connectionTimeout: 15_000,
      socketTimeout: 30_000,
    } as SMTPTransport.Options);

    try {
      // Sending by allowed IP address with no login (Google's SMTP relay): the relay only accepts a managed address as the envelope
      // sender, so that is a noreply address on the same domain. People still see the configured From address (replies go there).
      const envelope = !config.username && senderDomain ? { from: `noreply@${senderDomain}`, to } : undefined;
      const message = {
        from: config.from_address,
        ...(envelope ? { envelope } : {}),
        to,
        subject,
        text: body,
        // every email is the same blue Pulse layout; callers that build their own (notifications) pass it in
        html: opts.html ?? renderEmailHtml({ title: subject, body }),
        attachments: attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
      };
      try {
        await transporter.sendMail(message);
      } catch (first) {
        // A connection that never completed (a timeout or reset) is worth one more try; a refusal from the server is not.
        const code = (first as { code?: string }).code ?? '';
        if (!['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ECONNRESET'].includes(code) && !/timeout/i.test((first as Error).message)) throw first;
        this.logger.warn(`SMTP connection to ${config.host} failed (${(first as Error).message}); trying once more`);
        await transporter.sendMail(message);
      }
      this.logger.log(`Email sent to=${to} via ${config.host}:${port} subject="${subject}"${attachmentNote}`);
      return true;
    } catch (err) {
      // Non-fatal by design, matching PushService — a bad SMTP send shouldn't fail the caller's
      // own operation (task assignment, report scheduling, etc.), just the notification.
      this.logger.warn(`SMTP send failed to=${to} via ${config.host}:${port}: ${(err as Error).message}`);
      if (opts.throwOnError) throw err;
      return false;
    }
  }
}
