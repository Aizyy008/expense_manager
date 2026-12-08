import { ArrowDownLeft, FileBarChart, Plus, Receipt, Send, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { BalanceCard } from '@/features/BalanceCard';
import { CategoryBreakdown } from '@/features/CategoryBreakdown';
import { DueReminders } from '@/features/DueReminders';
import { PendingUploads } from '@/features/PendingUploads';
import { TransactionList } from '@/features/TransactionList';
import { Alert, ButtonLink, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, Money, PageHeader, cn } from '@/components/ui';
import { useGrants, useSummary } from '@/hooks/queries';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney } from '@/lib/format';
import { useGrantScope } from '@/lib/grant-scope';

interface Action {
  to: string;
  icon: ReactNode;
  label: string;
  short: string;
  mobile: boolean;
}

function QuickAction({ to, icon, label, short, mobile }: Action) {
  return (
    <Link
      to={to}
      className={cn(
        'items-center gap-3 rounded-card border border-line bg-card px-4 py-3 text-sm font-medium text-ink transition-colors hover:border-accent/40 hover:bg-accent-soft/40 sm:min-h-[88px] sm:flex-col sm:justify-center sm:gap-2 sm:p-3 sm:text-center',
        mobile ? 'flex' : 'hidden sm:flex',
      )}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent sm:h-10 sm:w-10">{icon}</span>
      <span className="min-w-0 truncate leading-tight sm:hidden">{short}</span>
      <span className="hidden leading-tight sm:inline">{label}</span>
    </Link>
  );
}

function commonSpendingCurrency(grants: { currency: string; spendingCurrency: string; status: string }[], reporting: string | null): string | null {
  const counts = new Map<string, number>();
  for (const g of grants) {
    if (g.status === 'archived' || g.currency !== reporting || g.spendingCurrency === reporting) continue;
    counts.set(g.spendingCurrency, (counts.get(g.spendingCurrency) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export function DashboardPage() {
  const { me, can } = useAuth();
  const { grantId } = useGrantScope();
  const grants = useGrants();
  const summary = useSummary(grantId);
  const s = summary.data;
  const selected = grants.data?.find((g) => g.id === grantId);
  const q = grantId ? `?grantId=${grantId}` : '';
  const localCurrency = selected?.spendingCurrency ?? commonSpendingCurrency(grants.data ?? [], s?.scope.currency ?? null);
  const actions = [
    can('expense.create') && { to: `/expenses/new${q}`, icon: <Plus className="h-5 w-5" aria-hidden />, label: 'Add expense', short: 'Expense', mobile: false },
    can('funding.create') && { to: `/funding/new${q}`, icon: <ArrowDownLeft className="h-5 w-5" aria-hidden />, label: 'Add received funds', short: 'Add funds', mobile: true },
    can('transfer.create') && { to: `/transfers/new${q}`, icon: <Send className="h-5 w-5" aria-hidden />, label: 'Record transfer', short: 'Transfer', mobile: true },
    { to: '/grants', icon: <Wallet className="h-5 w-5" aria-hidden />, label: 'View grants', short: 'Grants', mobile: false },
    can('report.export') && { to: `/reports${q}`, icon: <FileBarChart className="h-5 w-5" aria-hidden />, label: 'Export report', short: 'Reports', mobile: false },
  ].filter(Boolean) as Action[];
  const mobileActions = actions.filter((a) => a.mobile).length;

  if (grants.data && grants.data.length === 0) {
    return (
      <>
        <PageHeader title={`Hello, ${me?.name.split(' ')[0] ?? ''}`} subtitle={me?.organization.name} />
        <Card>
          <EmptyState
            icon={<Wallet className="h-5 w-5" aria-hidden />}
            title="No grants yet"
            body={can('grant.create') ? 'Create your first grant to start recording funding, expenses and receipts.' : 'An admin has not shared any grants with you yet.'}
            action={can('grant.create') && <ButtonLink to="/grants/new" icon={<Plus className="h-5 w-5" aria-hidden />}>Create a grant</ButtonLink>}
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={selected ? selected.name : `Hello, ${me?.name.split(' ')[0] ?? ''}`}
        subtitle={selected ? `${selected.provider} · ${formatDate(selected.startDate)} to ${formatDate(selected.endDate)}` : `All grants combined · ${me?.organization.name ?? ''}`}
      />
      {summary.isError ? (
        <Card>
          <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3 lg:gap-6 [&>*]:min-w-0">
          <div className="flex min-w-0 flex-col gap-4 lg:col-span-2 lg:gap-6">
            <BalanceCard totals={s?.totals} currency={s?.scope.currency} localCurrency={localCurrency} loading={summary.isLoading} />
            {s && s.otherCurrencies.length > 0 && (
              <Alert tone="accent" title="Some grants report in another currency">
                {s.otherCurrencies.map((o) => (
                  <span key={o.currency} className="mr-3 inline-block">
                    {o.currency}: remaining <Money value={o.totals.remaining} currency={o.currency} className="font-medium" />
                  </span>
                ))}
                Choose a single grant above to see its full breakdown.
              </Alert>
            )}
            <div className={cn('grid grid-cols-2 gap-3 sm:grid-cols-5', !mobileActions && 'hidden sm:grid')}>
              {actions.map((a) => (
                <QuickAction key={a.label} {...a} />
              ))}
            </div>
            <PendingUploads />
            {s && s.pendingApprovals > 0 && (
              <Alert
                tone="accent"
                title={`${s.pendingApprovals} expense${s.pendingApprovals === 1 ? ' is' : 's are'} waiting for your approval`}
                action={
                  <ButtonLink to="/approvals" variant="outline" size="sm">
                    Review
                  </ButtonLink>
                }
              />
            )}
            {s && <DueReminders grantId={grantId} count={s.dueReminders} />}
            {s && s.missingReceipts > 0 && (
              <Alert
                tone="warn"
                title={`${s.missingReceipts} expense${s.missingReceipts === 1 ? ' is' : 's are'} missing a receipt`}
                action={
                  <ButtonLink to={`/transactions?receipt=missing${grantId ? `&grantId=${grantId}` : ''}`} variant="outline" size="sm">
                    Review
                  </ButtonLink>
                }
              >
                Attach receipts so every expense is documented in the report.
              </Alert>
            )}
            <Card>
              <CardHeader
                title="Latest transactions"
                action={
                  <Link to={`/transactions${q}`} className="text-sm font-medium text-accent hover:underline">
                    See all
                  </Link>
                }
              />
              {summary.isLoading ? (
                <LoadingBlock rows={4} />
              ) : s && s.recent.length ? (
                <div className="mt-2 pb-2">
                  <TransactionList items={s.recent} showGrant={!grantId} />
                </div>
              ) : (
                <EmptyState icon={<Receipt className="h-5 w-5" aria-hidden />} title="No transactions yet" body="Funding, expenses and transfers will show up here." />
              )}
            </Card>
          </div>
          <div className="flex min-w-0 flex-col gap-4 lg:gap-6">
            <Card className="p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <p className="text-sm text-muted">Active grants</p>
                <p className="num text-2xl font-semibold">{s?.activeGrants ?? '–'}</p>
              </div>
            </Card>
            <CategoryBreakdown items={s?.byCategory ?? []} currency={s?.scope.currency ?? null} />
            <Card>
              <CardHeader title="Latest funds received" />
              {s && s.latestFunding.length ? (
                <ul className="divide-y divide-line pb-2">
                  {s.latestFunding.map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{f.reference ?? 'Funding installment'}</span>
                        <span className="block truncate text-xs text-muted">
                          {formatDate(f.receivedOn)} · {f.grantName}
                        </span>
                      </span>
                      <span className="num shrink-0 text-sm font-semibold text-success">+{formatMoney(f.amount, f.currency)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 pt-2 pb-5 text-sm text-muted">No funding recorded yet.</p>
              )}
            </Card>
            {s && s.holdings.length > 0 && (
              <Card>
                <CardHeader title="Funds held by team members" subtitle="Transfers received minus expenses paid" />
                <ul className="divide-y divide-line pb-2">
                  {s.holdings.map((h) => (
                    <li key={h.userId ?? h.name} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{h.name}</span>
                        <span className="num block truncate text-xs text-muted">
                          Got {formatMoney(h.transferred, s.scope.currency ?? 'USD')} · spent {formatMoney(h.spent, s.scope.currency ?? 'USD')}
                        </span>
                      </span>
                      <Money value={h.held} currency={s.scope.currency ?? 'USD'} className="shrink-0 text-sm font-semibold" />
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}
