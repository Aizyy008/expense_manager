import { tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { normalizeDatabaseUrl } from './lib/db-url';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1, 'is missing').transform(normalizeDatabaseUrl).pipe(z.string().url('is not a valid postgres URL')),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
  SUPABASE_URL: z.string().url(),
  SUPABASE_SECRET_KEY: z.string().min(20),
  STORAGE_BUCKET: z.string().min(3).default('receipts'),
  CORS_ORIGINS: z
    .string()
    .optional()
    .transform((v) => v ?? '')
    .transform((v) => v.split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean)),
  WEB_APP_URL: z.string().url(),
  RATES_URL: z.string().url().default('https://open.er-api.com/v6/latest'),
  REPORT_DIR: z.string().min(1).default(path.join(tmpdir(), 'grantly-reports')),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const parsed = envSchema
      .transform((v) => ({ ...v, CORS_ORIGINS: v.CORS_ORIGINS.length ? v.CORS_ORIGINS : [v.WEB_APP_URL.replace(/\/$/, '')] }))
      .safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw new Error(`Invalid environment configuration: ${issues}`);
    }
    cached = parsed.data;
  }
  return cached;
}
