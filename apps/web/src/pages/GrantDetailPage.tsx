import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowLeft, FileBarChart, Paperclip, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { GRANT_STATUS_LABELS, type FundingRow } from '@grantly/shared';
import { BalanceCard } from '@/features/BalanceCard';
import { BudgetPanel } from '@/features/BudgetPanel';
import { RecurringPanel } from '@/features/RecurringPanel';
import { CategoryBreakdown } from '@/features/CategoryBreakdown';
import { ReceiptViewer } from '@/features/ReceiptViewer';
import { TransactionList } from '@/features/TransactionList';
import { Alert, Badge, Button, ButtonLink, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, LoadingBlock, Money, PageHeader, Segmented } from '@/components/ui';
import { useFunding, useGrant, useSummary, useTeam, useTransactions } from '@/hooks/queries';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney } from '@/lib/format';
import { useGrantScope } from '@/lib/grant-scope';
import { invalidateFinancial } from '@/lib/invalidate';
import { statusTone } from './GrantsPage';

type Tab = 'overview' | 'funding' | 'transactions' | 'budget' | 'recurring' | 'access';

function FundingList({ grantId, currency }: { grantId: string; currency: string }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const funding = useFunding(grantId);
  const [proof, setProof] = useState<FundingRow | null>(null);
  const [remove, setRemove] = useState<FundingRow | null>(null);
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/funding/${id}`),
    onSuccess: () => {
      toast.success('Funding entry deleted');
      invalidateFinancial(qc);
      setRemove(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (funding.isLoading) return <LoadingBlock rows={3} />;
  if (funding.isError) return <ErrorState error={funding.error} onRetry={() => funding.refetch()} />;
  if (!funding.data?.length) {
    return (
      <EmptyState
        icon={<ArrowDownLeft className="h-5 w-5" aria-hidden />}
        title="No funds received yet"
        body="Record each installment as it arrives. The total received updates automatically."
        action={can('funding.create') && <ButtonLink to={`/funding/new?grantId=${grantId}`}>Add received funds</ButtonLink>}
      />
    );
  }
  return (
    <>
      <ul className="divide-y divide-line">
        {funding.data.map((f, i) => (
          <li key={f.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-success-soft text-sm font-semibold text-success">{funding.data.length - i}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{f.reference ?? `Installment ${funding.data.length - i}`}</span>
              <span className="block truncate text-sm text-muted">
                {formatDate(f.receivedOn)}
                {f.receivingAccount ? ` · ${f.receivingAccount}` : ''} · by {f.createdByName}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="num block font-semibold text-success">+{formatMoney(f.amount, f.currency)}</span>
              {f.currency !== currency && <span className="num block text-xs text-muted">{formatMoney(f.amountReporting, currency)}</span>}
            </span>
            {f.proofFileId && (
              <Button variant="ghost" size="icon" onClick={() => setProof(f)} aria-label="View proof of payment">
                <Paperclip className="h-4 w-4" aria-hidden />
              </Button>
            )}
            {can('funding.delete') && (
              <Button variant="ghost" size="icon" onClick={() => setRemove(f)} aria-label="Delete funding entry" className="text-muted hover:text-danger">
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {proof?.proofFileId && (
        <ReceiptViewer kind="files" items={[{ id: proof.proofFileId, fileName: 'Proof of payment', mimeType: 'image/jpeg' }]} index={0} onIndex={() => undefined} onClose={() => setProof(null)} />
      )}
      <ConfirmDialog
        open={remove !== null}
        onClose={() => setRemove(null)}
        onConfirm={() => remove && del.mutate(remove.id)}
        loading={del.isPending}
        title="Delete this funding entry?"
        body="Total received will go down. The entry stays in the audit history and can be restored."
        confirmLabel="Delete entry"
      />
    </>
  );
}

function AccessPanel({ grantId, memberIds, visibility }: { grantId: string; memberIds: string[]; visibility: string }) {
  const qc = useQueryClient();
  const team = useTeam();
  const [selected, setSelected] = useState<string[]>(memberIds);
  useEffect(() => setSelected(memberIds), [memberIds]);
  const save = useMutation({
    mutationFn: () => api.put(`/grants/${grantId}/members`, { userIds: selected }),
    onSuccess: () => {
      toast.success('Access updated');
      void qc.invalidateQueries({ queryKey: ['grants'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const setVisibility = useMutation({
    mutationFn: (v: string) => api.patch(`/grants/${grantId}`, { visibility: v }),
    onSuccess: () => {
      toast.success('Visibility updated');
      void qc.invalidateQueries({ queryKey: ['grants'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const restricted = (team.data ?? []).filter((m) => !m.role.isSystem);
  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5">
      <Segmented
        label="Who can see this grant"
        value={visibility}
        onChange={(v) => setVisibility.mutate(v)}
        options={[
          { value: 'all', label: 'All members' },
          { value: 'assigned', label: 'Assigned only' },
        ]}
      />
      {visibility === 'all' ? (
        <p className="text-sm text-muted">Every active member can see this grant. Choose Assigned only to limit it.</p>
      ) : team.isLoading ? (
        <LoadingBlock rows={3} />
      ) : (
        <>
          <p className="text-sm text-muted">The owner and roles allowed to see every grant always have access. Choose the other members who can see this grant.</p>
          <ul className="divide-y divide-line rounded-card border border-line">
            {restricted.map((m) => (
              <li key={m.id}>
                <label className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-accent"
                    checked={selected.includes(m.id)}
                    onChange={(e) => setSelected((s) => (e.target.checked ? [...s, m.id] : s.filter((x) => x !== m.id)))}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{m.name}</span>
                    <span className="block truncate text-sm text-muted">{m.role.name}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex justify-end">
            <Button onClick={() => save.mutate()} loading={save.isPending}>
              Save access
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export function GrantDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'overview';
  const { can } = useAuth();
  const scope = useGrantScope();
  const grant = useGrant(id);
  const summary = useSummary(id ?? null);
  const tx = useTransactions({ grantId: id, pageSize: 20 });

  if (grant.isLoading) return <Card><LoadingBlock rows={6} /></Card>;
  if (grant.isError || !grant.data) return <Card><ErrorState error={grant.error} onRetry={() => grant.refetch()} /></Card>;
  const g = grant.data;
  const s = summary.data;
  const q = `?grantId=${g.id}`;
  const tabs = [
    { value: 'overview', label: 'Overview' },
    { value: 'funding', label: 'Funding' },
    { value: 'transactions', label: 'Transactions' },
    { value: 'budget', label: 'Budget' },
    { value: 'recurring', label: 'Reminders' },
    ...(can('grant.update') ? [{ value: 'access', label: 'Access' }] : []),
  ] as { value: Tab; label: string }[];

  return (
    <>
      <PageHeader
        back={
          <button type="button" onClick={() => navigate('/grants')} className="mb-2 inline-flex h-9 items-center gap-1 text-sm font-medium text-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Grants
          </button>
        }
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:flex-nowrap">
            <span className="min-w-0 break-words sm:truncate">{g.name}</span>
            <Badge tone={statusTone(g.status) as 'success'}>{GRANT_STATUS_LABELS[g.status]}</Badge>
          </span>
        }
        subtitle={`${g.provider}${g.reference ? ` · ${g.reference}` : ''} · ${formatDate(g.startDate)} to ${formatDate(g.endDate)} · reports in ${g.currency}`}
        actions={
          <>
            {scope.grantId !== g.id && (
              <Button variant="ghost" size="sm" onClick={() => scope.setGrantId(g.id)}>
                Focus on this grant
              </Button>
            )}
            {can('grant.update') && (
              <ButtonLink to={`/grants/${g.id}/edit`} variant="outline" size="sm" icon={<Pencil className="h-4 w-4" aria-hidden />}>
                Edit
              </ButtonLink>
            )}
          </>
        }
      />
      {g.status === 'archived' && (
        <div className="mb-4">
          <Alert tone="accent" title="This grant is archived">Records stay readable. Change the status to add new records.</Alert>
        </div>
      )}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {can('expense.create') && g.status !== 'archived' && <ButtonLink to={`/expenses/new${q}`} icon={<Plus className="h-4 w-4" aria-hidden />}>Add expense</ButtonLink>}
        {can('funding.create') && g.status !== 'archived' && (
          <ButtonLink to={`/funding/new${q}`} variant="outline" icon={<ArrowDownLeft className="h-4 w-4" aria-hidden />}>
            Add funds
          </ButtonLink>
        )}
        {can('transfer.create') && g.status !== 'archived' && (
          <ButtonLink to={`/transfers/new${q}`} variant="outline" icon={<Send className="h-4 w-4" aria-hidden />}>
            Transfer
          </ButtonLink>
        )}
        {can('report.export') && (
          <ButtonLink to={`/reports${q}`} variant="outline" icon={<FileBarChart className="h-4 w-4" aria-hidden />}>
            Report
          </ButtonLink>
        )}
      </div>
      <div className="mb-4 overflow-x-auto scrollbar-none">
        <Segmented label="Grant sections" value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} options={tabs} />
      </div>

      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-3 lg:gap-6 [&>*]:min-w-0">
          <div className="flex min-w-0 flex-col gap-4 lg:col-span-2 lg:gap-6">
            <BalanceCard totals={s?.totals ?? g.totals} currency={g.currency} localCurrency={g.spendingCurrency} loading={summary.isLoading} />
            {s && s.pendingApprovals > 0 && (
              <Alert tone="accent" title={`${s.pendingApprovals} expense${s.pendingApprovals === 1 ? '' : 's'} waiting for your approval`} action={<ButtonLink to={`/approvals?grantId=${g.id}`} variant="outline" size="sm">Review</ButtonLink>} />
            )}
            {s && s.dueReminders > 0 && (
              <Alert tone="warn" title={`${s.dueReminders} recurring payment${s.dueReminders === 1 ? ' is' : 's are'} due`} action={<Link to="?tab=recurring" className="text-sm font-medium text-accent hover:underline">Open</Link>} />
            )}
            {s && s.missingReceipts > 0 && (
              <Alert tone="warn" title={`${s.missingReceipts} expense${s.missingReceipts === 1 ? '' : 's'} missing a receipt`} action={<ButtonLink to={`/transactions?receipt=missing&grantId=${g.id}`} variant="outline" size="sm">Review</ButtonLink>} />
            )}
            <Card>
              <CardHeader title="Recent activity" action={<Link to={`?tab=transactions`} className="text-sm font-medium text-accent hover:underline">See all</Link>} />
              {s?.recent.length ? (
                <div className="mt-2 pb-2">
                  <TransactionList items={s.recent} showGrant={false} />
                </div>
              ) : (
                <EmptyState title="Nothing recorded yet" body="Record funding first, then expenses as they happen." />
              )}
            </Card>
          </div>
          <div className="flex min-w-0 flex-col gap-4 lg:gap-6">
            <CategoryBreakdown items={s?.byCategory ?? []} currency={g.currency} />
            <Card>
              <CardHeader title="Funds held by team members" subtitle="Transfers received minus expenses paid" />
              {s?.holdings.length ? (
                <ul className="divide-y divide-line pb-2">
                  {s.holdings.map((h) => (
                    <li key={h.userId ?? h.name} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                      <span className="min-w-0 truncate text-sm font-medium">{h.name}</span>
                      <Money value={h.held} currency={g.currency} className="text-sm font-semibold" />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 pt-2 pb-5 text-sm text-muted">No transfers to team members yet.</p>
              )}
            </Card>
          </div>
        </div>
      )}

      {tab === 'funding' && (
        <Card>
          <CardHeader
            title="Funding installments"
            subtitle={`Total received ${formatMoney(g.totals.received, g.currency)} of ${formatMoney(g.totals.approved, g.currency)}`}
            action={can('funding.create') && g.status !== 'archived' && <ButtonLink to={`/funding/new${q}`} size="sm" variant="secondary">Add</ButtonLink>}
          />
          <div className="mt-2">
            <FundingList grantId={g.id} currency={g.currency} />
          </div>
        </Card>
      )}

      {tab === 'transactions' && (
        <Card>
          <CardHeader title="Transactions" action={<Link to={`/transactions${q}`} className="text-sm font-medium text-accent hover:underline">Search and filter</Link>} />
          {tx.isLoading ? (
            <LoadingBlock rows={5} />
          ) : tx.data?.items.length ? (
            <div className="mt-2 pb-2">
              <TransactionList items={tx.data.items} showGrant={false} />
            </div>
          ) : (
            <EmptyState title="No transactions yet" />
          )}
        </Card>
      )}

      {tab === 'budget' && <BudgetPanel grantId={g.id} archived={g.status === 'archived'} />}

      {tab === 'recurring' && <RecurringPanel grantId={g.id} currency={g.spendingCurrency} archived={g.status === 'archived'} />}

      {tab === 'access' && can('grant.update') && (
        <Card>
          <CardHeader title="Access" subtitle="Control which team members can see this grant." />
          <AccessPanel grantId={g.id} memberIds={g.memberIds} visibility={g.visibility} />
        </Card>
      )}
    </>
  );
}
