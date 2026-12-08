import type { SupabaseClient } from '@supabase/supabase-js';
import { ATTACHMENT_MIME, MAX_UPLOAD_BYTES } from '@grantly/shared';

export interface FileStorage {
  put(path: string, body: Buffer, contentType: string): Promise<void>;
  remove(paths: string[]): Promise<void>;
  signedUrl(path: string, expiresInSeconds: number, downloadName?: string): Promise<string>;
  download(path: string): Promise<Buffer>;
  ensureBucket(): Promise<void>;
}

export class SupabaseStorage implements FileStorage {
  constructor(
    private readonly client: SupabaseClient,
    private readonly bucket: string,
  ) {}

  async ensureBucket(): Promise<void> {
    const { data } = await this.client.storage.getBucket(this.bucket);
    if (data) {
      if (data.public) await this.client.storage.updateBucket(this.bucket, { public: false });
      return;
    }
    const { error } = await this.client.storage.createBucket(this.bucket, {
      public: false,
      fileSizeLimit: MAX_UPLOAD_BYTES,
      allowedMimeTypes: [...ATTACHMENT_MIME],
    });
    if (error && !/already exists/i.test(error.message)) throw new Error(`Storage bucket setup failed: ${error.message}`);
  }

  async put(path: string, body: Buffer, contentType: string): Promise<void> {
    const { error } = await this.client.storage.from(this.bucket).upload(path, body, {
      contentType,
      upsert: false,
      cacheControl: 'private, max-age=0',
    });
    if (error) throw new Error(`Upload failed: ${error.message}`);
  }

  async remove(paths: string[]): Promise<void> {
    if (!paths.length) return;
    await this.client.storage.from(this.bucket).remove(paths);
  }

  async signedUrl(path: string, expiresInSeconds: number, downloadName?: string): Promise<string> {
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .createSignedUrl(path, expiresInSeconds, downloadName ? { download: downloadName } : undefined);
    if (error || !data) throw new Error(`Could not create a link: ${error?.message ?? 'unknown error'}`);
    return data.signedUrl;
  }

  async download(path: string): Promise<Buffer> {
    const { data, error } = await this.client.storage.from(this.bucket).download(path);
    if (error || !data) throw new Error(`Download failed: ${error?.message ?? 'unknown error'}`);
    return Buffer.from(await data.arrayBuffer());
  }
}
