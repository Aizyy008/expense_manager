import { createDb } from './db/client';
import { buildApp } from './app';
import { env } from './env';
import { createJwtVerifier } from './lib/jwt';
import { SupabaseStorage } from './lib/storage';
import { createAdminClient } from './lib/supabase';

async function main() {
  const config = env();
  const { db, close } = createDb(config.DATABASE_URL, config.DATABASE_POOL_MAX);
  const supabase = createAdminClient(config.SUPABASE_URL, config.SUPABASE_SECRET_KEY);
  const storage = new SupabaseStorage(supabase, config.STORAGE_BUCKET);
  await storage.ensureBucket();
  const app = await buildApp({ env: config, db, storage, supabase, verifyToken: createJwtVerifier(config.SUPABASE_URL) });
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down');
    await app.close();
    await close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  await app.listen({ port: config.PORT, host: config.HOST });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
