import { PendingUploads } from '@/features/PendingUploads';
import { Filter, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { TransactionList } from '@/features/TransactionList';
import { Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, PageHeader, Select, cn } from '@/components/ui';
import { useCategories, useGrants, useTeam, useTransactions } from '@/hooks/queries';
import { useAuth } from '@/lib/auth';

const FILTER_KEYS = ['grantId', 'type', 'categoryId', 'memberId', 'receipt', 'from', 'to', 'minAmount', 'maxAmount', 'deleted'] as const;

export function TransactionsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [open, setOpen] = useState(false);
  const grants = useGrants();
  const categories = useCategories();
  const team = useTeam();
  const page = Number(params.get('page') ?? 1);

  useEffect(() => {
    const t = setTimeout(() => {
      const next = new URLSearchParams(params);
      if (q.trim()) next.set('q', q.trim());
      else next.delete('q');
      if ((params.get('q') ?? '') !== q.trim()) {
        next.delete('page');
        setParams(next, { replace: true });
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const query: Record<string, string | number | undefined> = { pageSize: 25, page };
  for (const k of [...FILTER_KEYS, 'q']) {
    const v = params.get(k);
    if (v) query[k] = v;
  }
  const tx = useTransactions(query);
  const active = FILTER_KEYS.filter((k) => params.get(k)).length;

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next, { replace: key !== 'page' });
  };
  const clear = () => {
    setQ('');
    setParams(new URLSearchParams(), { replace: true });
  };
  const totalPages = tx.data ? Math.max(1, Math.ceil(tx.data.total / tx.data.pageSize)) : 1;

  return (
    <>
      <PageHeader title="Transactions" subtitle="Expenses, funds received and transfers across your grants." />
      <div className="mb-4 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" aria-label="Search transactions" placeholder="Search title, amount, member or notes" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
        </div>
        <Button variant={open || active ? 'secondary' : 'outline'} onClick={() => setOpen((o) => !o)} icon={<Filter className="h-4 w-4" aria-hidden />} aria-expanded={open}>
          <span className="hidden sm:inline">Filters</span>
          {active > 0 && <span className="num rounded-full bg-accent px-1.5 text-xs text-white">{active}</span>}
        </Button>
      </div>
      {open && (
        <Card className="mb-4 p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Grant">
              {(id) => (
                <Select id={id} value={params.get('grantId') ?? ''} onChange={(e) => setFilter('grantId', e.target.value)}>
                  <option value="">All grants</option>
                  {(grants.data ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Type">
              {(id) => (
                <Select id={id} value={params.get('type') ?? ''} onChange={(e) => setFilter('type', e.target.value)}>
                  <option value="">All types</option>
                  <option value="expense">Expenses</option>
                  <option value="funding">Funds received</option>
                  <option value="transfer">Transfers</option>
                </Select>
              )}
            </Field>
            <Field label="Category">
              {(id) => (
                <Select id={id} value={params.get('categoryId') ?? ''} onChange={(e) => setFilter('categoryId', e.target.value)}>
                  <option value="">All categories</option>
                  {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Team member">
              {(id) => (
                <Select id={id} value={params.get('memberId') ?? ''} onChange={(e) => setFilter('memberId', e.target.value)}>
                  <option value="">Everyone</option>
                  {(team.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Receipt">
              {(id) => (
                <Select id={id} value={params.get('receipt') ?? ''} onChange={(e) => setFilter('receipt', e.target.value)}>
                  <option value="">Any</option>
                  <option value="attached">Receipt attached</option>
                  <option value="missing">Receipt missing</option>
                </Select>
              )}
            </Field>
            <Field label="From">{(id) => <Input id={id} type="date" value={params.get('from') ?? ''} onChange={(e) => setFilter('from', e.target.value)} />}</Field>
            <Field label="To">{(id) => <Input id={id} type="date" value={params.get('to') ?? ''} onChange={(e) => setFilter('to', e.target.value)} />}</Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Min amount">{(id) => <Input id={id} inputMode="decimal" className="num" value={params.get('minAmount') ?? ''} onChange={(e) => setFilter('minAmount', e.target.value.replace(/[^\d.]/g, ''))} />}</Field>
              <Field label="Max amount">{(id) => <Input id={id} inputMode="decimal" className="num" value={params.get('maxAmount') ?? ''} onChange={(e) => setFilter('maxAmount', e.target.value.replace(/[^\d.]/g, ''))} />}</Field>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            {can('expense.restore') ? (
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-accent" checked={params.get('deleted') === 'true'} onChange={(e) => setFilter('deleted', e.target.checked ? 'true' : '')} />
                Show deleted records only
              </label>
            ) : <span />}
            {active > 0 && <Button variant="ghost" onClick={clear} icon={<X className="h-4 w-4" aria-hidden />}>Clear filters</Button>}
          </div>
        </Card>
      )}
      <div className="mb-4 empty:hidden">
        <PendingUploads />
      </div>
      <Card>
        {tx.isLoading ? (
          <LoadingBlock rows={6} />
        ) : tx.isError ? (
          <ErrorState error={tx.error} onRetry={() => tx.refetch()} />
        ) : !tx.data?.items.length ? (
          <EmptyState title={active || q ? 'No matching transactions' : 'No transactions yet'} body={active || q ? 'Try a different search or clear the filters.' : 'Recorded funding, expenses and transfers will appear here.'} action={(active > 0 || q) && <Button variant="outline" onClick={clear}>Clear search and filters</Button>} />
        ) : (
          <>
            <div className={cn('flex items-center justify-between px-4 pt-4 text-sm text-muted sm:px-5', tx.isFetching && 'opacity-60')}>
              <span className="num">{tx.data.total} result{tx.data.total === 1 ? '' : 's'}</span>
            </div>
            <div className={cn('mt-2 pb-2', tx.isFetching && 'opacity-60')}>
              <TransactionList items={tx.data.items} showGrant={!params.get('grantId')} />
            </div>
            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-line px-4 py-3 sm:px-5">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setFilter('page', String(page - 1))}>Previous</Button>
                <span className="num text-sm text-muted">Page {page} of {totalPages}</span>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setFilter('page', String(page + 1))}>Next</Button>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}
