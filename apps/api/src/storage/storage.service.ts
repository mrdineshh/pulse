import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Storage } from '@google-cloud/storage';
import type { Readable } from 'stream';
import { MAX_ATTACHMENT_SIZE_BYTES } from '@taskapp/shared-types';

/**
 * GCS-backed file storage for task and review attachments.
 *
 * Files are streamed through the API in both directions rather than handed out as signed URLs:
 * every download is authorised against the owning task's department scope at request time, and
 * the Cloud Run service account only needs object read/write on the bucket — no
 * iam.serviceAccounts.signBlob permission, which signed URLs require.
 *
 * Cloud Run service account needs: roles/storage.objectAdmin on the bucket.
 * Bucket name from env GCS_ATTACHMENTS_BUCKET.
 */
@Injectable()
export class StorageService {
  private readonly storage: Storage;
  private readonly bucket: string;

  static readonly ALLOWED_MIME_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip',
    'application/json',
    'text/plain',
    'text/csv',
  ]);

  static readonly MAX_SIZE_BYTES = MAX_ATTACHMENT_SIZE_BYTES;

  constructor(private readonly config: ConfigService) {
    this.storage = new Storage();
    this.bucket = this.config.get<string>('GCS_ATTACHMENTS_BUCKET') ?? 'taskapp-attachments-testing-sujeeth';
  }

  /** Throws a 400 when the file's declared type or size isn't acceptable. */
  assertAcceptable(contentType: string, sizeBytes: number): void {
    if (!StorageService.ALLOWED_MIME_TYPES.has(contentType)) {
      throw new BadRequestException(`File type "${contentType}" is not allowed`);
    }
    if (sizeBytes <= 0) {
      throw new BadRequestException('File is empty');
    }
    if (sizeBytes > StorageService.MAX_SIZE_BYTES) {
      throw new BadRequestException(`File exceeds the ${Math.round(StorageService.MAX_SIZE_BYTES / (1024 * 1024))} MB size limit`);
    }
  }

  /** Writes a file to the bucket. */
  async putObject(storagePath: string, data: Buffer, contentType: string): Promise<void> {
    this.assertAcceptable(contentType, data.length);
    await this.storage.bucket(this.bucket).file(storagePath).save(data, {
      contentType,
      resumable: false,
      metadata: { cacheControl: 'private, max-age=0' },
    });
  }

  /** Opens a read stream for an object, or throws 404 if it isn't in the bucket. */
  async openReadStream(storagePath: string): Promise<Readable> {
    const file = this.storage.bucket(this.bucket).file(storagePath);
    const [exists] = await file.exists();
    if (!exists) throw new NotFoundException('Attachment not found in storage');
    return file.createReadStream();
  }

  async exists(storagePath: string): Promise<boolean> {
    const [exists] = await this.storage.bucket(this.bucket).file(storagePath).exists();
    return exists;
  }

  /** Soft-delete: move object to a quarantine prefix rather than hard-delete. */
  async softDelete(storagePath: string): Promise<void> {
    const src = this.storage.bucket(this.bucket).file(storagePath);
    const [exists] = await src.exists();
    if (!exists) return;
    await src.copy(this.storage.bucket(this.bucket).file(`_deleted/${storagePath}`));
    await src.delete();
  }
}
