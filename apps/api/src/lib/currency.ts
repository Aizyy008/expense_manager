import { and, eq } from 'drizzle-orm';
import type { Executor } from '../db/client';
import { currencies } from '../db/schema';
import { badRequest } from './errors';
import { toReporting } from './decimal';

export async function assertActiveCurrency(tx: Executor, code: string, field = 'currency'): Promise<void> {
  const [row] = await tx
    .select({ code: currencies.code })
    .from(currencies)
    .where(and(eq(currencies.code, code), eq(currencies.isActive, true)));
  if (!row) throw badRequest(`${code} is not an active currency`, { [field]: 'Please choose an active currency' });
}

export function resolveRate(
  amount: string,
  currency: string,
  reportingCurrency: string,
  exchangeRate: string | undefined,
): { exchangeRate: string; amountReporting: string } {
  if (currency === reportingCurrency) return { exchangeRate: '1', amountReporting: toReporting(amount, '1') };
  if (!exchangeRate) {
    throw badRequest(`Please enter how many ${currency} equal 1 ${reportingCurrency}`, {
      exchangeRate: `Please enter how many ${currency} equal 1 ${reportingCurrency}`,
    });
  }
  return { exchangeRate, amountReporting: toReporting(amount, exchangeRate) };
}
