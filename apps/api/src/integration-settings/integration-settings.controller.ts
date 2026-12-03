import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import { IsObject, IsOptional, IsString } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { encryptSecret } from '../common/crypto/kms.util';
import { MailService } from '../notifications/mail/mail.service';

class UpsertIntegrationSettingDto {
  // NOTE: every property needs a class-validator decorator — the global
  // ValidationPipe runs with whitelist:true, which silently strips any
  // undecorated property before it reaches the controller.
  @IsObject()
  config!: Record<string, unknown>;

  @IsOptional()
  @IsString()
  secret?: string;
}

/** The integrations this controller knows how to store. Anything else is rejected rather than silently saved. */
const KNOWN_KEYS = ['smtp']; // email is the only integration (Slack was removed)

const HOST_PATTERN = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
// "name@example.com" or "Display Name <name@example.com>".
const FROM_PATTERN = /^(?:[^<>@]+<)?[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>?$/;

/** Checks and normalises the SMTP settings so a typo is caught on save instead of at the first failed email. */
function validateSmtpConfig(raw: Record<string, unknown>) {
  const host = String(raw.host ?? '').trim();
  if (!host || !HOST_PATTERN.test(host)) throw new BadRequestException('Enter the SMTP host name, e.g. smtp-relay.gmail.com.');
  const port = Number(raw.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestException('The port must be a whole number between 1 and 65535.');
  const fromAddress = String(raw.from_address ?? '').trim();
  if (!FROM_PATTERN.test(fromAddress)) throw new BadRequestException('Enter a valid From address, e.g. noreply@yourcompany.com.');
  return {
    host,
    port,
    from_address: fromAddress,
    use_tls: raw.use_tls !== false,
    // A login is optional (IP-allow-listed relay), so an empty username is valid.
    username: String(raw.username ?? '').trim(),
  };
}

/**
 * Admin-configurable operational settings (SMTP, future integrations) — DB-stored and
 * KMS-encrypted, editable at runtime with no redeploy, per docs/01-ARCHITECTURE.md §2.9a.
 */
@ApiTags('integration-settings')
@Controller('integration-settings')
export class IntegrationSettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  private assertKnown(key: string) {
    if (!KNOWN_KEYS.includes(key)) throw new NotFoundException(`Unknown integration "${key}"`);
  }

  @Get(':key')
  @RequirePermission('integration_settings.manage')
  async get(@Param('key') key: string) {
    this.assertKnown(key);
    const setting = await this.prisma.integrationSetting.findUnique({ where: { key } });
    if (!setting) return { key, config: {}, has_secret: false };
    // encrypted_config is never returned decrypted to the client, per 02-DATA-MODEL.md §2.1a.
    return { key: setting.key, config: setting.config, has_secret: !!setting.encryptedConfig, updated_at: setting.updatedAt };
  }

  @Put(':key')
  @RequirePermission('integration_settings.manage')
  async upsert(
    @CurrentUser() user: AccessTokenPayload,
    @Param('key') key: string,
    @Body() dto: UpsertIntegrationSettingDto,
  ) {
    this.assertKnown(key);
    let config: Record<string, unknown> = dto.config;
    if (key === 'smtp') {
      config = validateSmtpConfig(dto.config);
      // Sending with a login needs a password: one in this request, or one saved earlier.
      if (config.username && !dto.secret) {
        const existing = await this.prisma.integrationSetting.findUnique({ where: { key }, select: { encryptedConfig: true } });
        if (!existing?.encryptedConfig) throw new BadRequestException('Enter the SMTP password — a username is set, so a password is required.');
      }
    }
    const setting = await this.prisma.integrationSetting.upsert({
      where: { key },
      update: {
        config: config as Prisma.InputJsonValue,
        ...(dto.secret ? { encryptedConfig: encryptSecret(dto.secret) } : {}),
        updatedById: user.sub,
      },
      create: {
        key,
        config: config as Prisma.InputJsonValue,
        encryptedConfig: dto.secret ? encryptSecret(dto.secret) : null,
        updatedById: user.sub,
      },
    });
    return { key: setting.key, config: setting.config, has_secret: !!setting.encryptedConfig };
  }

  @Post(':key/test')
  @RequirePermission('integration_settings.manage')
  async test(@CurrentUser() user: AccessTokenPayload, @Param('key') key: string) {
    this.assertKnown(key);
    if (key === 'smtp') {
      // Send the test to the admin who clicked the button so they can actually confirm delivery.
      try {
        await this.mail.send(
          user.email,
          'Pulse test email',
          'SMTP is configured correctly — this is a test message from Pulse.',
          [],
          { throwOnError: true, ignoreWindow: true }, // the admin pressed the button: it is sent now
        );
      } catch (err) {
        return { success: false, message: `Could not send: ${(err as Error).message}` };
      }
      return { success: true, message: `Test email sent to ${user.email}.` };
    }
    return { success: false, message: `No test handler for integration "${key}"` };
  }
}
