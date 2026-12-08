import { PieChart } from 'lucide-react';
import type { CategoryTotal } from '@grantly/shared';
import { formatMoney } from '@/lib/format';
import { Card, CardHeader, EmptyState } from '@/components/ui';

export function CategoryBreakdown({ items, currency }: { items: CategoryTotal[]; currency: string | null }) {
  const max = Math.max(...items.map((i) => Number(i.amount)), 0);
  const total = items.reduce((n, i) => n + Number(i.amount), 0);
  return (
    <Card>
      <CardHeader title="Spending by category" subtitle={currency ? `In ${currency}` : undefined} />
      {items.length === 0 || !currency ? (
        <EmptyState icon={<PieChart className="h-5 w-5" aria-hidden />} title="No spending yet" body="Category totals appear after the first expense." />
      ) : (
        <ul className="flex flex-col gap-3.5 p-4 sm:p-5">
          {items.slice(0, 8).map((c) => {
            const pct = total ? Math.round((Number(c.amount) / total) * 100) : 0;
            return (
              <li key={c.categoryId} title={`${c.name}: ${formatMoney(c.amount, currency)} across ${c.count} expense${c.count === 1 ? '' : 's'} (${pct}%)`}>
                <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-medium text-ink">{c.name}</span>
                  <span className="num shrink-0 text-ink">
                    {formatMoney(c.amount, currency)} <span className="text-muted">· {pct}%</span>
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-page">
                  <div className="h-2 rounded-full bg-accent" style={{ width: `${max ? Math.max(2, (Number(c.amount) / max) * 100) : 0}%` }} />
                </div>
              </li>
            );
          })}
          {items.length > 8 && <li className="text-sm text-muted">and {items.length - 8} more categories</li>}
        </ul>
      )}
    </Card>
  );
}
