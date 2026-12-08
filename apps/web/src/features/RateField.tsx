import { useEffect, useRef } from 'react';
import { Field, Input } from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';
import { formatRate, useMarketRate } from './MarketRate';

export function RateField({
  currency,
  reportingCurrency,
  amount,
  value,
  onChange,
  error,
  fallback,
  autoFill = true,
}: {
  currency: string;
  reportingCurrency: string;
  amount: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  fallback?: string;
  autoFill?: boolean;
}) {
  const market = useMarketRate(reportingCurrency, currency);
  const filled = useRef('');
  const marketValue = market.rate ? String(Number(market.rate.toFixed(4))) : '';
  const pair = `${reportingCurrency}>${currency}`;
  useEffect(() => {
    if (!autoFill || !currency || currency === reportingCurrency || filled.current === pair) return;
    const next = marketValue || (market.failed && fallback ? String(Number(fallback)) : '');
    if (!next) return;
    filled.current = pair;
    onChange(next);
  }, [autoFill, pair, currency, reportingCurrency, marketValue, market.failed, fallback, onChange]);
  if (!currency || currency === reportingCurrency) return null;
  const rate = Number(value);
  const amt = Number(String(amount).replace(/,/g, ''));
  const converted = rate > 0 && amt > 0 ? amt / rate : null;
  const differs = marketValue && Number(value) !== Number(marketValue);
  return (
    <Field
      label={`Exchange rate: 1 ${reportingCurrency} equals how many ${currency}?`}
      required
      error={error}
      hint={converted !== null ? `Recorded as ${formatMoney(converted, reportingCurrency)}. This rate is saved with the record and never changes later.` : 'The rate is saved with this record and never recalculated later.'}
    >
      {(id, d) => (
        <div>
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm text-muted">1 {reportingCurrency} =</span>
            <Input
              id={id}
              aria-describedby={d}
              inputMode="decimal"
              value={value}
              onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))}
              className="num pr-14 pl-20"
              invalid={!!error}
              placeholder="0.00"
            />
            <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-sm text-muted">{currency}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            {market.loading && <span>Loading today's market rate…</span>}
            {market.failed && <span>Today's market rate is not available. Enter the rate you were given.</span>}
            {market.rate && (
              <>
                <span>
                  Market rate today: <span className="num font-medium text-ink">1 {reportingCurrency} = {formatRate(market.rate)} {currency}</span>
                  {market.updatedAt && <span className="text-subtle"> · {formatDateTime(market.updatedAt)}</span>}
                </span>
                {differs && (
                  <button type="button" onClick={() => onChange(marketValue)} className="font-medium text-accent hover:underline">
                    Use market rate
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </Field>
  );
}
