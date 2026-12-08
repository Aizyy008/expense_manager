import type { LocalTotals, Totals } from '@grantly/shared';
import { formatMoney } from '@/lib/format';
import { Card, ProgressBar, Skeleton, cn } from '@/components/ui';
import { MarketEquivalent, formatApprox, formatRate, useMarketRate } from './MarketRate';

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
  const local = localFigures(totals, localCurrency, market.rate);
  const negative = Number(totals.remaining) < 0;
  return (
    <Card className="p-5 sm:p-6">
      <p className="text-sm font-medium text-muted">{label}</p>
      <p className={cn('num mt-1 text-[34px] leading-tight font-semibold tracking-tight sm:text-[40px]', negative ? 'text-danger' : 'text-ink')}>
        {formatMoney(totals.remaining, currency)}
      </p>
      {local ? (
        <p className="num mt-2 text-sm text-muted">
          <span className={cn('font-semibold', local.remaining < 0 ? 'text-danger' : 'text-ink')}>{formatMoney(local.remaining, local.currency)}</span>
          <span aria-hidden> · </span>
          {formatMoney(local.received, local.currency)} received − {formatMoney(local.spent, local.currency)} spent
          {local.usesMarket && market.rate && <> · other amounts at 1 {currency} = {formatRate(market.rate)} {local.currency}</>}
        </p>
      ) : (
        <MarketEquivalent amount={totals.remaining} from={currency} to={localCurrency} className="mt-2" />
      )}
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
        {local ? (
          <p className="num mt-2 text-right text-sm text-muted">
            Total grant {local.totalEstimated ? '≈ ' : ''}{formatMoney(local.total, local.currency)}
          </p>
        ) : market.rate && localCurrency && (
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

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The balance in the spending currency: money actually received and spent in it at face value, plus anything
 * recorded in the reporting currency at the latest market rate. Null when no funds arrived in the spending currency.
 */
function localFigures(totals: Totals, localCurrency: string | null | undefined, rate: number | null) {
  const l: LocalTotals | null | undefined = totals.local;
  if (!l || (localCurrency && l.currency !== localCurrency)) return null;
  const otherNet = Number(l.receivedOther) - Number(l.spentOther);
  const notYetReceived = Math.max(0, Number(totals.approved) - Number(l.receivedReporting) - Number(l.receivedOther));
  const needsMarket = otherNet !== 0 || Number(l.receivedOther) !== 0 || notYetReceived > 0;
  if (needsMarket && !rate) return null;
  const r = rate ?? 0;
  const received = Number(l.received) + Number(l.receivedOther) * r;
  const spent = Number(l.spent) + Number(l.spentOther) * r;
  return {
    currency: l.currency,
    received: round2(received),
    spent: round2(spent),
    remaining: round2(received - spent),
    total: round2(received + notYetReceived * r),
    totalEstimated: notYetReceived > 0,
    usesMarket: needsMarket,
  };
}
