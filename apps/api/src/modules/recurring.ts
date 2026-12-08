import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  formatMoney,
  recurringCreateSchema,
  recurringUpdateSchema,
  uuidSchema,
  type RecurringFrequency,
  type RecurringItem,
} from '@grantly/shared';
import { withOrg, type Executor } from '../db/client';
import { categories, paymentMethods, recurringExpenses } from '../db/schema';
import { assertGrantWritable, getAccessibleGrant, grantVisibleSql, requirePermission } from '../lib/access';
import type { AuthContext } from '../lib/context';
import { diff, logActivity } from '../lib/activity';
import { assertActiveCurrency } from '../lib/currency';
import { badRequest, notFound } from '../lib/errors';
import { longDate, nextOccurrence, syncReminders } from '../lib/recurring';
import { fixed } from '../lib/decimal';

const idParam = (params: unknown) => uuidSchema.parse((params as { id: string }).id);

async function list(tx: Executor, auth: AuthContext, filter: { grantId?: string; id?: string; dueOnly?: boolean }): Promise<RecurringItem[]> {
  const rows = await tx.execute<Record<string, unknown>>(sql`
    select r.id, r.grant_id, g.name as grant_name, r.title, r.amount::text as amount, r.currency, r.category_id,
           c.name as category_name, r.payment_method_id, pm.name as payment_method_name, r.description, r.frequency,
           r.next_due_on::text as next_due_on, r.is_active, (r.is_active and r.next_due_on <= current_date) as is_due,
           u.name as created_by_name
    from app.recurring_expenses r
    join app.grants g on g.id = r.grant_id
    join app.categories c on c.id = r.category_id
    join app.users u on u.id = r.created_by
    left join app.payment_methods pm on pm.id = r.payment_method_id
    where ${grantVisibleSql(auth, sql`r.grant_id`)}
    ${filter.grantId ? sql`and r.grant_id = ${filter.grantId}` : sql``}
    ${filter.id ? sql`and r.id = ${filter.id}` : sql``}
    ${filter.dueOnly ? sql`and r.is_active and r.next_due_on <= current_date and g.status <> 'archived'` : sql``}
    order by r.is_active desc, r.next_due_on asc, r.title
  `);
  return rows.map((r) => ({
    id: String(r.id),
    grantId: String(r.grant_id),
    grantName: String(r.grant_name),
    title: String(r.title),
    amount: fixed(r.amount as string),
    currency: String(r.currency),
    categoryId: String(r.category_id),
    categoryName: String(r.category_name),
    paymentMethodId: (r.payment_method_id as string | null) ?? null,
    paymentMethodName: (r.payment_method_name as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    frequency: r.frequency as RecurringFrequency,
    nextDueOn: String(r.next_due_on),
    isActive: Boolean(r.is_active),
    isDue: Boolean(r.is_due),
    createdByName: String(r.created_by_name),
  }));
}

async function assertRefs(tx: Executor, input: { categoryId?: string; paymentMethodId?: string | null; currency?: string }) {
  if (input.categoryId) {
    const [c] = await tx.select().from(categories).where(eq(categories.id, input.categoryId));
    if (!c || !c.isActive) throw badRequest('Please choose an active category', { categoryId: 'Please choose an active category' });
  }
  if (input.paymentMethodId) {
    const [m] = await tx.select().from(paymentMethods).where(eq(paymentMethods.id, input.paymentMethodId));
    if (!m || !m.isActive) throw badRequest('Please choose an active payment method', { paymentMethodId: 'Please choose an active payment method' });
  }
  if (input.currency) await assertActiveCurrency(tx, input.currency);
}

export async function dueReminderCount(tx: Executor, auth: AuthContext, grantId: string | null): Promise<number> {
  const [row] = await tx.execute<{ count: number }>(sql`
    select count(*)::int as count from app.recurring_expenses r join app.grants g on g.id = r.grant_id
    where r.is_active and r.next_due_on <= current_date and g.status <> 'archived'
      and ${grantVisibleSql(auth, sql`r.grant_id`)} ${grantId ? sql`and r.grant_id = ${grantId}` : sql``}
  `);
  return row?.count ?? 0;
}

export default async function recurringRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/recurring', async (req) => {
    const q = req.query as { grantId?: string; due?: string };
    const grantId = q.grantId ? uuidSchema.parse(q.grantId) : undefined;
    return withOrg(db, req.auth.organizationId, async (tx) => {
      await syncReminders(tx, req.auth.organizationId);
      return list(tx, req.auth, { grantId, dueOnly: q.due === 'true' });
    });
  });

  app.post('/recurring', async (req, reply) => {
    requirePermission(req.auth, 'recurring.manage');
    const input = recurringCreateSchema.parse(req.body);
    const created = await withOrg(db, req.auth.organizationId, async (tx) => {
      const grant = await getAccessibleGrant(tx, req.auth, input.grantId);
      assertGrantWritable(grant);
      await assertRefs(tx, input);
      const [row] = await tx
        .insert(recurringExpenses)
        .values({
          organizationId: req.auth.organizationId,
          grantId: grant.id,
          categoryId: input.categoryId,
          title: input.title,
          amount: input.amount,
          currency: input.currency,
          paymentMethodId: input.paymentMethodId ?? null,
          description: input.description ?? null,
          frequency: input.frequency,
          nextDueOn: input.nextDueOn,
          createdBy: req.auth.userId,
        })
        .returning({ id: recurringExpenses.id });
      await logActivity(tx, req.auth, {
        action: 'recurring.created',
        entityType: 'recurring',
        entityId: row!.id,
        grantId: grant.id,
        summary: `${req.auth.name} set up a ${input.frequency} reminder for ${input.title} (${formatMoney(input.amount, input.currency)}) on ${grant.name}`,
        after: { ...input },
      });
      return (await list(tx, req.auth, { id: row!.id }))[0];
    });
    reply.status(201);
    return created;
  });

  app.patch('/recurring/:id', async (req) => {
    requirePermission(req.auth, 'recurring.manage');
    const id = idParam(req.params);
    const input = recurringUpdateSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [before] = await tx.select().from(recurringExpenses).where(eq(recurringExpenses.id, id));
      if (!before) throw notFound('Reminder');
      const grant = await getAccessibleGrant(tx, req.auth, before.grantId);
      assertGrantWritable(grant);
      await assertRefs(tx, {
        categoryId: input.categoryId !== before.categoryId ? input.categoryId : undefined,
        paymentMethodId: input.paymentMethodId !== before.paymentMethodId ? input.paymentMethodId : undefined,
        currency: input.currency !== before.currency ? input.currency : undefined,
      });
      const values = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      const changes = diff(before as unknown as Record<string, unknown>, values);
      if (changes) {
        await tx.update(recurringExpenses).set({ ...values, updatedBy: req.auth.userId }).where(eq(recurringExpenses.id, id));
        await logActivity(tx, req.auth, {
          action: 'recurring.updated',
          entityType: 'recurring',
          entityId: id,
          grantId: grant.id,
          summary:
            input.isActive === false
              ? `${req.auth.name} stopped the reminder for ${before.title}`
              : `${req.auth.name} edited the reminder for ${before.title}`,
          ...changes,
        });
      }
      return (await list(tx, req.auth, { id }))[0];
    });
  });

  app.post('/recurring/:id/skip', async (req) => {
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx.select().from(recurringExpenses).where(eq(recurringExpenses.id, id)).for('update');
      if (!row || !row.isActive) throw notFound('Reminder');
      const grant = await getAccessibleGrant(tx, req.auth, row.grantId);
      if (row.createdBy !== req.auth.userId) requirePermission(req.auth, 'recurring.manage');
      const next = nextOccurrence(row.nextDueOn, row.frequency as RecurringFrequency);
      await tx.update(recurringExpenses).set({ nextDueOn: next, updatedBy: req.auth.userId }).where(eq(recurringExpenses.id, id));
      await logActivity(tx, req.auth, {
        action: 'recurring.skipped',
        entityType: 'recurring',
        entityId: id,
        grantId: grant.id,
        summary: `${req.auth.name} skipped ${row.title} due on ${longDate(row.nextDueOn)}; next reminder on ${longDate(next)}`,
        before: { nextDueOn: row.nextDueOn },
        after: { nextDueOn: next },
      });
      return (await list(tx, req.auth, { id }))[0];
    });
  });
}
