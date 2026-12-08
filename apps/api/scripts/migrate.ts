import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeDatabaseUrl } from '../src/lib/db-url';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

export async function migrate(databaseUrl: string, dir?: string): Promise<string[]> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = dir ? [dir] : [path.resolve(here, '../drizzle'), path.resolve(here, '../../drizzle')];
  let migrationsDir = '';
  let files: string[] = [];
  for (const c of candidates) {
    try {
      files = (await readdir(c)).filter((f) => f.endsWith('.sql')).sort();
      migrationsDir = c;
      break;
    } catch {
      continue;
    }
  }
  if (!migrationsDir) throw new Error('Migrations directory not found');
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => undefined });
  const applied: string[] = [];
  try {
    await sql`create schema if not exists app`;
    await sql`create table if not exists app.schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const done = new Set((await sql<{ name: string }[]>`select name from app.schema_migrations`).map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      const body = await readFile(path.join(migrationsDir, file), 'utf8');
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into app.schema_migrations (name) values (${file})`;
      });
      applied.push(file);
    }
  } finally {
    await sql.end();
  }
  return applied;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  migrate(normalizeDatabaseUrl(url))
    .then((applied) => {
      console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
