import type { Totals } from '@grantly/shared';
import { formatMoney } from '@/lib/format';
import { Card, ProgressBar, Skeleton, cn } from '@/components/ui';
import { MarketEquivalent, formatApprox, useMarketRate } from './MarketRate';

export function BalanceCard({
  totals,
  currency,
  localCurrency,
  loading,
  label = 'Available balance',
}: {
  totals?: Totals;
  currency?: string | null;
  localCurrency?: string | null;
  loading?: boolean;
  label?: string;
}) {
  if (loading || !totals || !currency) {
    return (
      <Card className="p-5 sm:p-6">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="mt-3 h-10 w-56" />
        <div className="mt-6 grid grid-cols-3 gap-4">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      </Card>
    );
  }
  return <Loaded totals={totals} currency={currency} localCurrency={localCurrency} label={label} />;
}

function Loaded({ totals, currency, localCurrency, label }: { totals: Totals; currency: string; localCurrency?: string | null; label: string }) {
  const market = useMarketRate(currency, localCurrency);
  const negative = Number(totals.remaining) < 0;
  return (
    <Card className="p-5 sm:p-6">
      <p className="text-sm font-medium text-muted">{label}</p>
      <p className={cn('num mt-1 text-[34px] leading-tight font-semibold tracking-tight sm:text-[40px]', negative ? 'text-danger' : 'text-ink')}>
        {formatMoney(totals.remaining, currency)}
      </p>
      <MarketEquivalent amount={totals.remaining} from={currency} to={localCurrency} className="mt-2" />
      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line pt-5 sm:grid-cols-4">
        <Stat label="Received" value={formatMoney(totals.received, currency)} />
        <Stat label="Spent" value={formatMoney(totals.spent, currency)} />
        <Stat label="Transferred" value={formatMoney(totals.transferred, currency)} />
        <Stat label="Not yet received" value={formatMoney(totals.unreceived, currency)} />
      </dl>
      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-3 text-sm">
          <span className="shrink-0 text-muted">Budget used</span>
          <span className="num font-medium text-ink">
            {totals.utilization}% of {formatMoney(totals.approved, currency)}
          </span>
        </div>
        <ProgressBar value={totals.utilization} />
        {market.rate && localCurrency && (
          <p className="num mt-2 text-right text-sm text-muted">Total grant ≈ {formatApprox(Number(totals.approved) * market.rate, localCurrency)}</p>
        )}
      </div>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium tracking-wide text-muted uppercase">{label}</dt>
      <dd className="num mt-0.5 truncate text-[15px] font-semibold text-ink" title={value}>
        {value}
      </dd>
    </div>
  );
}
