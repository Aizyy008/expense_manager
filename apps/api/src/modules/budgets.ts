import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { budgetsUpsertSchema, formatMoney, uuidSchema, type GrantBudget } from '@grantly/shared';
import { withOrg } from '../db/client';
import { budgets, categories } from '../db/schema';
import { assertGrantWritable, getAccessibleGrant, requirePermission } from '../lib/access';
import { logActivity } from '../lib/activity';
import { computeBudget } from '../lib/budget';
import { badRequest } from '../lib/errors';

const idParam = (params: unknown) => uuidSchema.parse((params as { id: string }).id);

export default async function budgetRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/grants/:id/budgets', async (req): Promise<GrantBudget> => {
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const grant = await getAccessibleGrant(tx, req.auth, id);
      return computeBudget(tx, req.auth.organizationId, grant.id, grant.currency);
    });
  });

  app.put('/grants/:id/budgets', async (req): Promise<GrantBudget> => {
    requirePermission(req.auth, 'budget.manage');
    const id = idParam(req.params);
    const input = budgetsUpsertSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const grant = await getAccessibleGrant(tx, req.auth, id, { forUpdate: true });
      assertGrantWritable(grant);
      const ids = input.items.map((i) => i.categoryId);
      if (ids.length) {
        const found = await tx.select({ id: categories.id }).from(categories).where(inArray(categories.id, ids));
        if (found.length !== ids.length) throw badRequest('One of the categories no longer exists');
      }
      const existing = await tx.select().from(budgets).where(eq(budgets.grantId, grant.id));
      const named = new Set([...ids, ...existing.map((b) => b.categoryId)]);
      const nameRows = named.size ? await tx.select({ id: categories.id, name: categories.name }).from(categories).where(inArray(categories.id, [...named])) : [];
      const nameOf = new Map(nameRows.map((r) => [r.id, r.name]));
      const label = (categoryId: string) => nameOf.get(categoryId) ?? 'Removed category';
      const before = Object.fromEntries(existing.map((b) => [label(b.categoryId), formatMoney(b.plannedAmount, grant.currency)]));
      const keep = new Set(ids);
      const removed = existing.filter((b) => !keep.has(b.categoryId)).map((b) => b.id);
      if (removed.length) await tx.delete(budgets).where(and(eq(budgets.grantId, grant.id), inArray(budgets.id, removed)));
      for (const item of input.items) {
        await tx.execute(sql`
          insert into app.budgets (organization_id, grant_id, category_id, planned_amount, created_by, updated_by)
          values (${req.auth.organizationId}, ${grant.id}, ${item.categoryId}, ${item.plannedAmount}::numeric, ${req.auth.userId}, ${req.auth.userId})
          on conflict (grant_id, category_id) do update set planned_amount = excluded.planned_amount, updated_by = excluded.updated_by
        `);
      }
      const after = Object.fromEntries(input.items.map((i) => [label(i.categoryId), formatMoney(i.plannedAmount, grant.currency)]));
      const changed = JSON.stringify(before) !== JSON.stringify(after);
      const result = await computeBudget(tx, req.auth.organizationId, grant.id, grant.currency);
      if (changed) {
        await logActivity(tx, req.auth, {
          action: 'budget.updated',
          entityType: 'grant',
          entityId: grant.id,
          grantId: grant.id,
          summary: `${req.auth.name} updated the budget plan for ${grant.name} (${formatMoney(result.totalPlanned, grant.currency)} across ${input.items.length} categor${input.items.length === 1 ? 'y' : 'ies'})`,
          before,
          after,
        });
      }
      return result;
    });
  });
}
