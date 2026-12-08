import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { currencySchema, type LiveRates } from '@grantly/shared';
import { withOrg } from '../db/client';
import { badRequest } from '../lib/errors';
import { marketRates } from '../lib/live-rates';

export default async function rateRoutes(app: FastifyInstance) {
  const { db, env } = app.deps;

  app.get('/rates/live', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req): Promise<LiveRates> => {
    const parsed = currencySchema.safeParse(String((req.query as { base?: string }).base ?? '').toUpperCase());
    if (!parsed.success) throw badRequest('Please choose a valid base currency');
    const base = parsed.data;
    const active = await withOrg(db, req.auth.organizationId, (tx) =>
      tx.execute<{ code: string }>(sql`select code from app.currencies where is_active = true`),
    );
    const market = await marketRates(base, env.RATES_URL);
    const rates: Record<string, string> = {};
    for (const { code } of active) {
      const value = market.rates[code];
      if (code !== base && value) rates[code] = String(value);
    }
    return { base, rates, updatedAt: market.updatedAt, nextUpdateAt: market.nextUpdateAt, source: 'ExchangeRate-API' };
  });
}
