import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { reportExportSchema, type ReportExportRecord } from '@grantly/shared';
import { withOrg, type Executor } from '../db/client';
import { reportExports } from '../db/schema';
import { getAccessibleGrant, requirePermission } from '../lib/access';
import type { AuthContext } from '../lib/context';
import { logActivity } from '../lib/activity';
import { add, sub } from '../lib/decimal';
import { AppError } from '../lib/errors';
import { COUNTED_EXPENSE } from '../lib/finance';
import { buildGrantPdf, type ReportData, type ReportExpense } from '../lib/pdf';
import { iso } from '../lib/time';
import { loadOrg } from './org';

type Filters = ReturnType<typeof reportExportSchema.parse>;

async function collect(tx: Executor, auth: AuthContext, input: Filters): Promise<ReportData> {
  const grant = await getAccessibleGrant(tx, auth, input.grantId);
  const org = await loadOrg(tx, auth.organizationId);
  const [refRow] = await tx.execute<{ reference: string | null }>(sql`select reference from app.grants where id = ${grant.id}`);
  const from = input.from ?? grant.startDate;
  const to = input.to ?? grant.endDate;
  const expenseFilters: SQL[] = [sql`e.grant_id = ${grant.id}`, COUNTED_EXPENSE, sql`e.spent_on between ${from}::date and ${to}::date`];
  if (input.categoryId) expenseFilters.push(sql`e.category_id = ${input.categoryId}`);
  if (input.memberId) expenseFilters.push(sql`e.paid_by = ${input.memberId}`);
  const hasReceipt = sql`exists (select 1 from app.expense_attachments a where a.expense_id = e.id and a.deleted_at is null)`;
  if (input.receipt === 'missing') expenseFilters.push(sql`not ${hasReceipt}`);
  if (input.receipt === 'attached') expenseFilters.push(hasReceipt);
  const rows = await tx.execute<Record<string, unknown>>(sql`
    select e.id, e.title, c.name as category_name, e.spent_on::text as spent_on, e.amount::text as amount, e.currency,
           e.amount_reporting::text as amount_reporting, u.name as paid_by_name,
           coalesce((
             select json_agg(json_build_object(
               'id', a.id, 'storagePath', a.storage_path, 'fileName', a.file_name, 'mimeType', a.mime_type,
               'width', a.width, 'height', a.height) order by a.sort_order, a.created_at)
             from app.expense_attachments a where a.expense_id = e.id and a.deleted_at is null
           ), '[]'::json) as attachments
    from app.expenses e
    join app.categories c on c.id = e.category_id
    join app.users u on u.id = e.paid_by
    where ${sql.join(expenseFilters, sql` and `)}
    order by e.spent_on asc, e.created_at asc
  `);
  const expensesList: ReportExpense[] = rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    categoryName: String(r.category_name),
    spentOn: String(r.spent_on),
    amount: String(r.amount),
    currency: String(r.currency),
    amountReporting: String(r.amount_reporting),
    paidByName: String(r.paid_by_name),
    attachments: (typeof r.attachments === 'string' ? JSON.parse(r.attachments) : r.attachments) as ReportExpense['attachments'],
  }));
  const funding = await tx.execute<{ receivedOn: string; reference: string | null; amount: string; currency: string; amountReporting: string }>(sql`
    select received_on::text as "receivedOn", reference, amount::text as amount, currency, amount_reporting::text as "amountReporting"
    from app.grant_funding
    where grant_id = ${grant.id} and deleted_at is null and received_on between ${from}::date and ${to}::date
    order by received_on asc
  `);
  const transferRows = await tx.execute<{ sentOn: string; recipient: string; purpose: string; amount: string; currency: string; amountReporting: string }>(sql`
    select t.sent_on::text as "sentOn", coalesce(u.name, t.recipient_name) as recipient, t.purpose, t.amount::text as amount,
           t.currency, t.amount_reporting::text as "amountReporting"
    from app.transfers t left join app.users u on u.id = t.recipient_user_id
    where t.grant_id = ${grant.id} and t.deleted_at is null and t.sent_on between ${from}::date and ${to}::date
    ${input.memberId ? sql`and t.recipient_user_id = ${input.memberId}` : sql``}
    order by t.sent_on asc
  `);
  const categoryMap = new Map<string, { name: string; amount: string; count: number }>();
  for (const e of expensesList) {
    const c = categoryMap.get(e.categoryName) ?? { name: e.categoryName, amount: '0', count: 0 };
    categoryMap.set(e.categoryName, { name: c.name, amount: add(c.amount, e.amountReporting), count: c.count + 1 });
  }
  const received = add(...funding.map((f) => f.amountReporting));
  const spent = add(...expensesList.map((e) => e.amountReporting));
  const filterParts: string[] = [];
  if (input.categoryId) filterParts.push(`category ${expensesList[0]?.categoryName ?? 'selected'}`);
  if (input.memberId) filterParts.push(`paid by ${expensesList[0]?.paidByName ?? 'selected member'}`);
  if (input.receipt === 'missing') filterParts.push('only expenses with missing receipts');
  if (input.receipt === 'attached') filterParts.push('only expenses with receipts');
  return {
    organizationName: org.name,
    grant: {
      name: grant.name,
      provider: grant.provider,
      reference: refRow?.reference ?? null,
      currency: grant.currency,
      approvedAmount: grant.approvedAmount,
      startDate: grant.startDate,
      endDate: grant.endDate,
    },
    period: { from, to },
    filtersLabel: filterParts.length ? filterParts.join(', ') : null,
    totals: {
      approved: grant.approvedAmount,
      received,
      spent,
      remaining: sub(received, spent),
      transferred: add(...transferRows.map((t) => t.amountReporting)),
    },
    funding: [...funding],
    transfers: [...transferRows],
    expenses: expensesList,
    categories: [...categoryMap.values()].sort((a, b) => Number(b.amount) - Number(a.amount)),
    generatedBy: auth.name,
    generatedAt: new Date(),
  };
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'grant';
}

export default async function reportRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.post('/reports/preview', async (req) => {
    requirePermission(req.auth, 'report.export');
    const input = reportExportSchema.parse({ format: 'pdf', ...(req.body as object) });
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const data = await collect(tx, req.auth, input);
      return {
        period: data.period,
        currency: data.grant.currency,
        totals: data.totals,
        expenseCount: data.expenses.length,
        receiptCount: data.expenses.reduce((n, e) => n + e.attachments.length, 0),
        missingReceipts: data.expenses.filter((e) => !e.attachments.length).length,
        fundingCount: data.funding.length,
        transferCount: data.transfers.length,
        categories: data.categories,
      };
    });
  });

  app.post('/reports/export', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    requirePermission(req.auth, 'report.export');
    const input = reportExportSchema.parse(req.body);
    const { data, exportId } = await withOrg(db, req.auth.organizationId, async (tx) => {
      const collected = await collect(tx, req.auth, input);
      const [rec] = await tx
        .insert(reportExports)
        .values({
          organizationId: req.auth.organizationId,
          grantId: input.grantId,
          requestedBy: req.auth.userId,
          createdBy: req.auth.userId,
          format: input.format,
          filtersJson: input,
          status: 'pending',
        })
        .returning({ id: reportExports.id });
      return { data: collected, exportId: rec!.id };
    });
    const dir = await mkdtemp(path.join(tmpdir(), 'grantly-report-'));
    const file = path.join(dir, 'report.pdf');
    let result: Awaited<ReturnType<typeof buildGrantPdf>>;
    try {
      result = await buildGrantPdf(data, file, (p) => app.deps.storage.download(p));
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      const message = err instanceof Error ? err.message : 'Unknown error';
      await withOrg(db, req.auth.organizationId, (tx) =>
        tx.update(reportExports).set({ status: 'failed', errorMessage: message.slice(0, 500) }).where(eq(reportExports.id, exportId)),
      );
      req.log.error({ err }, 'Report export failed');
      throw new AppError(500, 'EXPORT_FAILED', 'The report could not be generated. Nothing was left out silently; please try again or narrow the date range.');
    }
    await withOrg(db, req.auth.organizationId, async (tx) => {
      await tx
        .update(reportExports)
        .set({ status: 'completed', errorMessage: result.warnings.length ? `Receipts not loaded: ${result.warnings.join('; ')}`.slice(0, 1000) : null })
        .where(eq(reportExports.id, exportId));
      await logActivity(tx, req.auth, {
        action: 'report.generated',
        entityType: 'report',
        entityId: exportId,
        grantId: input.grantId,
        summary: `${req.auth.name} generated a PDF report for ${data.grant.name} (${data.expenses.length} expenses, ${result.pages} pages)`,
        after: { ...input, pages: result.pages, warnings: result.warnings.length },
      });
    });
    const fileName = `${slug(data.grant.name)}_${data.period.from}_${data.period.to}.pdf`;
    reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="${fileName}"`)
      .header('Cache-Control', 'no-store')
      .header('X-Report-Warnings', String(result.warnings.length));
    const stream = createReadStream(file);
    stream.on('close', () => {
      void rm(dir, { recursive: true, force: true });
    });
    return reply.send(stream);
  });

  app.get('/reports/exports', async (req): Promise<ReportExportRecord[]> => {
    requirePermission(req.auth, 'report.export');
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const rows = await tx.execute<Record<string, unknown>>(sql`
        select r.id, r.grant_id, g.name as grant_name, r.status, u.name as requested_by_name, r.filters_json, r.error_message, r.created_at
        from app.report_exports r
        join app.grants g on g.id = r.grant_id
        join app.users u on u.id = r.requested_by
        order by r.created_at desc limit 20
      `);
      return rows.map((r) => ({
        id: String(r.id),
        grantId: String(r.grant_id),
        grantName: String(r.grant_name),
        status: r.status as ReportExportRecord['status'],
        requestedByName: String(r.requested_by_name),
        filters: (r.filters_json ?? {}) as Record<string, unknown>,
        errorMessage: (r.error_message as string | null) ?? null,
        createdAt: iso(r.created_at),
      }));
    });
  });
}
