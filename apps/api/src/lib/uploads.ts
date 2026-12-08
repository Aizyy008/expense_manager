import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { OrgSettings } from '@grantly/shared';
import { processUpload, type IncomingFile, type ProcessedFile } from './images';
import { assertUploadsAllowed } from './usage';

export interface StoredFile extends ProcessedFile {
  storagePath: string;
  originalPath: string | null;
  sizeBytes: number;
}

export async function prepareAndStore(
  app: FastifyInstance,
  org: OrgSettings,
  folder: string,
  incoming: IncomingFile[],
  allowPdf: boolean,
): Promise<StoredFile[]> {
  if (!incoming.length) return [];
  const processed: ProcessedFile[] = [];
  for (const file of incoming) {
    processed.push(
      await processUpload(file, {
        maxEdge: org.imageMaxEdge,
        quality: org.imageQuality,
        keepOriginal: org.keepOriginalReceipts,
        allowPdf,
      }),
    );
  }
  const bytes = processed.reduce((n, p) => n + p.buffer.length + (p.original?.buffer.length ?? 0), 0);
  await assertUploadsAllowed(app.deps.db, app.deps.env.STORAGE_BUCKET, org, bytes);
  const stored: StoredFile[] = [];
  try {
    for (const p of processed) {
      const id = randomUUID();
      const storagePath = `${folder}/${id}.${p.extension}`;
      await app.deps.storage.put(storagePath, p.buffer, p.mimeType);
      let originalPath: string | null = null;
      stored.push({ ...p, storagePath, originalPath, sizeBytes: p.buffer.length });
      if (p.original) {
        originalPath = `${folder}/originals/${id}.${p.original.extension}`;
        await app.deps.storage.put(originalPath, p.original.buffer, p.original.mimeType);
        stored[stored.length - 1]!.originalPath = originalPath;
      }
    }
  } catch (err) {
    await removeStored(app, stored);
    throw err;
  }
  return stored;
}

export async function removeStored(app: FastifyInstance, stored: StoredFile[]): Promise<void> {
  const paths = stored.flatMap((s) => [s.storagePath, ...(s.originalPath ? [s.originalPath] : [])]);
  await app.deps.storage.remove(paths).catch(() => undefined);
}

export async function rollbackOnError<T>(app: FastifyInstance, stored: StoredFile[], fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    await removeStored(app, stored);
    throw err;
  }
}
