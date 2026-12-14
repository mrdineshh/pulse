import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { WebPushMessage } from './web-push.service';

/** Firebase answers with one of these when a phone no longer exists (app removed, token renewed): the row is then deleted. */
const DEAD_TOKEN_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

export type DevicePlatform = 'android' | 'ios';

/**
 * Push alerts to the Pulse phone app (Firebase Cloud Messaging; Firebase hands iPhone alerts on to Apple). This is the only push Pulse sends
 * (browsers alert from the open tab). A person may have several phones. The message carries the in-app address, so tapping the alert opens the right page in the app.
 */
@Injectable()
export class DevicePushService {
  private readonly logger = new Logger(DevicePushService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** A phone registers (or re-registers: the same token moving to another person's sign-in simply changes hands). */
  async register(userId: string, device: { token: string; platform: DevicePlatform; appVersion?: string }) {
    await this.prisma.devicePushToken.upsert({
      where: { token: device.token },
      create: { userId, token: device.token, platform: device.platform, appVersion: device.appVersion?.slice(0, 40) },
      update: { userId, platform: device.platform, appVersion: device.appVersion?.slice(0, 40) },
    });
    return { success: true };
  }

  async unregister(userId: string, token: string) {
    await this.prisma.devicePushToken.deleteMany({ where: { userId, token } });
    return { success: true };
  }

  /** How many phones this person has registered. */
  count(userId: string) {
    return this.prisma.devicePushToken.count({ where: { userId } });
  }

  /** The Firebase messaging client; its own method so a test can replace it. Firebase is loaded only when a phone really has to be told. */
  protected async messaging() {
    const { getApps, initializeApp, applicationDefault } = await import('firebase-admin/app');
    const { getMessaging } = await import('firebase-admin/messaging');
    const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: process.env.FIREBASE_PROJECT_ID });
    return getMessaging(app);
  }

  /** Sends to every phone of the person. Never throws; dead tokens are removed. Returns how many phones Firebase accepted it for. */
  async sendToUser(userId: string, msg: WebPushMessage): Promise<number> {
    try {
      const devices = await this.prisma.devicePushToken.findMany({ where: { userId }, select: { id: true, token: true } });
      if (devices.length === 0) return 0;
      const messaging = await this.messaging();
      const result = await messaging.sendEachForMulticast({
        tokens: devices.map((d) => d.token),
        notification: { title: msg.title, body: msg.body.slice(0, 400) },
        // the page the tap opens (the app reads this and goes there) and a tag so a new alert never replaces an earlier one
        data: { url: msg.url, tag: msg.tag },
        android: { priority: 'high', notification: { channelId: 'pulse-alerts', tag: msg.tag } },
        apns: { payload: { aps: { sound: 'default' } } },
      });
      const dead: string[] = [];
      const alive: string[] = [];
      result.responses.forEach((r, i) => {
        if (r.success) alive.push(devices[i].id);
        else if (r.error && DEAD_TOKEN_CODES.has(r.error.code)) dead.push(devices[i].id);
        else this.logger.warn(`Phone push to ${userId} failed (${r.error?.code ?? 'no code'}): ${r.error?.message ?? ''}`);
      });
      if (dead.length) await this.prisma.devicePushToken.deleteMany({ where: { id: { in: dead } } }).catch(() => undefined);
      if (alive.length) await this.prisma.devicePushToken.updateMany({ where: { id: { in: alive } }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
      return alive.length;
    } catch (err) {
      this.logger.warn(`Phone push for ${userId} skipped: ${(err as Error).message}`);
      return 0;
    }
  }
}
