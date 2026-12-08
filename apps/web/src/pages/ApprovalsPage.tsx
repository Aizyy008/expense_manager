import { useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardCheck, Paperclip, Receipt, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { PendingApproval } from '@grantly/shared';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/ui';
import { ExpenseDecisionModal } from '@/features/ExpenseStatus';
import { useApprovals } from '@/hooks/queries';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney, relativeTime } from '@/lib/format';
import { useGrantScope } from '@/lib/grant-scope';
import { invalidateFinancial } from '@/lib/invalidate';

export function ApprovalsPage() {
  const { can } = useAuth();
  const scope = useGrantScope();
  const qc = useQueryClient();
  const allowed = can('expense.approve');
  const list = useApprovals(scope.grantId, allowed);
  const [action, setAction] = useState<{ item: PendingApproval; kind: 'approve' | 'reject' } | null>(null);

  if (!allowed) return <Card><EmptyState title="You cannot approve expenses" body="Ask the owner to give your role approval permission." /></Card>;

  return (
    <div className="w-full">
      <PageHeader title="Approvals" subtitle="Expenses waiting for a decision. They do not count against a balance until approved." />
      <Card>
        {list.isLoading ? (
          <LoadingBlock rows={4} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.length ? (
          <EmptyState icon={<ClipboardCheck className="h-5 w-5" aria-hidden />} title="Nothing waiting" body="Submitted expenses on grants that need approval appear here." />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((p) => (
              <li key={p.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:px-5">
                <Link to={`/expenses/${p.id}`} className="min-w-0 flex-1 rounded-control hover:opacity-80">
                  <p className="flex min-w-0 items-center gap-2">
                    <span className="line-clamp-2 font-medium break-words sm:line-clamp-1">{p.title}</span>
                    {p.receiptCount === 0 ? (
                      <Badge tone="warn"><Receipt className="h-3 w-3" aria-hidden /> No receipt</Badge>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted"><Paperclip className="h-3 w-3" aria-hidden />{p.receiptCount}</span>
                    )}
                  </p>
                  <p className="truncate text-sm text-muted">
                    {p.grantName} · {p.categoryName} · {formatDate(p.spentOn)}
                  </p>
                  <p className="truncate text-sm text-muted">
                    Paid by {p.paidByName}
                    {p.createdByName !== p.paidByName ? `, recorded by ${p.createdByName}` : ''} · {relativeTime(p.submittedAt)}
                  </p>
                </Link>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <span className="text-right">
                    <span className="num block font-semibold">{formatMoney(p.amount, p.currency)}</span>
                    {p.currency !== p.reportingCurrency && <span className="num block text-xs text-muted">{formatMoney(p.amountReporting, p.reportingCurrency)}</span>}
                  </span>
                  <span className="flex gap-2">
                    <Button size="icon" variant="outline" className="text-danger" aria-label={`Reject ${p.title}`} onClick={() => setAction({ item: p, kind: 'reject' })}>
                      <X className="h-5 w-5" aria-hidden />
                    </Button>
                    <Button size="icon" aria-label={`Approve ${p.title}`} onClick={() => setAction({ item: p, kind: 'approve' })}>
                      <Check className="h-5 w-5" aria-hidden />
                    </Button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {action && (
        <ExpenseDecisionModal
          expense={action.item}
          action={{ kind: action.kind }}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            invalidateFinancial(qc);
          }}
        />
      )}
    </div>
  );
}
