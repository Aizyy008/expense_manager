import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  approvalDecisionSchema,
  expenseCreateSchema,
  expenseSubmitSchema,
  expenseUpdateSchema,
  formatMoney,
  MAX_FILES_PER_EXPENSE,
  uuidSchema,
  type ApprovalEntry,
  type Attachment,
  type Expense,
  type PendingApproval,
} from '@grantly/shared';
import { withOrg, type Executor } from '../db/client';
import { approvals, categories, expenseAttachments, expenses, paymentMethods, users } from '../db/schema';
import { assertGrantWritable, getAccessibleGrant, grantVisibleSql, hasPermission, requirePermission, type GrantRow } from '../lib/access';
import type { AuthContext } from '../lib/context';
import { diff, logActivity } from '../lib/activity';
import { assertActiveCurrency, resolveRate } from '../lib/currency';
import { gt } from '../lib/decimal';
import { badRequest, forbidden, notFound, unprocessable } from '../lib/errors';
import { alertBudget } from '../lib/budget';
import { availableFunds } from '../lib/finance';
import { notify, usersWithPermission } from '../lib/notify';
import { advanceRecurring } from '../lib/recurring';
import { emptyToUndefined, readMultipart } from '../lib/multipart';
import { iso, isoOrNull } from '../lib/time';
import { prepareAndStore, rollbackOnError, type StoredFile } from '../lib/uploads';
import { loadOrg } from './org';

const idParam = (params: unknown) => uuidSchema.parse((params as { id: string }).id);

const COUNTED = ['recorded', 'approved'];

export function canReview(auth: AuthContext, e: { createdBy: string; paidBy: string; status: string }): boolean {
  if (e.status !== 'submitted' || !hasPermission(auth, 'expense.approve')) return false;
  if (auth.role.isSystem) return true;
  return e.createdBy !== auth.userId && e.paidBy !== auth.userId;
}

export async function loadExpense(tx: Executor, id: string, includeDeleted = true, auth?: AuthContext): Promise<Expense | null> {
  const rows = await tx.execute<Record<string, unknown>>(sql`
    select e.*, e.amount::text as amount_text, e.exchange_rate::text as rate_text, e.amount_reporting::text as reporting_text,
           e.spent_on::text as spent_on_text,
           g.name as grant_name, g.currency as reporting_currency, g.approval_enabled, c.name as category_name,
           pu.name as paid_by_name, cu.name as created_by_name, uu.name as updated_by_name, du.name as deleted_by_name,
           pm.name as payment_method_name
    from app.expenses e
    join app.grants g on g.id = e.grant_id
    join app.categories c on c.id = e.category_id
    join app.users pu on pu.id = e.paid_by
    join app.users cu on cu.id = e.created_by
    left join app.users uu on uu.id = e.updated_by
    left join app.users du on du.id = e.deleted_by
    left join app.payment_methods pm on pm.id = e.payment_method_id
    where e.id = ${id} ${includeDeleted ? sql`` : sql`and e.deleted_at is null`}
  `);
  const r = rows[0];
  if (!r) return null;
  const attachments = await tx
    .select()
    .from(expenseAttachments)
    .where(and(eq(expenseAttachments.expenseId, id), isNull(expenseAttachments.deletedAt)))
    .orderBy(asc(expenseAttachments.sortOrder), asc(expenseAttachments.createdAt));
  const history = await tx.execute<Record<string, unknown>>(sql`
    select a.id, a.decision, a.reason, u.name as reviewer_name, a.decided_at
    from app.approvals a join app.users u on u.id = a.reviewer_id
    where a.expense_id = ${id}
    order by a.decided_at desc
  `);
  const status = r.status as Expense['status'];
  return {
    id: String(r.id),
    grantId: String(r.grant_id),
    grantName: String(r.grant_name),
    reportingCurrency: String(r.reporting_currency),
    title: String(r.title),
    amount: String(r.amount_text),
    currency: String(r.currency),
    exchangeRate: String(r.rate_text),
    amountReporting: String(r.reporting_text),
    categoryId: String(r.category_id),
    categoryName: String(r.category_name),
    spentOn: String(r.spent_on_text),
    paidBy: String(r.paid_by),
    paidByName: String(r.paid_by_name),
    paymentMethodId: (r.payment_method_id as string | null) ?? null,
    paymentMethodName: (r.payment_method_name as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    status,
    overrideReason: (r.override_reason as string | null) ?? null,
    createdBy: String(r.created_by),
    createdByName: String(r.created_by_name),
    updatedByName: (r.updated_by_name as string | null) ?? null,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    deletedAt: isoOrNull(r.deleted_at),
    deletedByName: (r.deleted_by_name as string | null) ?? null,
    attachments: attachments.map(
      (a): Attachment => ({
        id: a.id,
        fileName: a.fileName,
        mimeType: a.mimeType,
        sizeBytes: Number(a.sizeBytes),
        width: a.width,
        height: a.height,
        createdAt: iso(a.createdAt),
      }),
    ),
    approvalEnabled: Boolean(r.approval_enabled),
    approvals: history.map(
      (h): ApprovalEntry => ({
        id: String(h.id),
        decision: h.decision as ApprovalEntry['decision'],
        reason: (h.reason as string | null) ?? null,
        reviewerName: String(h.reviewer_name),
        decidedAt: iso(h.decided_at),
      }),
    ),
    canReview: auth ? canReview(auth, { createdBy: String(r.created_by), paidBy: String(r.paid_by), status }) : false,
  };
}

async function notifyApprovers(tx: Executor, auth: AuthContext, grant: GrantRow, e: { id: string; title: string; amount: string; currency: string; createdBy: string; paidBy: string }) {
  const approvers = (await usersWithPermission(tx, grant.id, ['expense.approve'])).filter(
    (id) => id !== e.createdBy && id !== e.paidBy,
  );
  const fallback = approvers.length ? approvers : await usersWithPermission(tx, grant.id, []);
  await notify(tx, {
    organizationId: auth.organizationId,
    userIds: fallback,
    type: 'expense.submitted',
    message: `${auth.name} submitted ${e.title} (${formatMoney(e.amount, e.currency)}) on ${grant.name} for approval`,
    entityType: 'expense',
    entityId: e.id,
    grantId: grant.id,
    createdBy: auth.userId,
    excludeUserId: auth.userId,
  });
}

async function assertCategory(tx: Executor, categoryId: string, allowInactiveId?: string): Promise<void> {
  const [c] = await tx.select().from(categories).where(eq(categories.id, categoryId));
  if (!c) throw badRequest('Please choose a category', { categoryId: 'Please choose a category' });
  if (!c.isActive && c.id !== allowInactiveId) {
    throw badRequest('This category has been switched off', { categoryId: 'This category has been switched off' });
  }
}

async function assertPaymentMethod(tx: Executor, id: string | null | undefined, allowInactiveId?: string | null): Promise<void> {
  if (!id) return;
  const [m] = await tx.select().from(paymentMethods).where(eq(paymentMethods.id, id));
  if (!m || (!m.isActive && m.id !== allowInactiveId)) {
    throw badRequest('Please choose an active payment method', { paymentMethodId: 'Please choose an active payment method' });
  }
}

async function assertPayer(tx: Executor, auth: AuthContext, paidBy: string, grantId: string): Promise<void> {
  if (paidBy !== auth.userId && !hasPermission(auth, 'expense.setPaidBy')) {
    throw forbidden('You can only record expenses you paid yourself');
  }
  const [u] = await tx.select().from(users).where(eq(users.id, paidBy));
  if (!u || !u.isActive) throw badRequest('Please choose an active team member', { paidBy: 'Please choose an active team member' });
  const [visible] = await tx.execute<{ ok: boolean }>(sql`
    select (g.visibility = 'all'
      or exists (select 1 from app.grant_members gm where gm.grant_id = g.id and gm.user_id = ${paidBy})
      or exists (select 1 from app.users pu join app.roles r on r.id = pu.role_id
                 where pu.id = ${paidBy} and (r.is_system or 'grant.viewAll' = any(r.permissions)))) as ok
    from app.grants g where g.id = ${grantId}
  `);
  if (!visible?.ok) throw badRequest('This member does not have access to the selected grant', { paidBy: 'No access to this grant' });
}

async function enforceFunds(
  tx: Executor,
  auth: AuthContext,
  grantId: string,
  reportingCurrency: string,
  amountReporting: string,
  overrideReason: string | null | undefined,
  excludeExpenseId?: string,
): Promise<string | null> {
  const available = await availableFunds(tx, grantId, excludeExpenseId);
  if (!gt(amountReporting, available)) return null;
  if (overrideReason && hasPermission(auth, 'expense.overrideFunds')) return overrideReason;
  throw unprocessable(
    'INSUFFICIENT_FUNDS',
    `This expense (${formatMoney(amountReporting, reportingCurrency)}) is more than the available balance of ${formatMoney(available, reportingCurrency)}.${hasPermission(auth, 'expense.overrideFunds') ? ' Add a reason to override.' : ' Please ask an admin to record it.'}`,
    { available, required: amountReporting, currency: reportingCurrency, canOverride: hasPermission(auth, 'expense.overrideFunds') },
  );
}

function canEdit(auth: AuthContext, e: { createdBy: string; paidBy: string }): boolean {
  if (hasPermission(auth, 'expense.editAny')) return true;
  return hasPermission(auth, 'expense.editOwn') && (e.createdBy === auth.userId || e.paidBy === auth.userId);
}

function canDelete(auth: AuthContext, e: { createdBy: string; paidBy: string }): boolean {
  if (hasPermission(auth, 'expense.deleteAny')) return true;
  return hasPermission(auth, 'expense.deleteOwn') && (e.createdBy === auth.userId || e.paidBy === auth.userId);
}

async function insertAttachments(
  tx: Executor,
  auth: AuthContext,
  grantId: string,
  expenseId: string,
  stored: StoredFile[],
  startOrder: number,
): Promise<void> {
  if (!stored.length) return;
  await tx.insert(expenseAttachments).values(
    stored.map((s, i) => ({
      organizationId: auth.organizationId,
      grantId,
      expenseId,
      storagePath: s.storagePath,
      originalPath: s.originalPath,
      fileName: s.fileName,
      mimeType: s.mimeType,
      sizeBytes: s.sizeBytes,
      width: s.width,
      height: s.height,
      uploadedBy: auth.userId,
      createdBy: auth.userId,
      sortOrder: startOrder + i,
    })),
  );
}

async function findByIdempotency(app: FastifyInstance, req: FastifyRequest, key: string): Promise<Expense | null> {
  return withOrg(app.deps.db, req.auth.organizationId, async (tx) => {
    const [existing] = await tx
      .select({ id: expenses.id })
      .from(expenses)
      .where(and(eq(expenses.createdBy, req.auth.userId), eq(expenses.idempotencyKey, key)));
    return existing ? loadExpense(tx, existing.id, true, req.auth) : null;
  });
}

export default async function expenseRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.post('/expenses', async (req, reply) => {
    requirePermission(req.auth, 'expense.create');
    const { fields, files: incoming } = await readMultipart(req, MAX_FILES_PER_EXPENSE);
    const input = expenseCreateSchema.parse({
      ...emptyToUndefined(fields),
      idempotencyKey: fields.idempotencyKey || (req.headers['idempotency-key'] as string | undefined),
    });
    const replay = await findByIdempotency(app, req, input.idempotencyKey);
    if (replay) {
      reply.header('X-Idempotent-Replay', 'true');
      return replay;
    }
    const org = await withOrg(db, req.auth.organizationId, async (tx) => {
      const grant = await getAccessibleGrant(tx, req.auth, input.grantId);
      assertGrantWritable(grant);
      await assertCategory(tx, input.categoryId);
      await assertActiveCurrency(tx, input.currency);
      await assertPaymentMethod(tx, input.paymentMethodId);
      await assertPayer(tx, req.auth, input.paidBy ?? req.auth.userId, input.grantId);
      return loadOrg(tx, req.auth.organizationId);
    });
    const expenseId = randomUUID();
    const stored = await prepareAndStore(
      app,
      org,
      `${req.auth.organizationId}/${input.grantId}/${expenseId}`,
      incoming,
      true,
    );
    try {
      const created = await rollbackOnError(app, stored, () =>
        withOrg(db, req.auth.organizationId, async (tx) => {
          const grant = await getAccessibleGrant(tx, req.auth, input.grantId, { forUpdate: true });
          const { exchangeRate, amountReporting } = resolveRate(input.amount, input.currency, grant.currency, input.exchangeRate);
          const status = input.asDraft ? 'draft' : grant.approvalEnabled ? 'submitted' : 'recorded';
          const override =
            status === 'draft' ? null : await enforceFunds(tx, req.auth, grant.id, grant.currency, amountReporting, input.overrideReason);
          const paidBy = input.paidBy ?? req.auth.userId;
          await tx.insert(expenses).values({
            id: expenseId,
            organizationId: req.auth.organizationId,
            grantId: grant.id,
            categoryId: input.categoryId,
            title: input.title,
            amount: input.amount,
            currency: input.currency,
            exchangeRate,
            amountReporting,
            spentOn: input.spentOn,
            paidBy,
            paymentMethodId: input.paymentMethodId ?? null,
            description: input.description ?? null,
            status,
            overrideReason: override,
            idempotencyKey: input.idempotencyKey,
            createdBy: req.auth.userId,
          });
          await insertAttachments(tx, req.auth, grant.id, expenseId, stored, 0);
          await logActivity(tx, req.auth, {
            action: 'expense.created',
            entityType: 'expense',
            entityId: expenseId,
            grantId: grant.id,
            summary: `${req.auth.name} ${status === 'draft' ? 'saved a draft of' : status === 'submitted' ? 'submitted' : 'added'} ${input.title} (${formatMoney(input.amount, input.currency)}) ${status === 'submitted' ? 'for approval on' : 'to'} ${grant.name}${stored.length ? ` with ${stored.length} receipt${stored.length > 1 ? 's' : ''}` : ' without a receipt'}`,
            after: {
              status,
              title: input.title,
              amount: input.amount,
              currency: input.currency,
              exchangeRate,
              amountReporting,
              spentOn: input.spentOn,
              paidBy,
              receipts: stored.length,
              ...(override ? { overrideReason: override } : {}),
            },
          });
          if (override) {
            await logActivity(tx, req.auth, {
              action: 'expense.funds_override',
              entityType: 'expense',
              entityId: expenseId,
              grantId: grant.id,
              summary: `${req.auth.name} overrode the available funds warning: ${override}`,
            });
          }
          if (input.recurringId) await advanceRecurring(tx, req.auth, input.recurringId, grant.id);
          const record = { id: expenseId, title: input.title, amount: input.amount, currency: input.currency, createdBy: req.auth.userId, paidBy };
          if (status === 'submitted') await notifyApprovers(tx, req.auth, grant, record);
          if (status === 'recorded') await alertBudget(tx, req.auth, grant, input.categoryId);
          return loadExpense(tx, expenseId, true, req.auth);
        }),
      );
      reply.status(201);
      return created;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        const again = await findByIdempotency(app, req, input.idempotencyKey);
        if (again) {
          reply.header('X-Idempotent-Replay', 'true');
          return again;
        }
      }
      throw err;
    }
  });

  app.get('/expenses/:id', async (req) => {
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const e = await loadExpense(tx, id, true, req.auth);
      if (!e) throw notFound('Expense');
      await getAccessibleGrant(tx, req.auth, e.grantId);
      if (e.deletedAt && !hasPermission(req.auth, 'expense.restore')) throw notFound('Expense');
      if (e.status === 'draft' && e.createdBy !== req.auth.userId) throw notFound('Expense');
      return e;
    });
  });

  app.patch('/expenses/:id', async (req) => {
    const id = idParam(req.params);
    const input = expenseUpdateSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [before] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!before || before.deletedAt) throw notFound('Expense');
      const grant = await getAccessibleGrant(tx, req.auth, before.grantId, { forUpdate: true });
      assertGrantWritable(grant);
      if (!canEdit(req.auth, before)) throw forbidden('You can only edit your own expenses');
      if (input.categoryId) await assertCategory(tx, input.categoryId, before.categoryId);
      if (input.currency) await assertActiveCurrency(tx, input.currency);
      if (input.paymentMethodId !== undefined) await assertPaymentMethod(tx, input.paymentMethodId, before.paymentMethodId);
      if (input.paidBy && input.paidBy !== before.paidBy) await assertPayer(tx, req.auth, input.paidBy, before.grantId);
      const amount = input.amount ?? before.amount;
      const currency = input.currency ?? before.currency;
      const rateInput = input.exchangeRate ?? (currency === before.currency ? before.exchangeRate : undefined);
      const { exchangeRate, amountReporting } = resolveRate(amount, currency, grant.currency, rateInput);
      if (before.status === 'draft' && before.createdBy !== req.auth.userId) throw notFound('Expense');
      let overrideReason = before.overrideReason;
      if (COUNTED.includes(before.status) && gt(amountReporting, before.amountReporting)) {
        const override = await enforceFunds(tx, req.auth, grant.id, grant.currency, amountReporting, input.overrideReason, id);
        if (override) overrideReason = override;
      }
      const material =
        amountReporting !== before.amountReporting ||
        (input.categoryId !== undefined && input.categoryId !== before.categoryId) ||
        (input.paidBy !== undefined && input.paidBy !== before.paidBy);
      const reopen = before.status === 'approved' && grant.approvalEnabled && material && !hasPermission(req.auth, 'expense.approve');
      const values = {
        ...Object.fromEntries(Object.entries(input).filter(([k, v]) => v !== undefined && k !== 'overrideReason')),
        amount,
        currency,
        exchangeRate,
        amountReporting,
        overrideReason,
        ...(reopen ? { status: 'submitted' } : {}),
      };
      const changes = diff(before as unknown as Record<string, unknown>, values);
      if (!changes) return loadExpense(tx, id, true, req.auth);
      await tx
        .update(expenses)
        .set({ ...values, updatedBy: req.auth.userId })
        .where(eq(expenses.id, id));
      await logActivity(tx, req.auth, {
        action: 'expense.updated',
        entityType: 'expense',
        entityId: id,
        grantId: grant.id,
        summary: `${req.auth.name} edited ${before.title}${reopen ? ' and it was sent back for approval' : ''}`,
        ...changes,
      });
      const title = input.title ?? before.title;
      if (reopen) await notifyApprovers(tx, req.auth, grant, { id, title, amount, currency, createdBy: before.createdBy, paidBy: input.paidBy ?? before.paidBy });
      if (COUNTED.includes(before.status) && !reopen && material) await alertBudget(tx, req.auth, grant, input.categoryId ?? before.categoryId);
      return loadExpense(tx, id, true, req.auth);
    });
  });

  app.delete('/expenses/:id', async (req) => {
    const id = idParam(req.params);
    await withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!row || row.deletedAt) throw notFound('Expense');
      const grant = await getAccessibleGrant(tx, req.auth, row.grantId, { forUpdate: true });
      if (!canDelete(req.auth, row)) throw forbidden('You can only delete your own expenses');
      await tx
        .update(expenses)
        .set({ deletedAt: new Date().toISOString(), deletedBy: req.auth.userId, updatedBy: req.auth.userId })
        .where(eq(expenses.id, id));
      await logActivity(tx, req.auth, {
        action: 'expense.deleted',
        entityType: 'expense',
        entityId: id,
        grantId: row.grantId,
        summary: `${req.auth.name} deleted ${row.title} (${formatMoney(row.amount, row.currency)}) from ${grant.name}`,
        before: { title: row.title, amount: row.amount, currency: row.currency, amountReporting: row.amountReporting },
      });
    });
    return { ok: true };
  });

  app.post('/expenses/:id/restore', async (req) => {
    requirePermission(req.auth, 'expense.restore');
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!row || !row.deletedAt) throw notFound('Deleted expense');
      const grant = await getAccessibleGrant(tx, req.auth, row.grantId, { forUpdate: true });
      await tx.update(expenses).set({ deletedAt: null, deletedBy: null, updatedBy: req.auth.userId }).where(eq(expenses.id, id));
      await logActivity(tx, req.auth, {
        action: 'expense.restored',
        entityType: 'expense',
        entityId: id,
        grantId: row.grantId,
        summary: `${req.auth.name} restored ${row.title} on ${grant.name}`,
      });
      return loadExpense(tx, id, true, req.auth);
    });
  });

  app.post('/expenses/:id/attachments', async (req, reply) => {
    const id = idParam(req.params);
    const { files: incoming } = await readMultipart(req, MAX_FILES_PER_EXPENSE);
    if (!incoming.length) throw badRequest('Please choose at least one file');
    const { org, row } = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [e] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!e || e.deletedAt) throw notFound('Expense');
      const grant = await getAccessibleGrant(tx, req.auth, e.grantId);
      assertGrantWritable(grant);
      if (!canEdit(req.auth, e)) throw forbidden('You can only add receipts to your own expenses');
      const [{ count } = { count: 0 }] = await tx.execute<{ count: number }>(
        sql`select count(*)::int as count from app.expense_attachments where expense_id = ${id} and deleted_at is null`,
      );
      if (count + incoming.length > MAX_FILES_PER_EXPENSE) {
        throw badRequest(`An expense can have up to ${MAX_FILES_PER_EXPENSE} files`);
      }
      return { org: await loadOrg(tx, req.auth.organizationId), row: e };
    });
    const stored = await prepareAndStore(app, org, `${req.auth.organizationId}/${row.grantId}/${id}`, incoming, true);
    const updated = await rollbackOnError(app, stored, () =>
      withOrg(db, req.auth.organizationId, async (tx) => {
        const [{ next } = { next: 0 }] = await tx.execute<{ next: number }>(
          sql`select coalesce(max(sort_order), -1)::int + 1 as next from app.expense_attachments where expense_id = ${id}`,
        );
        await insertAttachments(tx, req.auth, row.grantId, id, stored, next);
        await logActivity(tx, req.auth, {
          action: 'receipt.uploaded',
          entityType: 'expense',
          entityId: id,
          grantId: row.grantId,
          summary: `${req.auth.name} added ${stored.length} receipt${stored.length > 1 ? 's' : ''} to ${row.title}`,
          after: { files: stored.map((s) => s.fileName) },
        });
        return loadExpense(tx, id, true, req.auth);
      }),
    );
    reply.status(201);
    return updated;
  });

  app.delete('/attachments/:id', async (req) => {
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [a] = await tx.select().from(expenseAttachments).where(and(eq(expenseAttachments.id, id), isNull(expenseAttachments.deletedAt)));
      if (!a) throw notFound('Receipt');
      const [e] = await tx.select().from(expenses).where(eq(expenses.id, a.expenseId));
      if (!e || e.deletedAt) throw notFound('Expense');
      const grant = await getAccessibleGrant(tx, req.auth, e.grantId);
      assertGrantWritable(grant);
      if (!canEdit(req.auth, e)) throw forbidden('You can only change receipts on your own expenses');
      await tx.update(expenseAttachments).set({ deletedAt: new Date().toISOString() }).where(eq(expenseAttachments.id, id));
      await logActivity(tx, req.auth, {
        action: 'receipt.removed',
        entityType: 'expense',
        entityId: e.id,
        grantId: e.grantId,
        summary: `${req.auth.name} removed the receipt ${a.fileName} from ${e.title}`,
      });
      return loadExpense(tx, e.id, true, req.auth);
    });
  });

  app.post('/expenses/:id/submit', async (req) => {
    const id = idParam(req.params);
    const input = expenseSubmitSchema.parse(req.body ?? {});
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!row || row.deletedAt) throw notFound('Expense');
      if (row.status === 'draft' && row.createdBy !== req.auth.userId) throw notFound('Expense');
      const grant = await getAccessibleGrant(tx, req.auth, row.grantId, { forUpdate: true });
      assertGrantWritable(grant);
      if (!canEdit(req.auth, row)) throw forbidden('You can only submit your own expenses');
      if (row.status !== 'draft' && row.status !== 'rejected') throw badRequest('Only drafts and rejected expenses can be submitted');
      const next = grant.approvalEnabled ? 'submitted' : 'recorded';
      const override = await enforceFunds(tx, req.auth, grant.id, grant.currency, row.amountReporting, input.overrideReason, id);
      await tx
        .update(expenses)
        .set({ status: next, overrideReason: override ?? row.overrideReason, updatedBy: req.auth.userId })
        .where(eq(expenses.id, id));
      await logActivity(tx, req.auth, {
        action: next === 'submitted' ? 'expense.submitted' : 'expense.recorded',
        entityType: 'expense',
        entityId: id,
        grantId: grant.id,
        summary: `${req.auth.name} ${next === 'submitted' ? 'submitted' : 'recorded'} ${row.title}${next === 'submitted' ? ' for approval' : ''}`,
        before: { status: row.status },
        after: { status: next, ...(override ? { overrideReason: override } : {}) },
      });
      if (next === 'submitted') await notifyApprovers(tx, req.auth, grant, row);
      else await alertBudget(tx, req.auth, grant, row.categoryId);
      return loadExpense(tx, id, true, req.auth);
    });
  });

  app.post('/expenses/:id/review', async (req) => {
    requirePermission(req.auth, 'expense.approve');
    const id = idParam(req.params);
    const input = approvalDecisionSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!row || row.deletedAt) throw notFound('Expense');
      const grant = await getAccessibleGrant(tx, req.auth, row.grantId, { forUpdate: true });
      if (row.status !== 'submitted') throw badRequest('This expense is not waiting for approval');
      if (!canReview(req.auth, row)) throw forbidden('You cannot approve an expense you recorded or paid yourself');
      let override: string | null = null;
      if (input.decision === 'approved') {
        override = await enforceFunds(tx, req.auth, grant.id, grant.currency, row.amountReporting, input.overrideReason, id);
      }
      await tx.insert(approvals).values({
        organizationId: req.auth.organizationId,
        expenseId: id,
        reviewerId: req.auth.userId,
        decision: input.decision,
        reason: input.reason ?? null,
        createdBy: req.auth.userId,
      });
      await tx
        .update(expenses)
        .set({ status: input.decision, overrideReason: override ?? row.overrideReason, updatedBy: req.auth.userId })
        .where(eq(expenses.id, id));
      const verb = input.decision === 'approved' ? 'approved' : 'rejected';
      await logActivity(tx, req.auth, {
        action: `expense.${verb}`,
        entityType: 'expense',
        entityId: id,
        grantId: grant.id,
        summary: `${req.auth.name} ${verb} ${row.title} (${formatMoney(row.amount, row.currency)})${input.reason ? `: ${input.reason}` : ''}`,
        before: { status: row.status },
        after: { status: input.decision, reason: input.reason ?? null, ...(override ? { overrideReason: override } : {}) },
      });
      await notify(tx, {
        organizationId: req.auth.organizationId,
        userIds: [row.createdBy, row.paidBy],
        type: input.decision === 'approved' ? 'expense.approved' : 'expense.rejected',
        message: `${req.auth.name} ${verb} ${row.title} (${formatMoney(row.amount, row.currency)}) on ${grant.name}${input.reason ? `: ${input.reason}` : ''}`,
        entityType: 'expense',
        entityId: id,
        grantId: grant.id,
        createdBy: req.auth.userId,
        excludeUserId: req.auth.userId,
      });
      if (input.decision === 'approved') await alertBudget(tx, req.auth, grant, row.categoryId);
      return loadExpense(tx, id, true, req.auth);
    });
  });

  app.get('/approvals', async (req): Promise<PendingApproval[]> => {
    requirePermission(req.auth, 'expense.approve');
    const grantId = (req.query as { grantId?: string }).grantId;
    const scoped = grantId ? uuidSchema.parse(grantId) : null;
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const rows = await tx.execute<Record<string, unknown>>(sql`
        select e.id, e.grant_id, g.name as grant_name, e.title, e.amount::text as amount, e.currency,
               e.amount_reporting::text as amount_reporting, g.currency as reporting_currency, c.name as category_name,
               e.spent_on::text as spent_on, pu.name as paid_by_name, e.created_by, cu.name as created_by_name, e.paid_by,
               (select count(*) from app.expense_attachments a where a.expense_id = e.id and a.deleted_at is null)::int as receipt_count,
               e.updated_at
        from app.expenses e
        join app.grants g on g.id = e.grant_id
        join app.categories c on c.id = e.category_id
        join app.users pu on pu.id = e.paid_by
        join app.users cu on cu.id = e.created_by
        where e.status = 'submitted' and e.deleted_at is null and ${grantVisibleSql(req.auth, sql`e.grant_id`)}
        ${scoped ? sql`and e.grant_id = ${scoped}` : sql``}
        order by e.updated_at asc
        limit 200
      `);
      return rows
        .filter((r) => canReview(req.auth, { createdBy: String(r.created_by), paidBy: String(r.paid_by), status: 'submitted' }))
        .map((r) => ({
          id: String(r.id),
          grantId: String(r.grant_id),
          grantName: String(r.grant_name),
          title: String(r.title),
          amount: String(r.amount),
          currency: String(r.currency),
          amountReporting: String(r.amount_reporting),
          reportingCurrency: String(r.reporting_currency),
          categoryName: String(r.category_name),
          spentOn: String(r.spent_on),
          paidByName: String(r.paid_by_name),
          createdBy: String(r.created_by),
          createdByName: String(r.created_by_name),
          receiptCount: Number(r.receipt_count),
          submittedAt: iso(r.updated_at),
        }));
    });
  });

  app.get('/attachments/:id/link', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const id = idParam(req.params);
    const download = (req.query as { download?: string }).download === '1';
    const attachment = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [a] = await tx.select().from(expenseAttachments).where(and(eq(expenseAttachments.id, id), isNull(expenseAttachments.deletedAt)));
      if (!a) throw notFound('Receipt');
      const [e] = await tx.select().from(expenses).where(eq(expenses.id, a.expenseId));
      if (!e) throw notFound('Receipt');
      if (e.deletedAt && !hasPermission(req.auth, 'expense.restore')) throw notFound('Receipt');
      await getAccessibleGrant(tx, req.auth, a.grantId);
      await logActivity(tx, req.auth, {
        action: 'receipt.viewed',
        entityType: 'expense',
        entityId: a.expenseId,
        grantId: a.grantId,
        summary: `${req.auth.name} viewed the receipt ${a.fileName} on ${e.title}`,
      });
      return a;
    });
    const url = await app.deps.storage.signedUrl(attachment.storagePath, 300, download ? attachment.fileName : undefined);
    return { url, expiresIn: 300, fileName: attachment.fileName, mimeType: attachment.mimeType };
  });
}
