import { ArrowDownLeft, ArrowUpRight, Paperclip, Receipt, Send } from 'lucide-react';
import { Link } from 'react-router';
import { EXPENSE_STATUS_LABELS, type TransactionRow } from '@grantly/shared';
import { formatDate, formatMoney } from '@/lib/format';
import { Badge, cn } from '@/components/ui';
import { ExpenseStatusBadge } from './ExpenseStatus';

function hrefFor(t: TransactionRow): string {
  if (t.type === 'expense') return `/expenses/${t.id}`;
  if (t.type === 'transfer') return `/transfers/${t.id}`;
  return `/grants/${t.grantId}?tab=funding`;
}

export function TransactionItem({ t, showGrant = true }: { t: TransactionRow; showGrant?: boolean }) {
  const isIn = t.type === 'funding';
  const icon =
    t.type === 'expense' ? <ArrowUpRight className="h-5 w-5" aria-hidden /> : t.type === 'funding' ? <ArrowDownLeft className="h-5 w-5" aria-hidden /> : <Send className="h-4.5 w-4.5" aria-hidden />;
  const missing = t.type === 'expense' && t.receiptCount === 0;
  const pendingStatus = t.type === 'expense' && t.status && t.status !== 'recorded' && t.status !== 'approved' ? t.status : null;
  const meta = [t.type === 'expense' ? t.categoryName : t.type === 'funding' ? 'Funds received' : 'Transfer', showGrant ? t.grantName : null, t.type === 'expense' ? t.personName : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <li>
      <Link to={hrefFor(t)} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-page sm:px-5">
        <span
          className={cn(
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-full',
            isIn ? 'bg-success-soft text-success' : t.type === 'transfer' ? 'bg-accent-soft text-accent' : 'bg-page text-ink',
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn('line-clamp-2 font-medium break-words text-ink sm:line-clamp-1', t.deletedAt && 'line-through')}>{t.title}</span>
            {missing && (
              <span className="hidden shrink-0 sm:inline-flex">
                <Badge tone="warn">
                  <Receipt className="h-3 w-3" aria-hidden /> No receipt
                </Badge>
              </span>
            )}
            {pendingStatus && !t.deletedAt && (
              <span className="hidden shrink-0 sm:inline-flex">
                <ExpenseStatusBadge status={pendingStatus} />
              </span>
            )}
            {t.deletedAt && (
              <span className="shrink-0">
                <Badge tone="danger">Deleted</Badge>
              </span>
            )}
          </span>
          <span className="flex min-w-0 items-center gap-1 text-sm text-muted">
            {missing && (
              <span className="inline-flex shrink-0 items-center text-warn sm:hidden" aria-label="No receipt">
                <Receipt className="h-3.5 w-3.5" aria-hidden />
              </span>
            )}
            <span className="truncate">
              {pendingStatus && !t.deletedAt && <span className="font-medium text-warn sm:hidden">{EXPENSE_STATUS_LABELS[pendingStatus]} · </span>}
              {formatDate(t.date)} · {meta}
            </span>
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className={cn('num block font-semibold', isIn ? 'text-success' : pendingStatus ? 'text-muted' : 'text-ink')}>
            {isIn ? '+' : t.type === 'expense' ? '−' : ''}
            {formatMoney(t.amount, t.currency)}
          </span>
          <span className="num flex items-center justify-end gap-1.5 text-xs text-muted">
            {t.currency !== t.reportingCurrency && <span>{formatMoney(t.amountReporting, t.reportingCurrency)}</span>}
            {t.receiptCount > 0 && (
              <span className="hidden items-center gap-0.5 sm:inline-flex" aria-label={`${t.receiptCount} file${t.receiptCount > 1 ? 's' : ''}`}>
                <Paperclip className="h-3 w-3" aria-hidden />
                {t.receiptCount}
              </span>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}

export function TransactionList({ items, showGrant = true }: { items: TransactionRow[]; showGrant?: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {items.map((t) => (
        <TransactionItem key={`${t.type}-${t.id}`} t={t} showGrant={showGrant} />
      ))}
    </ul>
  );
}
