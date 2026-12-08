import type { ActivityEntry } from '@grantly/shared';
import { formatDateTime } from '@/lib/format';

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'none';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const LABELS: Record<string, string> = {
  amount: 'Amount',
  amountReporting: 'Reporting amount',
  exchangeRate: 'Exchange rate',
  currency: 'Currency',
  title: 'Title',
  categoryId: 'Category',
  spentOn: 'Date',
  paidBy: 'Paid by',
  description: 'Notes',
  paymentMethodId: 'Payment method',
  overrideReason: 'Override reason',
};

export function ActivityTimeline({ items, showChanges = true }: { items: ActivityEntry[]; showChanges?: boolean }) {
  return (
    <ol className="relative ml-2 border-l border-line">
      {items.map((a) => (
        <li key={a.id} className="mb-5 ml-5 last:mb-0">
          <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-accent ring-4 ring-card" aria-hidden />
          <p className="text-[15px] text-ink">{a.summary}</p>
          <p className="text-xs text-muted">
            {formatDateTime(a.createdAt)}
            {a.grantName ? ` · ${a.grantName}` : ''}
          </p>
          {showChanges && a.action.endsWith('.updated') && a.changes.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1 rounded-xl bg-page p-3 text-sm">
              {a.changes.map((c) => (
                <li key={c.field} className="break-words">
                  <span className="text-muted">{LABELS[c.field] ?? c.field}: </span>
                  <span className="text-muted line-through">{show(c.before)}</span> <span aria-hidden>→</span>{' '}
                  <span className="font-medium text-ink">{show(c.after)}</span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}
