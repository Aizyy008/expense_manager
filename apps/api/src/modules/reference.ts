import { asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  categoryCreateSchema,
  categoryUpdateSchema,
  currencyCreateSchema,
  currencyUpdateSchema,
  paymentMethodCreateSchema,
  paymentMethodUpdateSchema,
  uuidSchema,
  type Category,
  type CurrencyItem,
  type PaymentMethodItem,
} from '@grantly/shared';
import { withOrg } from '../db/client';
import { categories, currencies, organizations, paymentMethods } from '../db/schema';
import { requirePermission } from '../lib/access';
import { diff, logActivity } from '../lib/activity';
import { badRequest, notFound } from '../lib/errors';

const idParam = (params: unknown) => uuidSchema.parse((params as { id: string }).id);

export default async function referenceRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/categories', async (req): Promise<Category[]> =>
    withOrg(db, req.auth.organizationId, (tx) =>
      tx.execute<Category & Record<string, unknown>>(sql`
        select c.id, c.name, c.is_active as "isActive", c.sort_order as "sortOrder",
               (select count(*)::int from app.expenses e where e.category_id = c.id and e.deleted_at is null) as "usageCount"
        from app.categories c
        order by c.is_active desc, c.sort_order asc, c.name asc
      `),
    ).then((rows) => [...rows]),
  );

  app.post('/categories', async (req, reply) => {
    requirePermission(req.auth, 'category.manage');
    const input = categoryCreateSchema.parse(req.body);
    const created = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [{ next } = { next: 0 }] = await tx.execute<{ next: number }>(
        sql`select coalesce(max(sort_order), 0)::int + 1 as next from app.categories`,
      );
      const [row] = await tx
        .insert(categories)
        .values({ organizationId: req.auth.organizationId, name: input.name, sortOrder: next, createdBy: req.auth.userId })
        .returning();
      await logActivity(tx, req.auth, {
        action: 'category.created',
        entityType: 'category',
        entityId: row!.id,
        summary: `${req.auth.name} added the category ${input.name}`,
      });
      return row!;
    });
    reply.status(201);
    return created;
  });

  app.patch('/categories/:id', async (req) => {
    requirePermission(req.auth, 'category.manage');
    const id = idParam(req.params);
    const input = categoryUpdateSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [before] = await tx.select().from(categories).where(eq(categories.id, id));
      if (!before) throw notFound('Category');
      const [row] = await tx.update(categories).set(input).where(eq(categories.id, id)).returning();
      const changes = diff(before as unknown as Record<string, unknown>, input);
      if (changes) {
        await logActivity(tx, req.auth, {
          action: input.isActive === false ? 'category.deactivated' : 'category.updated',
          entityType: 'category',
          entityId: id,
          summary: `${req.auth.name} updated the category ${row!.name}`,
          ...changes,
        });
      }
      return row;
    });
  });

  app.get('/currencies', async (req): Promise<CurrencyItem[]> =>
    withOrg(db, req.auth.organizationId, (tx) =>
      tx
        .select({ code: currencies.code, name: currencies.name, isActive: currencies.isActive })
        .from(currencies)
        .orderBy(asc(currencies.code)),
    ),
  );

  app.post('/currencies', async (req, reply) => {
    requirePermission(req.auth, 'category.manage');
    const input = currencyCreateSchema.parse(req.body);
    const created = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx
        .insert(currencies)
        .values({ organizationId: req.auth.organizationId, code: input.code, name: input.name, createdBy: req.auth.userId })
        .returning({ code: currencies.code, name: currencies.name, isActive: currencies.isActive });
      await logActivity(tx, req.auth, {
        action: 'currency.created',
        entityType: 'currency',
        summary: `${req.auth.name} added the currency ${input.code}`,
      });
      return row;
    });
    reply.status(201);
    return created;
  });

  app.patch('/currencies/:code', async (req) => {
    requirePermission(req.auth, 'category.manage');
    const code = String((req.params as { code: string }).code).toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) throw notFound('Currency');
    const input = currencyUpdateSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [before] = await tx.select().from(currencies).where(eq(currencies.code, code));
      if (!before) throw notFound('Currency');
      if (input.isActive === false) {
        const [org] = await tx.select().from(organizations).where(eq(organizations.id, req.auth.organizationId));
        if (org?.baseCurrency === code) throw badRequest('The organization base currency cannot be switched off');
      }
      const [row] = await tx
        .update(currencies)
        .set(input)
        .where(eq(currencies.code, code))
        .returning({ code: currencies.code, name: currencies.name, isActive: currencies.isActive });
      const changes = diff(before as unknown as Record<string, unknown>, input);
      if (changes) {
        await logActivity(tx, req.auth, {
          action: 'currency.updated',
          entityType: 'currency',
          summary: `${req.auth.name} updated the currency ${code}`,
          ...changes,
        });
      }
      return row;
    });
  });

  app.get('/payment-methods', async (req): Promise<PaymentMethodItem[]> =>
    withOrg(db, req.auth.organizationId, (tx) =>
      tx
        .select({
          id: paymentMethods.id,
          name: paymentMethods.name,
          isActive: paymentMethods.isActive,
          sortOrder: paymentMethods.sortOrder,
        })
        .from(paymentMethods)
        .orderBy(asc(paymentMethods.sortOrder), asc(paymentMethods.name)),
    ),
  );

  app.post('/payment-methods', async (req, reply) => {
    requirePermission(req.auth, 'category.manage');
    const input = paymentMethodCreateSchema.parse(req.body);
    const created = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [{ next } = { next: 0 }] = await tx.execute<{ next: number }>(
        sql`select coalesce(max(sort_order), 0)::int + 1 as next from app.payment_methods`,
      );
      const [row] = await tx
        .insert(paymentMethods)
        .values({ organizationId: req.auth.organizationId, name: input.name, sortOrder: next, createdBy: req.auth.userId })
        .returning();
      await logActivity(tx, req.auth, {
        action: 'payment_method.created',
        entityType: 'payment_method',
        entityId: row!.id,
        summary: `${req.auth.name} added the payment method ${input.name}`,
      });
      return row;
    });
    reply.status(201);
    return created;
  });

  app.patch('/payment-methods/:id', async (req) => {
    requirePermission(req.auth, 'category.manage');
    const id = idParam(req.params);
    const input = paymentMethodUpdateSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [before] = await tx.select().from(paymentMethods).where(eq(paymentMethods.id, id));
      if (!before) throw notFound('Payment method');
      const [row] = await tx.update(paymentMethods).set(input).where(eq(paymentMethods.id, id)).returning();
      const changes = diff(before as unknown as Record<string, unknown>, input);
      if (changes) {
        await logActivity(tx, req.auth, {
          action: 'payment_method.updated',
          entityType: 'payment_method',
          entityId: id,
          summary: `${req.auth.name} updated the payment method ${row!.name}`,
          ...changes,
        });
      }
      return row;
    });
  });
}
