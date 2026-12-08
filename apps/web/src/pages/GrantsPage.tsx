import { Plus, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { GRANT_STATUS_LABELS, type GrantListItem } from '@grantly/shared';
import { Badge, ButtonLink, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, ProgressBar } from '@/components/ui';
import { useGrants } from '@/hooks/queries';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney } from '@/lib/format';

export function statusTone(status: string) {
  return status === 'active' ? 'success' : status === 'upcoming' ? 'accent' : 'neutral';
}

function GrantCard({ g }: { g: GrantListItem }) {
  return (
    <Link to={`/grants/${g.id}`} className="block rounded-card border border-line bg-card p-5 transition-colors hover:border-accent/40">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-ink">{g.name}</h2>
          <p className="truncate text-sm text-muted">{g.provider}</p>
        </div>
        <Badge tone={statusTone(g.status) as 'success'}>{GRANT_STATUS_LABELS[g.status]}</Badge>
      </div>
      <p className="mt-4 text-xs font-medium tracking-wide text-muted uppercase">Remaining</p>
      <p className={`num text-2xl font-semibold tracking-tight ${Number(g.totals.remaining) < 0 ? 'text-danger' : ''}`}>{formatMoney(g.totals.remaining, g.currency)}</p>
      <div className="mt-4">
        <ProgressBar value={g.totals.utilization} />
        <div className="num mt-2 flex justify-between gap-2 text-xs text-muted">
          <span className="truncate">Spent {formatMoney(g.totals.spent, g.currency)}</span>
          <span className="truncate">of {formatMoney(g.totals.approved, g.currency)}</span>
        </div>
      </div>
      <p className="mt-3 text-xs text-muted">
        {formatDate(g.startDate)} to {formatDate(g.endDate)} · received {formatMoney(g.totals.received, g.currency)}
      </p>
    </Link>
  );
}

export function GrantsPage() {
  const { can } = useAuth();
  const grants = useGrants();
  return (
    <>
      <PageHeader
        title="Grants"
        subtitle="Each grant keeps its own funding, expenses and receipts."
        actions={can('grant.create') && <ButtonLink to="/grants/new" icon={<Plus className="h-5 w-5" aria-hidden />}>New grant</ButtonLink>}
      />
      {grants.isLoading ? (
        <Card><LoadingBlock rows={4} /></Card>
      ) : grants.isError ? (
        <Card><ErrorState error={grants.error} onRetry={() => grants.refetch()} /></Card>
      ) : !grants.data?.length ? (
        <Card>
          <EmptyState
            icon={<Wallet className="h-5 w-5" aria-hidden />}
            title="No grants yet"
            body={can('grant.create') ? 'Create a grant when funding is confirmed.' : 'No grants have been shared with you yet.'}
            action={can('grant.create') && <ButtonLink to="/grants/new">Create a grant</ButtonLink>}
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {grants.data.map((g) => (
            <GrantCard key={g.id} g={g} />
          ))}
        </div>
      )}
    </>
  );
}
