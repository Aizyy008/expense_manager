import { TrendingUp } from 'lucide-react';
import { useLiveRates } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/components/ui';

export function formatRate(rate: number): string {
  return rate.toLocaleString(undefined, { maximumFractionDigits: rate >= 100 ? 2 : 4 });
}

export function formatApprox(value: number, currency: string): string {
  return `${currency} ${Math.round(value).toLocaleString('en-US')}`;
}

export function useMarketRate(from: string | null | undefined, to: string | null | undefined) {
  const enabled = Boolean(from && to && from !== to);
  const query = useLiveRates(enabled ? from : null);
  const raw = enabled && to ? query.data?.rates[to] : undefined;
  return {
    rate: raw ? Number(raw) : null,
    updatedAt: query.data?.updatedAt ?? null,
    source: query.data?.source ?? null,
    loading: enabled && query.isLoading,
    failed: enabled && query.isError,
  };
}

export function MarketEquivalent({
  amount,
  from,
  to,
  className,
  compact,
}: {
  amount: string | number | null | undefined;
  from: string | null | undefined;
  to: string | null | undefined;
  className?: string;
  compact?: boolean;
}) {
  const { rate, updatedAt, loading, failed } = useMarketRate(from, to);
  const value = Number(String(amount ?? '').replace(/,/g, ''));
  if (!from || !to || from === to) return null;
  if (loading) return <p className={cn('text-sm text-muted', className)}>Loading today's {from} to {to} rate…</p>;
  if (failed || !rate) return compact ? null : <p className={cn('text-sm text-muted', className)}>Today's {from} to {to} market rate is not available right now.</p>;
  const converted = Number.isFinite(value) ? value * rate : null;
  return (
    <div className={cn('flex items-start gap-2 text-sm', className)}>
      <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
      <p className="min-w-0 text-muted" title={updatedAt ? `Market rate, updated ${formatDateTime(updatedAt)}` : undefined}>
        {converted !== null && value !== 0 && (
          <>
            <span className="num font-semibold text-ink">≈ {formatApprox(converted, to)}</span>
            <span aria-hidden> · </span>
          </>
        )}
        <span className="num">
          1 {from} = {formatRate(rate)} {to}
        </span>
        {!compact && updatedAt && <span className="hidden sm:inline"> · market rate, updated {formatDateTime(updatedAt)}</span>}
      </p>
    </div>
  );
}
