import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { migrate } from '../scripts/migrate';

const NAME = 'grantly-test-pg';

async function waitFor(url: string) {
  for (let i = 0; i < 60; i++) {
    try {
      const sql = postgres(url, { max: 1, onnotice: () => undefined });
      await sql`select 1`;
      await sql.end();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error('Test database did not start');
}

export default async function setup({ provide }: { provide: (key: string, value: string) => void }) {
  let url = process.env.TEST_DATABASE_URL;
  let started = false;
  if (!url) {
    execFileSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });
    execFileSync('docker', ['run', '-d', '--name', NAME, '-e', 'POSTGRES_PASSWORD=test', '-p', '127.0.0.1:55432:5432', 'postgres:16-alpine'], {
      stdio: 'ignore',
    });
    started = true;
    url = 'postgres://postgres:test@127.0.0.1:55432/postgres';
  }
  await waitFor(url);
  await migrate(url);
  provide('databaseUrl', url);
  return () => {
    if (started) execFileSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });
  };
}

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}
