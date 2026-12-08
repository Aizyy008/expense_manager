import { sql } from 'drizzle-orm';
import type { Usage } from '@grantly/shared';
import type { Database } from '../db/client';
import { badRequest } from './errors';

interface OrgLimits {
  storageLimitMb: number;
  databaseLimitMb: number;
  warnPercent: number;
  criticalPercent: number;
}

export async function computeUsage(db: Database, bucket: string, limits: OrgLimits): Promise<Usage> {
  const [storage] = await db.execute<{ used: string; files: string }>(sql`
    select coalesce(sum((metadata->>'size')::bigint), 0)::text as used, count(*)::text as files
    from storage.objects where bucket_id = ${bucket}
  `).catch(async () =>
    db.execute<{ used: string; files: string }>(sql`
      select (coalesce((select sum(size_bytes) from app.expense_attachments), 0)
            + coalesce((select sum(size_bytes) from app.files), 0))::text as used,
             ((select count(*) from app.expense_attachments) + (select count(*) from app.files))::text as files
    `),
  );
  const [database] = await db.execute<{ size: string }>(sql`select pg_database_size(current_database())::text as size`);
  const storageLimit = limits.storageLimitMb * 1024 * 1024;
  const databaseLimit = limits.databaseLimitMb * 1024 * 1024;
  const storageUsed = Number(storage?.used ?? 0);
  const databaseUsed = Number(database?.size ?? 0);
  const storageRatio = storageLimit ? storageUsed / storageLimit : 0;
  const databaseRatio = databaseLimit ? databaseUsed / databaseLimit : 0;
  const worst = Math.max(storageRatio, databaseRatio);
  const level: Usage['level'] =
    worst >= 1 ? 'full' : worst >= limits.criticalPercent / 100 ? 'critical' : worst >= limits.warnPercent / 100 ? 'warning' : 'ok';
  return {
    storage: { usedBytes: storageUsed, limitBytes: storageLimit, ratio: storageRatio, files: Number(storage?.files ?? 0) },
    database: { usedBytes: databaseUsed, limitBytes: databaseLimit, ratio: databaseRatio },
    uploadsBlocked: storageRatio >= 1 || databaseRatio >= 1,
    level,
  };
}

export async function assertUploadsAllowed(db: Database, bucket: string, limits: OrgLimits, incomingBytes: number): Promise<void> {
  if (incomingBytes <= 0) return;
  const usage = await computeUsage(db, bucket, limits);
  if (usage.uploadsBlocked || usage.storage.usedBytes + incomingBytes > usage.storage.limitBytes) {
    throw badRequest(
      'The free storage limit has been reached, so new files cannot be uploaded. Your records are safe. Please ask the admin to free up space or raise the limit in Settings.',
    );
  }
}
