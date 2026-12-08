import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { formatMoney, transferCreateSchema, uuidSchema, type Transfer } from '@grantly/shared';
import { withOrg, type Executor } from '../db/client';
import { files, paymentMethods, transfers, users } from '../db/schema';
import { assertGrantWritable, getAccessibleGrant, hasPermission, requirePermission } from '../lib/access';
import { logActivity } from '../lib/activity';
import { assertActiveCurrency, resolveRate } from '../lib/currency';
import { badRequest, notFound } from '../lib/errors';
import { emptyToUndefined, readMultipart } from '../lib/multipart';
import { iso, isoOrNull } from '../lib/time';
import { prepareAndStore, rollbackOnError } from '../lib/uploads';
import { loadOrg } from './org';

const idParam = (params: unknown) => uuidSchema.parse((params as { id: string }).id);

async function loadTransfer(tx: Executor, id: string): Promise<Transfer | null> {
  const rows = await tx.execute<Record<string, unknown>>(sql`
    select t.id, t.grant_id, g.name as grant_name, g.currency as reporting_currency, t.recipient_user_id, coalesce(ru.name, t.recipient_name) as recipient_name,
           t.amount::text as amount, t.currency, t.exchange_rate::text as rate, t.amount_reporting::text as reporting,
           t.sent_on::text as sent_on, t.purpose, t.payment_method_id, pm.name as payment_method_name, t.reference,
           t.proof_file_id, cu.name as created_by_name, t.created_at, t.deleted_at
    from app.transfers t
    join app.grants g on g.id = t.grant_id
    left join app.users ru on ru.id = t.recipient_user_id
    left join app.payment_methods pm on pm.id = t.payment_method_id
    join app.users cu on cu.id = t.created_by
    where t.id = ${id}
  `);
  const r = rows[0];
  if (!r) return null;
  return {
    id: String(r.id),
    grantId: String(r.grant_id),
    grantName: String(r.grant_name),
    recipientUserId: (r.recipient_user_id as string | null) ?? null,
    recipientName: String(r.recipient_name),
    reportingCurrency: String(r.reporting_currency),
    amount: String(r.amount),
    currency: String(r.currency),
    exchangeRate: String(r.rate),
    amountReporting: String(r.reporting),
    sentOn: String(r.sent_on),
    purpose: String(r.purpose),
    paymentMethodId: (r.payment_method_id as string | null) ?? null,
    paymentMethodName: (r.payment_method_name as string | null) ?? null,
    reference: (r.reference as string | null) ?? null,
    proofFileId: (r.proof_file_id as string | null) ?? null,
    createdByName: String(r.created_by_name),
    createdAt: iso(r.created_at),
    deletedAt: isoOrNull(r.deleted_at),
  };
}

export default async function transferRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.post('/transfers', async (req, reply) => {
    requirePermission(req.auth, 'transfer.create');
    const { fields, files: incoming } = await readMultipart(req, 1);
    const input = transferCreateSchema.parse(emptyToUndefined(fields));
    const org = await withOrg(db, req.auth.organizationId, async (tx) => {
      const grant = await getAccessibleGrant(tx, req.auth, input.grantId);
      assertGrantWritable(grant);
      await assertActiveCurrency(tx, input.currency);
      if (input.recipientUserId) {
        const [u] = await tx.select().from(users).where(eq(users.id, input.recipientUserId));
        if (!u || !u.isActive) throw badRequest('Please choose an active team member', { recipientUserId: 'Please choose an active team member' });
      }
      if (input.paymentMethodId) {
        const [m] = await tx.select().from(paymentMethods).where(and(eq(paymentMethods.id, input.paymentMethodId), eq(paymentMethods.isActive, true)));
        if (!m) throw badRequest('Please choose an active payment method');
      }
      return loadOrg(tx, req.auth.organizationId);
    });
    const stored = await prepareAndStore(app, org, `${req.auth.organizationId}/${input.grantId}/transfers`, incoming, true);
    const created = await rollbackOnError(app, stored, () =>
      withOrg(db, req.auth.organizationId, async (tx) => {
        const grant = await getAccessibleGrant(tx, req.auth, input.grantId, { forUpdate: true });
        const { exchangeRate, amountReporting } = resolveRate(input.amount, input.currency, grant.currency, input.exchangeRate);
        let proofFileId: string | null = null;
        const proof = stored[0];
        if (proof) {
          const [f] = await tx
            .insert(files)
            .values({
              organizationId: req.auth.organizationId,
              grantId: grant.id,
              storagePath: proof.storagePath,
              fileName: proof.fileName,
              mimeType: proof.mimeType,
              sizeBytes: proof.sizeBytes,
              width: proof.width,
              height: proof.height,
              uploadedBy: req.auth.userId,
              createdBy: req.auth.userId,
            })
            .returning({ id: files.id });
          proofFileId = f!.id;
        }
        const [row] = await tx
          .insert(transfers)
          .values({
            organizationId: req.auth.organizationId,
            grantId: grant.id,
            recipientUserId: input.recipientUserId ?? null,
            recipientName: input.recipientUserId ? null : (input.recipientName ?? null),
            amount: input.amount,
            currency: input.currency,
            exchangeRate,
            amountReporting,
            sentOn: input.sentOn,
            purpose: input.purpose,
            paymentMethodId: input.paymentMethodId ?? null,
            reference: input.reference ?? null,
            proofFileId,
            createdBy: req.auth.userId,
          })
          .returning({ id: transfers.id });
        const transfer = await loadTransfer(tx, row!.id);
        await logActivity(tx, req.auth, {
          action: 'transfer.created',
          entityType: 'transfer',
          entityId: row!.id,
          grantId: grant.id,
          summary: `${req.auth.name} recorded a transfer of ${formatMoney(input.amount, input.currency)} to ${transfer!.recipientName}`,
          after: { amount: input.amount, currency: input.currency, exchangeRate, amountReporting, purpose: input.purpose },
        });
        return transfer;
      }),
    );
    reply.status(201);
    return created;
  });

  app.get('/transfers/:id', async (req) => {
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const t = await loadTransfer(tx, id);
      if (!t) throw notFound('Transfer');
      await getAccessibleGrant(tx, req.auth, t.grantId);
      if (t.deletedAt && !hasPermission(req.auth, 'expense.restore')) throw notFound('Transfer');
      return t;
    });
  });

  app.delete('/transfers/:id', async (req) => {
    requirePermission(req.auth, 'transfer.delete');
    const id = idParam(req.params);
    await withOrg(db, req.auth.organizationId, async (tx) => {
      const t = await loadTransfer(tx, id);
      if (!t || t.deletedAt) throw notFound('Transfer');
      await getAccessibleGrant(tx, req.auth, t.grantId, { forUpdate: true });
      await tx
        .update(transfers)
        .set({ deletedAt: new Date().toISOString(), deletedBy: req.auth.userId, updatedBy: req.auth.userId })
        .where(eq(transfers.id, id));
      await logActivity(tx, req.auth, {
        action: 'transfer.deleted',
        entityType: 'transfer',
        entityId: id,
        grantId: t.grantId,
        summary: `${req.auth.name} deleted the transfer of ${formatMoney(t.amount, t.currency)} to ${t.recipientName}`,
        before: { amount: t.amount, currency: t.currency, recipient: t.recipientName },
      });
    });
    return { ok: true };
  });

  app.post('/transfers/:id/restore', async (req) => {
    requirePermission(req.auth, 'expense.restore');
    const id = idParam(req.params);
    await withOrg(db, req.auth.organizationId, async (tx) => {
      const t = await loadTransfer(tx, id);
      if (!t || !t.deletedAt) throw notFound('Deleted transfer');
      await getAccessibleGrant(tx, req.auth, t.grantId, { forUpdate: true });
      await tx.update(transfers).set({ deletedAt: null, deletedBy: null, updatedBy: req.auth.userId }).where(eq(transfers.id, id));
      await logActivity(tx, req.auth, {
        action: 'transfer.restored',
        entityType: 'transfer',
        entityId: id,
        grantId: t.grantId,
        summary: `${req.auth.name} restored the transfer to ${t.recipientName}`,
      });
    });
    return { ok: true };
  });
}
