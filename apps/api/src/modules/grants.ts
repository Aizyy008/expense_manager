import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  fundingCreateSchema,
  grantCreateSchema,
  grantMembersSchema,
  grantUpdateSchema,
  formatMoney,
  uuidSchema,
  type FundingRow,
  type Grant,
  type GrantListItem,
  type Summary,
} from '@grantly/shared';
import { withOrg, type Executor } from '../db/client';
import { files, grantFunding, grantMembers, grants, users } from '../db/schema';
import { assertGrantWritable, getAccessibleGrant, grantVisibleSql, hasPermission, requirePermission } from '../lib/access';
import type { AuthContext } from '../lib/context';
import { diff, logActivity } from '../lib/activity';
import { assertActiveCurrency, resolveRate } from '../lib/currency';
import { badRequest, notFound } from '../lib/errors';
import {
  categoryTotals,
  grantFigures,
  memberHoldings,
  missingReceiptCount,
  toTotals,
  totalsByCurrency,
} from '../lib/finance';
import { emptyToUndefined, readMultipart } from '../lib/multipart';
import { iso } from '../lib/time';
import { queryTransactions } from '../lib/transactions';
import { prepareAndStore, rollbackOnError } from '../lib/uploads';
import { loadOrg } from './org';
import { dueReminderCount } from './recurring';

async function pendingApprovalCount(tx: Executor, auth: AuthContext, grantId: string | null): Promise<number> {
  if (!hasPermission(auth, 'expense.approve')) return 0;
  const [row] = await tx.execute<{ count: number }>(sql`
    select count(*)::int as count from app.expenses e
    where e.status = 'submitted' and e.deleted_at is null and ${grantVisibleSql(auth, sql`e.grant_id`)}
      ${grantId ? sql`and e.grant_id = ${grantId}` : sql``}
      ${auth.role.isSystem ? sql`` : sql`and e.created_by <> ${auth.userId} and e.paid_by <> ${auth.userId}`}
  `);
  return row?.count ?? 0;
}

const idParam = (params: unknown) => uuidSchema.parse((params as { id: string }).id);

type GrantDbRow = typeof grants.$inferSelect;

function mapGrant(g: GrantDbRow, memberIds: string[]): Grant {
  return {
    id: g.id,
    name: g.name,
    provider: g.provider,
    reference: g.reference,
    description: g.description,
    approvedAmount: g.approvedAmount,
    currency: g.currency,
    spendingCurrency: g.spendingCurrency,
    startDate: g.startDate,
    endDate: g.endDate,
    status: g.status as Grant['status'],
    visibility: g.visibility as Grant['visibility'],
    approvalEnabled: g.approvalEnabled,
    notes: g.notes,
    createdAt: iso(g.createdAt),
    memberIds,
  };
}

async function membersFor(tx: Executor, grantIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (!grantIds.length) return map;
  const rows = await tx.select().from(grantMembers).where(inArray(grantMembers.grantId, grantIds));
  for (const r of rows) map.set(r.grantId, [...(map.get(r.grantId) ?? []), r.userId]);
  return map;
}

export async function listFunding(tx: Executor, grantId: string, limit = 200): Promise<FundingRow[]> {
  const rows = await tx.execute<Record<string, unknown>>(sql`
    select f.id, f.grant_id, g.name as grant_name, f.amount::text, f.currency, f.exchange_rate::text,
           f.amount_reporting::text, f.received_on::text, f.reference, f.receiving_account, f.notes,
           f.proof_file_id, u.name as created_by_name, f.created_at
    from app.grant_funding f
    join app.grants g on g.id = f.grant_id
    join app.users u on u.id = f.created_by
    where f.grant_id = ${grantId} and f.deleted_at is null
    order by f.received_on desc, f.created_at desc
    limit ${limit}
  `);
  return rows.map(mapFunding);
}

function mapFunding(r: Record<string, unknown>): FundingRow {
  return {
    id: String(r.id),
    grantId: String(r.grant_id),
    grantName: String(r.grant_name),
    amount: String(r.amount),
    currency: String(r.currency),
    exchangeRate: String(r.exchange_rate),
    amountReporting: String(r.amount_reporting),
    receivedOn: String(r.received_on).slice(0, 10),
    reference: (r.reference as string | null) ?? null,
    receivingAccount: (r.receiving_account as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    proofFileId: (r.proof_file_id as string | null) ?? null,
    createdByName: String(r.created_by_name),
    createdAt: iso(r.created_at),
  };
}

export async function buildSummary(tx: Executor, auth: AuthContext, grantId: string | null): Promise<Summary> {
  const visible = grantVisibleSql(auth, sql`g.id`);
  const condition = grantId ? sql`g.id = ${grantId} and ${visible}` : sql`${visible} and g.status <> 'archived'`;
  const figures = await grantFigures(tx, condition);
  const groups = totalsByCurrency(figures);
  const primary = groups[0];
  const [active] = await tx.execute<{ count: number }>(
    sql`select count(*)::int as count from app.grants g where g.status = 'active' and ${visible}`,
  );
  const byCategory = (await categoryTotals(tx, condition)).filter((c) => !primary || c.currency === primary.currency);
  const holdings = (await memberHoldings(tx, condition)).filter((h) => !primary || h.currency === primary.currency);
  const recent = await queryTransactions(
    tx,
    auth,
    { grantId: grantId ?? undefined, receipt: 'any', deleted: false, page: 1, pageSize: 8 },
    { includeDeleted: false },
  );
  const fundingRows = await tx.execute<Record<string, unknown>>(sql`
    select f.id, f.grant_id, g.name as grant_name, f.amount::text, f.currency, f.exchange_rate::text,
           f.amount_reporting::text, f.received_on::text, f.reference, f.receiving_account, f.notes,
           f.proof_file_id, u.name as created_by_name, f.created_at
    from app.grant_funding f
    join app.grants g on g.id = f.grant_id
    join app.users u on u.id = f.created_by
    where f.deleted_at is null and ${condition}
    order by f.received_on desc, f.created_at desc
    limit 5
  `);
  return {
    scope: { grantId, currency: primary?.currency ?? null, mixedCurrencies: groups.length > 1 },
    totals: primary?.totals ?? toTotals({ approved: '0', received: '0', spent: '0', transferred: '0' }),
    otherCurrencies: groups.slice(1),
    activeGrants: active?.count ?? 0,
    missingReceipts: await missingReceiptCount(tx, condition),
    pendingApprovals: await pendingApprovalCount(tx, auth, grantId),
    dueReminders: await dueReminderCount(tx, auth, grantId),
    byCategory: byCategory.map(({ currency: _c, ...rest }) => rest),
    holdings: holdings.map(({ currency: _c, ...rest }) => rest),
    recent: recent.items,
    latestFunding: fundingRows.map(mapFunding),
  };
}

export default async function grantRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/grants', async (req): Promise<GrantListItem[]> =>
    withOrg(db, req.auth.organizationId, async (tx) => {
      const rows = await tx
        .select()
        .from(grants)
        .where(grantVisibleSql(req.auth, sql`${grants.id}`))
        .orderBy(
          sql`case ${grants.status} when 'active' then 0 when 'upcoming' then 1 when 'completed' then 2 else 3 end`,
          sql`${grants.startDate} desc`,
        );
      const figures = new Map(
        (await grantFigures(tx, grantVisibleSql(req.auth, sql`g.id`))).map((f) => [f.grantId, f]),
      );
      const members = await membersFor(tx, rows.map((r) => r.id));
      return rows.map((g) => {
        const f = figures.get(g.id);
        return {
          ...mapGrant(g, members.get(g.id) ?? []),
          totals: toTotals(f ?? { approved: g.approvedAmount, received: '0', spent: '0', transferred: '0' }),
        };
      });
    }),
  );

  app.post('/grants', async (req, reply) => {
    requirePermission(req.auth, 'grant.create');
    const input = grantCreateSchema.parse(req.body);
    const created = await withOrg(db, req.auth.organizationId, async (tx) => {
      await assertActiveCurrency(tx, input.currency, 'currency');
      await assertActiveCurrency(tx, input.spendingCurrency, 'spendingCurrency');
      const [row] = await tx
        .insert(grants)
        .values({
          organizationId: req.auth.organizationId,
          name: input.name,
          provider: input.provider,
          reference: input.reference ?? null,
          description: input.description ?? null,
          approvedAmount: input.approvedAmount,
          currency: input.currency,
          spendingCurrency: input.spendingCurrency,
          startDate: input.startDate,
          endDate: input.endDate,
          status: input.status,
          visibility: input.visibility,
          approvalEnabled: input.approvalEnabled,
          notes: input.notes ?? null,
          createdBy: req.auth.userId,
        })
        .returning();
      await logActivity(tx, req.auth, {
        action: 'grant.created',
        entityType: 'grant',
        entityId: row!.id,
        grantId: row!.id,
        summary: `${req.auth.name} created the grant ${row!.name}`,
        after: { name: row!.name, approvedAmount: row!.approvedAmount, currency: row!.currency },
      });
      return mapGrant(row!, []);
    });
    reply.status(201);
    return created;
  });

  app.get('/grants/:id', async (req) => {
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      await getAccessibleGrant(tx, req.auth, id);
      const [g] = await tx.select().from(grants).where(eq(grants.id, id));
      const members = await membersFor(tx, [id]);
      const [f] = await grantFigures(tx, sql`g.id = ${id}`);
      return { ...mapGrant(g!, members.get(id) ?? []), totals: toTotals(f!) } satisfies GrantListItem;
    });
  });

  app.patch('/grants/:id', async (req) => {
    requirePermission(req.auth, 'grant.update');
    const id = idParam(req.params);
    const input = grantUpdateSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      await getAccessibleGrant(tx, req.auth, id, { forUpdate: true });
      const [before] = await tx.select().from(grants).where(eq(grants.id, id));
      if (!before) throw notFound('Grant');
      if (input.spendingCurrency) await assertActiveCurrency(tx, input.spendingCurrency, 'spendingCurrency');
      const start = input.startDate ?? before.startDate;
      const end = input.endDate ?? before.endDate;
      if (end < start) throw badRequest('End date must be on or after the start date', { endDate: 'End date must be on or after the start date' });
      const values = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      const [row] = await tx
        .update(grants)
        .set({ ...values, updatedBy: req.auth.userId })
        .where(eq(grants.id, id))
        .returning();
      const changes = diff(before as unknown as Record<string, unknown>, values);
      if (changes) {
        await logActivity(tx, req.auth, {
          action: 'grant.updated',
          entityType: 'grant',
          entityId: id,
          grantId: id,
          summary: `${req.auth.name} updated the grant ${row!.name}`,
          ...changes,
        });
      }
      const members = await membersFor(tx, [id]);
      return mapGrant(row!, members.get(id) ?? []);
    });
  });

  app.put('/grants/:id/members', async (req) => {
    requirePermission(req.auth, 'grant.update');
    const id = idParam(req.params);
    const input = grantMembersSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const grant = await getAccessibleGrant(tx, req.auth, id, { forUpdate: true });
      const userIds = Array.from(new Set(input.userIds));
      if (userIds.length) {
        const found = await tx.select({ id: users.id }).from(users).where(inArray(users.id, userIds));
        if (found.length !== userIds.length) throw badRequest('One of the selected members no longer exists');
      }
      const before = (await membersFor(tx, [id])).get(id) ?? [];
      await tx.delete(grantMembers).where(eq(grantMembers.grantId, id));
      if (userIds.length) {
        await tx.insert(grantMembers).values(
          userIds.map((userId) => ({ grantId: id, userId, organizationId: req.auth.organizationId, createdBy: req.auth.userId })),
        );
      }
      await logActivity(tx, req.auth, {
        action: 'grant.members_updated',
        entityType: 'grant',
        entityId: id,
        grantId: id,
        summary: `${req.auth.name} updated who can see ${grant.name}`,
        before: { memberIds: before },
        after: { memberIds: userIds },
      });
      return { memberIds: userIds };
    });
  });

  app.get('/summary', async (req) => {
    const raw = (req.query as { grantId?: string }).grantId;
    const grantId = raw ? uuidSchema.parse(raw) : null;
    return withOrg(db, req.auth.organizationId, async (tx) => {
      if (grantId) await getAccessibleGrant(tx, req.auth, grantId);
      return buildSummary(tx, req.auth, grantId);
    });
  });

  app.get('/grants/:id/summary', async (req) => {
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      await getAccessibleGrant(tx, req.auth, id);
      return buildSummary(tx, req.auth, id);
    });
  });

  app.get('/grants/:id/funding', async (req) => {
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      await getAccessibleGrant(tx, req.auth, id);
      return listFunding(tx, id);
    });
  });

  app.get('/grants/:id/rates', async (req) => {
    const id = idParam(req.params);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      await getAccessibleGrant(tx, req.auth, id);
      const rows = await tx.execute<{ currency: string; rate: string }>(sql`
        select distinct on (currency) currency, exchange_rate::text as rate from (
          select currency, exchange_rate, created_at from app.expenses where grant_id = ${id} and deleted_at is null
          union all
          select currency, exchange_rate, created_at from app.grant_funding where grant_id = ${id} and deleted_at is null
          union all
          select currency, exchange_rate, created_at from app.transfers where grant_id = ${id} and deleted_at is null
        ) r
        order by currency, created_at desc
      `);
      return Object.fromEntries(rows.map((r) => [r.currency, r.rate]));
    });
  });

  app.post('/grants/:id/funding', async (req, reply) => {
    requirePermission(req.auth, 'funding.create');
    const id = idParam(req.params);
    const { fields, files: incoming } = await readMultipart(req, 1);
    const input = fundingCreateSchema.parse(emptyToUndefined(fields));
    const org = await withOrg(db, req.auth.organizationId, async (tx) => {
      const grant = await getAccessibleGrant(tx, req.auth, id);
      assertGrantWritable(grant);
      await assertActiveCurrency(tx, input.currency);
      return loadOrg(tx, req.auth.organizationId);
    });
    const stored = await prepareAndStore(app, org, `${req.auth.organizationId}/${id}/funding`, incoming, true);
    const created = await rollbackOnError(app, stored, () =>
      withOrg(db, req.auth.organizationId, async (tx) => {
        const grant = await getAccessibleGrant(tx, req.auth, id, { forUpdate: true });
        const { exchangeRate, amountReporting } = resolveRate(input.amount, input.currency, grant.currency, input.exchangeRate);
        let proofFileId: string | null = null;
        const proof = stored[0];
        if (proof) {
          const [f] = await tx
            .insert(files)
            .values({
              organizationId: req.auth.organizationId,
              grantId: id,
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
          .insert(grantFunding)
          .values({
            organizationId: req.auth.organizationId,
            grantId: id,
            amount: input.amount,
            currency: input.currency,
            exchangeRate,
            amountReporting,
            receivedOn: input.receivedOn,
            reference: input.reference ?? null,
            receivingAccount: input.receivingAccount ?? null,
            notes: input.notes ?? null,
            proofFileId,
            createdBy: req.auth.userId,
          })
          .returning();
        await logActivity(tx, req.auth, {
          action: 'funding.created',
          entityType: 'funding',
          entityId: row!.id,
          grantId: id,
          summary: `${req.auth.name} recorded ${formatMoney(input.amount, input.currency)} received for ${grant.name}`,
          after: { amount: input.amount, currency: input.currency, exchangeRate, amountReporting, receivedOn: input.receivedOn },
        });
        return row!;
      }),
    );
    reply.status(201);
    return created;
  });

  app.delete('/funding/:id', async (req) => {
    requirePermission(req.auth, 'funding.delete');
    const id = idParam(req.params);
    await withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx.select().from(grantFunding).where(and(eq(grantFunding.id, id), isNull(grantFunding.deletedAt)));
      if (!row) throw notFound('Funding entry');
      const grant = await getAccessibleGrant(tx, req.auth, row.grantId, { forUpdate: true });
      await tx
        .update(grantFunding)
        .set({ deletedAt: new Date().toISOString(), deletedBy: req.auth.userId, updatedBy: req.auth.userId })
        .where(eq(grantFunding.id, id));
      await logActivity(tx, req.auth, {
        action: 'funding.deleted',
        entityType: 'funding',
        entityId: id,
        grantId: row.grantId,
        summary: `${req.auth.name} deleted a funding entry of ${formatMoney(row.amount, row.currency)} from ${grant.name}`,
        before: { amount: row.amount, currency: row.currency, receivedOn: row.receivedOn },
      });
    });
    return { ok: true };
  });

  app.post('/funding/:id/restore', async (req) => {
    requirePermission(req.auth, 'expense.restore');
    const id = idParam(req.params);
    await withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx.select().from(grantFunding).where(eq(grantFunding.id, id));
      if (!row || !row.deletedAt) throw notFound('Deleted funding entry');
      const grant = await getAccessibleGrant(tx, req.auth, row.grantId, { forUpdate: true });
      await tx.update(grantFunding).set({ deletedAt: null, deletedBy: null, updatedBy: req.auth.userId }).where(eq(grantFunding.id, id));
      await logActivity(tx, req.auth, {
        action: 'funding.restored',
        entityType: 'funding',
        entityId: id,
        grantId: row.grantId,
        summary: `${req.auth.name} restored a funding entry of ${formatMoney(row.amount, row.currency)} on ${grant.name}`,
      });
    });
    return { ok: true };
  });

  app.get('/files/:id/link', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const id = idParam(req.params);
    const download = (req.query as { download?: string }).download === '1';
    const file = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [f] = await tx.select().from(files).where(and(eq(files.id, id), isNull(files.deletedAt)));
      if (!f) throw notFound('File');
      const grant = await getAccessibleGrant(tx, req.auth, f.grantId);
      await logActivity(tx, req.auth, {
        action: 'file.viewed',
        entityType: 'file',
        entityId: id,
        grantId: f.grantId,
        summary: `${req.auth.name} opened the proof file ${f.fileName} on ${grant.name}`,
      });
      return f;
    });
    const url = await app.deps.storage.signedUrl(file.storagePath, 300, download ? file.fileName : undefined);
    return { url, expiresIn: 300, fileName: file.fileName, mimeType: file.mimeType };
  });

}
