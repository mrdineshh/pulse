import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';

/**
 * Envelope encryption for Admin-UI-configured secrets (docs/01-ARCHITECTURE.md §2.9a) —
 * e.g. the SMTP password on IntegrationSetting.encrypted_config.
 *
 * Key material comes from SECRETS_ENCRYPTION_KEY (supply it from Secret Manager in production).
 * DEV_KMS_FALLBACK_KEY / the built-in development key remain as a *decrypt-only-compatible*
 * fallback so values stored before a real key was configured still open; once
 * SECRETS_ENCRYPTION_KEY is set, new values are written with it, and old ones are read with the
 * legacy key until they're re-saved.
 */
const LEGACY_DEV_KEY = 'dev-only-32-byte-fallback-key!!';

function deriveKey(material: string): Buffer {
  return scryptSync(material, 'taskapp-kms-salt', 32);
}

function primaryKey(): Buffer {
  return deriveKey(process.env.SECRETS_ENCRYPTION_KEY ?? process.env.DEV_KMS_FALLBACK_KEY ?? LEGACY_DEV_KEY);
}

function legacyKey(): Buffer {
  return deriveKey(process.env.DEV_KMS_FALLBACK_KEY ?? LEGACY_DEV_KEY);
}

export function usingDefaultEncryptionKey(): boolean {
  return !process.env.SECRETS_ENCRYPTION_KEY && !process.env.DEV_KMS_FALLBACK_KEY;
}

export function encryptSecret(plaintext: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', primaryKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]);
}

function decryptWith(key: Buffer, blob: Buffer): string {
  const iv = blob.subarray(0, 12);
  const authTag = blob.subarray(12, 28);
  const ciphertext = blob.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function decryptSecret(blob: Buffer): string {
  try {
    return decryptWith(primaryKey(), blob);
  } catch (primaryError) {
    // Written before SECRETS_ENCRYPTION_KEY was configured.
    try {
      return decryptWith(legacyKey(), blob);
    } catch {
      throw primaryError;
    }
  }
}
