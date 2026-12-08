import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { uuidSchema, type NotificationItem, type NotificationList } from '@grantly/shared';
import { withOrg } from '../db/client';
import { notifications } from '../db/schema';
import { notFound } from '../lib/errors';
import { syncReminders } from '../lib/recurring';
import { iso, isoOrNull } from '../lib/time';

export default async function notificationRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/notifications', async (req): Promise<NotificationList> =>
    withOrg(db, req.auth.organizationId, async (tx) => {
      await syncReminders(tx, req.auth.organizationId);
      const rows = await tx
        .select()
        .from(notifications)
        .where(eq(notifications.userId, req.auth.userId))
        .orderBy(sql`${notifications.createdAt} desc`)
        .limit(50);
      const [unread] = await tx.execute<{ count: number }>(
        sql`select count(*)::int as count from app.notifications where user_id = ${req.auth.userId} and read_at is null`,
      );
      return {
        unread: unread?.count ?? 0,
        items: rows.map(
          (n): NotificationItem => ({
            id: n.id,
            type: n.type as NotificationItem['type'],
            message: n.message,
            entityType: n.entityType,
            entityId: n.entityId,
            grantId: n.grantId,
            readAt: isoOrNull(n.readAt),
            createdAt: iso(n.createdAt),
          }),
        ),
      };
    }),
  );

  app.post('/notifications/:id/read', async (req) => {
    const id = uuidSchema.parse((req.params as { id: string }).id);
    await withOrg(db, req.auth.organizationId, async (tx) => {
      const updated = await tx
        .update(notifications)
        .set({ readAt: new Date().toISOString() })
        .where(and(eq(notifications.id, id), eq(notifications.userId, req.auth.userId)))
        .returning({ id: notifications.id });
      if (!updated.length) throw notFound('Notification');
    });
    return { ok: true };
  });

  app.post('/notifications/read-all', async (req) => {
    await withOrg(db, req.auth.organizationId, (tx) =>
      tx
        .update(notifications)
        .set({ readAt: new Date().toISOString() })
        .where(and(eq(notifications.userId, req.auth.userId), isNull(notifications.readAt))),
    );
    return { ok: true };
  });
}
