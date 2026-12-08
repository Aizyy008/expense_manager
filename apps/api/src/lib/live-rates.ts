import { z } from 'zod';
import { AppError } from './errors';

const providerSchema = z.object({
  result: z.literal('success'),
  base_code: z.string().length(3),
  time_last_update_unix: z.number(),
  time_next_update_unix: z.number(),
  rates: z.record(z.string(), z.number().positive()),
});

export interface MarketRates {
  base: string;
  rates: Record<string, number>;
  updatedAt: string;
  nextUpdateAt: string;
  fetchedAt: number;
}

const TTL_MS = 60 * 60 * 1000;
const STALE_MS = 3 * 24 * 60 * 60 * 1000;
const cache = new Map<string, MarketRates>();
const inflight = new Map<string, Promise<MarketRates>>();

async function download(base: string, sourceUrl: string): Promise<MarketRates> {
  const res = await fetch(`${sourceUrl.replace(/\/$/, '')}/${encodeURIComponent(base)}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Rate provider answered ${res.status}`);
  const data = providerSchema.parse(await res.json());
  return {
    base: data.base_code,
    rates: data.rates,
    updatedAt: new Date(data.time_last_update_unix * 1000).toISOString(),
    nextUpdateAt: new Date(data.time_next_update_unix * 1000).toISOString(),
    fetchedAt: Date.now(),
  };
}

export async function marketRates(base: string, sourceUrl: string): Promise<MarketRates> {
  const cached = cache.get(base);
  const fresh = cached && Date.now() - cached.fetchedAt < TTL_MS && Date.now() < Date.parse(cached.nextUpdateAt) + 5 * 60 * 1000;
  if (cached && fresh) return cached;
  let pending = inflight.get(base);
  if (!pending) {
    pending = download(base, sourceUrl).finally(() => inflight.delete(base));
    inflight.set(base, pending);
  }
  try {
    const next = await pending;
    cache.set(base, next);
    return next;
  } catch (err) {
    if (cached && Date.now() - cached.fetchedAt < STALE_MS) return cached;
    throw new AppError(503, 'RATES_UNAVAILABLE', 'Market exchange rates are not available right now. Please enter the rate yourself.', undefined, {
      reason: err instanceof Error ? err.message : 'unknown',
    });
  }
}
