import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { REPORT_FORMAT_LABELS, type ReportFormat } from '@grantly/shared';
import { withOrg, type Database } from '../db/client';
import { reportExports } from '../db/schema';
import { logActivity } from './activity';
import type { AuthContext } from './context';
import { notify } from './notify';
import { buildConsolidatedPdf, buildGrantPdf } from './pdf';
import { collectAll, collectGrant, type Filters } from './report-data';
import type { FileStorage } from './storage';
import { writeConsolidatedXlsx, writeCsv, writeGrantXlsx, writeZip } from './tabular';

export const REPORT_TTL_HOURS = 24;
const MAX_CONCURRENT = 2;

const EXT: Record<ReportFormat, string> = { pdf: 'pdf', xlsx: 'xlsx', csv: 'csv', zip: 'zip' };
export const REPORT_MIME: Record<ReportFormat, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  zip: 'application/zip',
};

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'report';
}

export interface JobDeps {
  db: Database;
  storage: FileStorage;
  log: FastifyBaseLogger;
  dir: string;
}

interface QueuedJob {
  id: string;
  auth: AuthContext;
  input: Filters;
}

export class ReportJobs {
  private queue: QueuedJob[] = [];
  private running = 0;
  private sweeper: NodeJS.Timeout | null = null;

  constructor(private readonly deps: JobDeps) {}

  filePath(id: string, format: ReportFormat): string {
    return path.join(this.deps.dir, `${id}.${EXT[format]}`);
  }

  async start(): Promise<void> {
    await mkdir(this.deps.dir, { recursive: true, mode: 0o700 });
    await this.deps.db.execute(sql`
      update app.report_exports
      set status = 'failed', error_message = 'The server restarted while this report was being prepared. Please generate it again.'
      where status in ('pending', 'running')
    `);
    await this.sweep();
    this.sweeper = setInterval(() => void this.sweep().catch((err) => this.deps.log.error({ err }, 'Report sweep failed')), 30 * 60 * 1000);
    this.sweeper.unref();
  }

  stop(): void {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  async sweep(): Promise<void> {
    const cutoff = Date.now() - REPORT_TTL_HOURS * 3600 * 1000;
    const names = await readdir(this.deps.dir).catch(() => [] as string[]);
    for (const name of names) {
      const full = path.join(this.deps.dir, name);
      const info = await stat(full).catch(() => null);
      if (info && info.mtimeMs < cutoff) await rm(full, { recursive: true, force: true });
    }
    const completed = await this.deps.db.execute<{ id: string; format: ReportFormat; completed_at: string | null }>(sql`
      select id, format, completed_at from app.report_exports where status = 'completed'
    `);
    const gone: string[] = [];
    for (const r of completed) {
      const exists = await stat(this.filePath(r.id, r.format)).then(() => true, () => false);
      if (!exists) gone.push(r.id);
    }
    for (const id of gone) {
      await this.deps.db.execute(sql`update app.report_exports set status = 'expired', progress = 100 where id = ${id}`);
    }
  }

  enqueue(job: QueuedJob): void {
    this.queue.push(job);
    this.pump();
  }

  private pump(): void {
    while (this.running < MAX_CONCURRENT && this.queue.length) {
      const job = this.queue.shift()!;
      this.running++;
      void this.run(job).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  private async update(job: QueuedJob, values: Partial<typeof reportExports.$inferInsert>): Promise<void> {
    await withOrg(this.deps.db, job.auth.organizationId, (tx) => tx.update(reportExports).set(values).where(eq(reportExports.id, job.id)));
  }

  private async run(job: QueuedJob): Promise<void> {
    const { db, storage, log } = this.deps;
    const { auth, input } = job;
    const format = input.format;
    const target = this.filePath(job.id, format);
    const work = await mkdtemp(path.join(tmpdir(), 'grantly-job-'));
    let lastProgress = -1;
    const progress = async (value: number) => {
      const pct = Math.max(1, Math.min(99, Math.round(value)));
      if (pct - lastProgress < 5) return;
      lastProgress = pct;
      await this.update(job, { progress: pct });
    };
    const load = (p: string) => storage.download(p);
    try {
      await this.update(job, { status: 'running', progress: 1 });
      let fileName: string;
      let warnings: string[] = [];
      let label: string;
      if (input.grantId) {
        const data = await withOrg(db, auth.organizationId, (tx) => collectGrant(tx, auth, input.grantId!, input));
        await progress(10);
        fileName = `${slug(data.grant.name)}_${data.period.from}_${data.period.to}.${EXT[format]}`;
        label = data.grant.name;
        if (format === 'pdf') {
          warnings = (await buildGrantPdf(data, target, load, (f) => progress(10 + f * 85))).warnings;
        } else if (format === 'xlsx') {
          await writeGrantXlsx(data, target);
        } else if (format === 'csv') {
          await writeCsv([data], target, false);
        } else {
          const pdfPath = path.join(work, 'report.pdf');
          const csvPath = path.join(work, 'expenses.csv');
          const xlsxPath = path.join(work, 'report.xlsx');
          const pdfWarnings = (await buildGrantPdf(data, pdfPath, load, (f) => progress(10 + f * 40))).warnings;
          await writeCsv([data], csvPath, false);
          await writeGrantXlsx(data, xlsxPath);
          const zipWarnings = await writeZip(data, { pdfPath, csvPath, xlsxPath }, target, load, (f) => progress(50 + f * 45));
          warnings = Array.from(new Set([...pdfWarnings, ...zipWarnings]));
        }
      } else {
        const { consolidated, grants } = await withOrg(db, auth.organizationId, (tx) => collectAll(tx, auth, input));
        await progress(40);
        const stamp = new Date().toISOString().slice(0, 10);
        fileName = `all-grants_${stamp}.${EXT[format]}`;
        label = 'all grants';
        if (format === 'pdf') await buildConsolidatedPdf(consolidated, target);
        else if (format === 'xlsx') await writeConsolidatedXlsx(consolidated, grants, target);
        else await writeCsv(grants, target, true);
      }
      const size = (await stat(target)).size;
      await withOrg(db, auth.organizationId, async (tx) => {
        await tx
          .update(reportExports)
          .set({
            status: 'completed',
            progress: 100,
            fileName,
            sizeBytes: size,
            warnings: warnings.length,
            completedAt: new Date().toISOString(),
            errorMessage: warnings.length ? `Receipts not loaded: ${warnings.join('; ')}`.slice(0, 1000) : null,
          })
          .where(eq(reportExports.id, job.id));
        await logActivity(tx, auth, {
          action: 'report.generated',
          entityType: 'report',
          entityId: job.id,
          grantId: input.grantId ?? null,
          summary: `${auth.name} generated a ${REPORT_FORMAT_LABELS[format]} report for ${label}`,
          after: { ...input, sizeBytes: size, warnings: warnings.length },
        });
        await notify(tx, {
          organizationId: auth.organizationId,
          userIds: [auth.userId],
          type: 'report.ready',
          message: `Your ${REPORT_FORMAT_LABELS[format]} report for ${label} is ready to download${warnings.length ? ` (${warnings.length} receipt${warnings.length > 1 ? 's' : ''} could not be loaded)` : ''}`,
          entityType: 'report',
          entityId: job.id,
          grantId: input.grantId ?? null,
        });
      });
    } catch (err) {
      log.error({ err, reportId: job.id }, 'Report export failed');
      await rm(target, { force: true });
      const message = err instanceof Error && 'statusCode' in err ? err.message : 'The report could not be generated. Please try again or narrow the date range.';
      await withOrg(db, auth.organizationId, async (tx) => {
        await tx.update(reportExports).set({ status: 'failed', errorMessage: message.slice(0, 500) }).where(eq(reportExports.id, job.id));
        await notify(tx, {
          organizationId: auth.organizationId,
          userIds: [auth.userId],
          type: 'report.failed',
          message: `Your ${REPORT_FORMAT_LABELS[format]} report could not be generated: ${message}`,
          entityType: 'report',
          entityId: job.id,
          grantId: input.grantId ?? null,
        });
      }).catch((e) => log.error({ err: e }, 'Could not record report failure'));
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
}
