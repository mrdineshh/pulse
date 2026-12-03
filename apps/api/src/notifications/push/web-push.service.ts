import { Injectable, Logger } from '@nestjs/common';
import webpush from 'web-push';
import { PrismaService } from '../../prisma/prisma.service';
import { decryptSecret, encryptSecret } from '../../common/crypto/kms.util';

export interface WebPushMessage {
  title: string;
  body: string;
  /** Where the click should land, an in-app path such as /tasks/abc or /notifications?open=… */
  url: string;
  /** Unique per notification, so a new alert never silently replaces an earlier one. */
  tag: string;
}

/**
 * Real browser push (Web Push + VAPID). Unlike an alert drawn by the open page, this reaches the person even when the
 * tab is in the background, minimised or closed, because the browser's push service wakes the service worker.
 * The VAPID key pair is created on first use and kept in the database (private half encrypted).
 */
@Injectable()
export class WebPushService {
  private readonly logger = new Logger(WebPushService.name);
  private keys: { publicKey: string; privateKey: string } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  private async loadKeys() {
    if (this.keys) return this.keys;
    let row = await this.prisma.webPushKey.findUnique({ where: { id: 'default' } });
    if (!row) {
      const generated = webpush.generateVAPIDKeys();
      try {
        row = await this.prisma.webPushKey.create({ data: { id: 'default', publicKey: generated.publicKey, privateKeyEnc: encryptSecret(generated.privateKey) } });
      } catch {
        // Another instance created it a moment ago.
        row = await this.prisma.webPushKey.findUnique({ where: { id: 'default' } });
      }
    }
    if (!row) throw new Error('Could not load the web push keys');
    this.keys = { publicKey: row.publicKey, privateKey: decryptSecret(Buffer.from(row.privateKeyEnc)) };
    return this.keys;
  }

  async publicKey(): Promise<string> {
    return (await this.loadKeys()).publicKey;
  }

  async subscribe(userId: string, sub: { endpoint: string; p256dh: string; auth: string }, userAgent?: string) {
    await this.prisma.webPushSubscription.upsert({
      where: { endpoint: sub.endpoint },
      create: { userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, userAgent: userAgent?.slice(0, 300) },
      update: { userId, p256dh: sub.p256dh, auth: sub.auth, userAgent: userAgent?.slice(0, 300) },
    });
    return { success: true };
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.prisma.webPushSubscription.deleteMany({ where: { userId, endpoint } });
    return { success: true };
  }

  /** How many devices this person has registered. */
  count(userId: string) {
    return this.prisma.webPushSubscription.count({ where: { userId } });
  }

  /** Sends to every registered browser of the person. Never throws; dead subscriptions are removed. */
  async sendToUser(userId: string, msg: WebPushMessage): Promise<number> {
    try {
      const subs = await this.prisma.webPushSubscription.findMany({ where: { userId } });
      if (subs.length === 0) return 0;
      const keys = await this.loadKeys();
      const details = { vapidDetails: { subject: process.env.WEB_PUSH_SUBJECT ?? 'mailto:admin@pulse.econz.cloud', publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 60 * 60 * 2, urgency: 'high' as const };
      const payload = JSON.stringify({ title: msg.title, body: msg.body.slice(0, 400), url: msg.url, tag: msg.tag });
      let delivered = 0;
      await Promise.all(
        subs.map(async (s) => {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, details);
            delivered++;
            await this.prisma.webPushSubscription.update({ where: { id: s.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
          } catch (err) {
            const status = (err as { statusCode?: number }).statusCode;
            if (status === 404 || status === 410) {
              await this.prisma.webPushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
            } else {
              this.logger.warn(`Web push to ${userId} failed (${status ?? 'no status'}): ${(err as Error).message}`);
            }
          }
        }),
      );
      return delivered;
    } catch (err) {
      this.logger.warn(`Web push for ${userId} skipped: ${(err as Error).message}`);
      return 0;
    }
  }
}
