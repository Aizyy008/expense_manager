import { sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { transactionQuerySchema, type ActivityEntry, type Paged } from '@grantly/shared';
import { withOrg } from '../db/client';
import { grantVisibleSql, hasPermission, requirePermission } from '../lib/access';
import { iso } from '../lib/time';
import { queryTransactions } from '../lib/transactions';

const activityQuery = z.object({
  grantId: z.string().uuid().optional(),
  entityId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

function changesOf(before: unknown, after: unknown): ActivityEntry['changes'] {
  const b = (before && typeof before === 'object' ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === 'object' ? after : {}) as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(b), ...Object.keys(a)]));
  return keys.map((field) => ({ field, before: b[field] ?? null, after: a[field] ?? null }));
}

export default async function activityRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/transactions', async (req) => {
    const query = transactionQuerySchema.parse(req.query);
    return withOrg(db, req.auth.organizationId, (tx) =>
      queryTransactions(tx, req.auth, query, { includeDeleted: hasPermission(req.auth, 'expense.restore') }),
    );
  });

  app.get('/activity', async (req): Promise<Paged<ActivityEntry>> => {
    const q = activityQuery.parse(req.query);
    const own = !hasPermission(req.auth, 'activity.view');
    if (own && !q.entityId) requirePermission(req.auth, 'activity.view');
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const conditions: SQL[] = [sql`(l.grant_id is null or ${grantVisibleSql(req.auth, sql`l.grant_id`)})`];
      if (q.grantId) conditions.push(sql`l.grant_id = ${q.grantId}`);
      if (q.entityId) conditions.push(sql`l.entity_id = ${q.entityId}`);
      if (own) conditions.push(sql`l.action not in ('receipt.viewed', 'file.viewed')`);
      const rows = await tx.execute<Record<string, unknown>>(sql`
        select l.id, l.action, l.entity_type, l.entity_id, l.grant_id, g.name as grant_name, coalesce(u.name, 'System') as actor_name,
               l.summary, l.before_json, l.after_json, l.created_at, count(*) over()::int as total_count
        from app.activity_logs l
        left join app.users u on u.id = l.actor_id
        left join app.grants g on g.id = l.grant_id
        where ${sql.join(conditions, sql` and `)}
        order by l.created_at desc
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}
      `);
      return {
        items: rows.map((r) => ({
          id: String(r.id),
          action: String(r.action),
          entityType: String(r.entity_type),
          entityId: (r.entity_id as string | null) ?? null,
          grantId: (r.grant_id as string | null) ?? null,
          grantName: (r.grant_name as string | null) ?? null,
          actorName: String(r.actor_name),
          summary: String(r.summary),
          changes: changesOf(r.before_json, r.after_json),
          createdAt: iso(r.created_at),
        })),
        page: q.page,
        pageSize: q.pageSize,
        total: rows.length ? Number(rows[0]!.total_count) : 0,
      };
    });
  });
}
