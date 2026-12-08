import { sql } from 'drizzle-orm';
import type { NotificationType, Permission } from '@grantly/shared';
import type { Executor } from '../db/client';

export interface NotifyInput {
  organizationId: string;
  userIds: string[];
  type: NotificationType;
  message: string;
  entityType?: string | null;
  entityId?: string | null;
  grantId?: string | null;
  dedupeKey?: string | null;
  createdBy?: string | null;
  excludeUserId?: string | null;
}

export async function notify(tx: Executor, input: NotifyInput): Promise<void> {
  const recipients = Array.from(new Set(input.userIds)).filter((id) => id && id !== input.excludeUserId);
  for (const userId of recipients) {
    await tx.execute(sql`
      insert into app.notifications (organization_id, user_id, type, message, entity_type, entity_id, grant_id, dedupe_key, created_by)
      values (${input.organizationId}, ${userId}, ${input.type}, ${input.message.slice(0, 500)}, ${input.entityType ?? null},
              ${input.entityId ?? null}, ${input.grantId ?? null}, ${input.dedupeKey ?? null}, ${input.createdBy ?? null})
      on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing
    `);
  }
}

export async function usersWithPermission(tx: Executor, grantId: string, permissions: Permission[]): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(sql`
    select u.id
    from app.users u
    join app.roles r on r.id = u.role_id
    join app.grants g on g.id = ${grantId}
    where u.is_active
      and (r.is_system or r.permissions && ${`{${permissions.join(',')}}`}::text[])
      and (r.is_system or 'grant.viewAll' = any(r.permissions) or g.visibility = 'all'
           or exists (select 1 from app.grant_members gm where gm.grant_id = g.id and gm.user_id = u.id))
  `);
  return rows.map((r) => r.id);
}
