import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { reportExportSchema, uuidSchema, type ReportExportRecord, type ReportFormat } from '@grantly/shared';
import { withOrg, type Executor } from '../db/client';
import { reportExports } from '../db/schema';
import { getAccessibleGrant, hasPermission, requirePermission } from '../lib/access';
import type { AuthContext } from '../lib/context';
import { AppError, notFound } from '../lib/errors';
import { collectAll, collectGrant } from '../lib/report-data';
import { REPORT_MIME } from '../lib/report-jobs';
import { iso, isoOrNull } from '../lib/time';

const idParam = (params: unknown) => uuidSchema.parse((params as { id: string }).id);

async function listExports(tx: Executor, auth: AuthContext, id?: string): Promise<ReportExportRecord[]> {
  const rows = await tx.execute<Record<string, unknown>>(sql`
    select r.id, r.scope, r.grant_id, g.name as grant_name, r.format, r.status, r.progress, r.file_name, r.size_bytes,
           r.warnings, u.name as requested_by_name, r.filters_json, r.error_message, r.created_at, r.completed_at
    from app.report_exports r
    left join app.grants g on g.id = r.grant_id
    join app.users u on u.id = r.requested_by
    where ${id ? sql`r.id = ${id}` : sql`true`}
      ${hasPermission(auth, 'grant.viewAll') ? sql`` : sql`and r.requested_by = ${auth.userId}`}
    order by r.created_at desc
    limit 30
  `);
  return rows.map((r) => ({
    id: String(r.id),
    scope: r.scope as ReportExportRecord['scope'],
    grantId: (r.grant_id as string | null) ?? null,
    grantName: (r.grant_name as string | null) ?? null,
    format: r.format as ReportFormat,
    status: r.status as ReportExportRecord['status'],
    progress: Number(r.progress ?? 0),
    fileName: (r.file_name as string | null) ?? null,
    sizeBytes: r.size_bytes === null || r.size_bytes === undefined ? null : Number(r.size_bytes),
    warnings: Number(r.warnings ?? 0),
    requestedByName: String(r.requested_by_name),
    filters: (r.filters_json ?? {}) as Record<string, unknown>,
    errorMessage: (r.error_message as string | null) ?? null,
    createdAt: iso(r.created_at),
    completedAt: isoOrNull(r.completed_at),
  }));
}

export default async function reportRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.post('/reports/preview', async (req) => {
    requirePermission(req.auth, 'report.export');
    const input = reportExportSchema.parse({ format: 'pdf', ...(req.body as object) });
    return withOrg(db, req.auth.organizationId, async (tx) => {
      if (!input.grantId) {
        const { consolidated } = await collectAll(tx, req.auth, input);
        return {
          scope: 'all' as const,
          grantCount: consolidated.grants.length,
          currencyTotals: consolidated.currencyTotals,
          expenseCount: consolidated.grants.reduce((n, g) => n + g.expenseCount, 0),
          missingReceipts: consolidated.grants.reduce((n, g) => n + g.missingReceipts, 0),
        };
      }
      const data = await collectGrant(tx, req.auth, input.grantId, input);
      return {
        scope: 'grant' as const,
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
    const record = await withOrg(db, req.auth.organizationId, async (tx) => {
      if (input.grantId) await getAccessibleGrant(tx, req.auth, input.grantId);
      const [active] = await tx.execute<{ count: number }>(sql`
        select count(*)::int as count from app.report_exports
        where requested_by = ${req.auth.userId} and status in ('pending', 'running')
      `);
      if ((active?.count ?? 0) >= 3) {
        throw new AppError(429, 'TOO_MANY_EXPORTS', 'You already have reports being prepared. Please wait for them to finish.');
      }
      const [rec] = await tx
        .insert(reportExports)
        .values({
          organizationId: req.auth.organizationId,
          grantId: input.grantId ?? null,
          scope: input.grantId ? 'grant' : 'all',
          requestedBy: req.auth.userId,
          createdBy: req.auth.userId,
          format: input.format,
          filtersJson: input,
          status: 'pending',
        })
        .returning({ id: reportExports.id });
      return rec!;
    });
    app.reports.enqueue({ id: record.id, auth: { ...req.auth }, input });
    const [created] = await withOrg(db, req.auth.organizationId, (tx) => listExports(tx, req.auth, record.id));
    reply.status(202);
    return created;
  });

  app.get('/reports/exports', async (req): Promise<ReportExportRecord[]> => {
    requirePermission(req.auth, 'report.export');
    return withOrg(db, req.auth.organizationId, (tx) => listExports(tx, req.auth));
  });

  app.get('/reports/exports/:id', async (req): Promise<ReportExportRecord> => {
    requirePermission(req.auth, 'report.export');
    const id = idParam(req.params);
    const [record] = await withOrg(db, req.auth.organizationId, (tx) => listExports(tx, req.auth, id));
    if (!record) throw notFound('Report');
    return record;
  });

  app.get('/reports/exports/:id/download', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    requirePermission(req.auth, 'report.export');
    const id = idParam(req.params);
    const record = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [r] = await listExports(tx, req.auth, id);
      if (!r) throw notFound('Report');
      if (r.grantId) await getAccessibleGrant(tx, req.auth, r.grantId);
      return r;
    });
    if (record.status !== 'completed' || !record.fileName) {
      throw new AppError(409, 'REPORT_NOT_READY', record.status === 'expired' ? 'This report has expired. Please generate it again.' : 'This report is not ready yet.');
    }
    const file = app.reports.filePath(record.id, record.format);
    const info = await stat(file).catch(() => null);
    if (!info) {
      await withOrg(db, req.auth.organizationId, (tx) => tx.update(reportExports).set({ status: 'expired' }).where(eq(reportExports.id, id)));
      throw new AppError(410, 'REPORT_EXPIRED', 'This report has expired. Please generate it again.');
    }
    reply
      .header('Content-Type', REPORT_MIME[record.format])
      .header('Content-Length', String(info.size))
      .header('Content-Disposition', `attachment; filename="${record.fileName.replace(/[^\w.\-]/g, '_')}"`)
      .header('Cache-Control', 'no-store')
      .header('X-Report-Warnings', String(record.warnings));
    return reply.send(createReadStream(file));
  });
}
