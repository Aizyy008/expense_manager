import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import postgres from 'postgres';
import sharp from 'sharp';
import { inject } from 'vitest';
import { buildApp } from '../src/app';
import { createDb, type DbHandle } from '../src/db/client';
import type { Env } from '../src/env';
import type { FileStorage } from '../src/lib/storage';
import { seedOrganization } from '../scripts/bootstrap';

export class MemoryStorage implements FileStorage {
  objects = new Map<string, { body: Buffer; type: string }>();
  failDownloads = new Set<string>();
  async ensureBucket() {}
  async put(path: string, body: Buffer, type: string) {
    if (this.objects.has(path)) throw new Error('exists');
    this.objects.set(path, { body, type });
  }
  async remove(paths: string[]) {
    for (const p of paths) this.objects.delete(p);
  }
  async signedUrl(path: string, expires: number) {
    if (!this.objects.has(path)) throw new Error('missing');
    return `https://storage.test/${path}?expires=${expires}`;
  }
  async download(path: string) {
    if (this.failDownloads.has(path)) throw new Error('unreadable');
    const o = this.objects.get(path);
    if (!o) throw new Error('missing');
    return o.body;
  }
}

export interface TestContext {
  app: FastifyInstance;
  sql: postgres.Sql;
  storage: MemoryStorage;
  handle: DbHandle;
  orgId: string;
  ownerId: string;
  roles: Record<string, string>;
  categories: Record<string, string>;
  addUser: (name: string, roleName: string, orgId?: string) => Promise<string>;
  close: () => Promise<void>;
}

export async function setupContext(): Promise<TestContext> {
  const url = inject('databaseUrl');
  const sql = postgres(url, { max: 2, onnotice: () => undefined });
  const handle = createDb(url, 4);
  const storage = new MemoryStorage();
  const ratesServer = await startRatesServer();
  const env: Env = {
    NODE_ENV: 'test',
    PORT: 0,
    HOST: '127.0.0.1',
    DATABASE_URL: url,
    DATABASE_POOL_MAX: 4,
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-secret-key-not-used-000',
    STORAGE_BUCKET: 'receipts',
    CORS_ORIGINS: ['http://localhost:5173'],
    WEB_APP_URL: 'http://localhost:5173',
    LOG_LEVEL: 'error',
    RATES_URL: `http://127.0.0.1:${(ratesServer.address() as AddressInfo).port}/latest`,
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: 465,
    EMAIL_FROM: 'Grantly <test@example.com>',
    EMAIL_MONTHLY_LIMIT: 1000,
    EMAIL_DAILY_LIMIT: 100,
    REPORT_DIR: mkdtempSync(path.join(tmpdir(), 'grantly-test-reports-')),
  };
  const app = await buildApp({
    env,
    db: handle.db,
    storage,
    supabase: null,
    mailTransport: { sendMail: async (m) => (sentEmails.push({ to: m.to, subject: m.subject, text: m.text }), { messageId: randomUUID() }) },
    verifyToken: async (token) => {
      if (!/^[0-9a-f-]{36}$/.test(token)) throw Object.assign(new Error('bad'), { statusCode: 401 });
      return { sub: token };
    },
  });
  const ownerId = randomUUID();
  const orgId = await seedOrganization(sql, {
    orgName: `Org ${ownerId.slice(0, 6)}`,
    currency: 'USD',
    ownerId,
    ownerName: 'Owner Person',
    ownerEmail: `${ownerId}@example.com`,
  });
  const roleRows = await sql<{ id: string; name: string }[]>`select id, name from app.roles where organization_id = ${orgId}`;
  const catRows = await sql<{ id: string; name: string }[]>`select id, name from app.categories where organization_id = ${orgId}`;
  const roles = Object.fromEntries(roleRows.map((r) => [r.name, r.id]));
  const categories = Object.fromEntries(catRows.map((r) => [r.name, r.id]));
  const addUser = async (name: string, roleName: string, targetOrg = orgId) => {
    const id = randomUUID();
    const [role] = await sql<{ id: string }[]>`select id from app.roles where organization_id = ${targetOrg} and name = ${roleName}`;
    await sql`insert into app.users (id, organization_id, name, email, role_id) values (${id}, ${targetOrg}, ${name}, ${`${id}@example.com`}, ${role!.id})`;
    return id;
  };
  return {
    app,
    sql,
    storage,
    handle,
    orgId,
    ownerId,
    roles,
    categories,
    addUser,
    close: async () => {
      await app.close();
      await handle.close();
      await sql.end();
      await new Promise((resolve) => ratesServer.close(resolve));
    },
  };
}

export function as(userId: string) {
  return { authorization: `Bearer ${userId}` };
}

export async function jpeg(width = 2400, height = 3200): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 240, g: 240, b: 230 } } })
    .jpeg({ quality: 90 })
    .withMetadata({ exif: { IFD0: { Copyright: 'gps-test' } } })
    .toBuffer();
}

export function form(fields: Record<string, string>, files: { name: string; body: Buffer; type: string; field?: string }[] = []) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  for (const f of files) fd.append(f.field ?? 'receipts', new Blob([new Uint8Array(f.body)], { type: f.type }), f.name);
  return fd;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export const sentEmails: { to: string; subject: string; text: string }[] = [];

async function startRatesServer(): Promise<Server> {
  const server = createServer((req, res) => {
    const base = (req.url ?? '').split('/').pop() ?? 'USD';
    const now = Math.floor(Date.now() / 1000);
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        result: 'success',
        base_code: base,
        time_last_update_unix: now - 3600,
        time_next_update_unix: now + 3600,
        rates: { [base]: 1, PKR: 280.5, EUR: 0.92, GBP: 0.79, XYZ: 5 },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}
