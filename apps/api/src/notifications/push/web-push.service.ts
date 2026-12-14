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
 * Browser push registrations. Nothing is sent through them any more (desktop alerts come from the open Pulse tab);
 * old browsers' rows are simply left unused.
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
}
