import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PiggyBank } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { BudgetLine, GrantBudget } from '@grantly/shared';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, LoadingBlock, Money, ProgressBar } from '@/components/ui';
import { keys, useBudgets } from '@/hooks/queries';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatMoney } from '@/lib/format';

const LEVEL: Record<BudgetLine['level'], { label: string; tone: 'neutral' | 'success' | 'warn' | 'danger'; bar: 'accent' | 'warn' | 'danger' }> = {
  none: { label: 'No budget', tone: 'neutral', bar: 'accent' },
  ok: { label: 'On track', tone: 'success', bar: 'accent' },
  warning: { label: 'Watch', tone: 'warn', bar: 'warn' },
  critical: { label: 'Nearly used', tone: 'danger', bar: 'danger' },
  over: { label: 'Over budget', tone: 'danger', bar: 'danger' },
};

function BudgetEditor({ budget, onDone }: { budget: GrantBudget; onDone: () => void }) {
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(budget.lines.map((l) => [l.categoryId, l.planned ?? ''])),
  );
  const [error, setError] = useState<string | null>(null);
  const total = useMemo(
    () => Object.values(values).reduce((sum, v) => sum + (Number(v.replace(/,/g, '')) || 0), 0),
    [values],
  );
  const save = useMutation({
    mutationFn: () =>
      api.put<GrantBudget>(`/grants/${budget.grantId}/budgets`, {
        items: Object.entries(values)
          .filter(([, v]) => v.trim() !== '')
          .map(([categoryId, plannedAmount]) => ({ categoryId, plannedAmount: plannedAmount.trim() })),
      }),
    onSuccess: (data) => {
      qc.setQueryData(keys.budgets(budget.grantId), data);
      toast.success('Budget plan saved');
      onDone();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.fields) setError(Object.values(e.fields)[0] ?? e.message);
      else toast.error(errorMessage(e));
    },
  });
  const editable = budget.lines.filter((l) => l.isActive || l.planned !== null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        save.mutate();
      }}
    >
      <ul className="divide-y divide-line">
        {editable.map((l) => (
          <li key={l.categoryId} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
            <label htmlFor={`b-${l.categoryId}`} className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{l.categoryName}</span>
              <span className="num block text-xs text-muted">Spent {formatMoney(l.actual, budget.currency)}</span>
            </label>
            <Input
              id={`b-${l.categoryId}`}
              inputMode="decimal"
              placeholder="No budget"
              className="num w-36 text-right"
              value={values[l.categoryId] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [l.categoryId]: e.target.value.replace(/[^\d.,]/g, '') }))}
              aria-label={`Planned amount for ${l.categoryName} in ${budget.currency}`}
            />
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-3 border-t border-line px-4 py-4 sm:flex-row sm:items-center sm:px-5">
        <p className="num flex-1 text-sm text-muted">
          Planned total <span className="font-semibold text-ink">{formatMoney(total, budget.currency)}</span>
        </p>
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        <div className="flex gap-2">
          <Button variant="outline" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>Save plan</Button>
        </div>
      </div>
    </form>
  );
}

export function BudgetPanel({ grantId, archived }: { grantId: string; archived: boolean }) {
  const { can } = useAuth();
  const budget = useBudgets(grantId);
  const [editing, setEditing] = useState(false);
  if (budget.isLoading) return <Card><LoadingBlock rows={5} /></Card>;
  if (budget.isError || !budget.data) return <Card><ErrorState error={budget.error} onRetry={() => budget.refetch()} /></Card>;
  const b = budget.data;
  const planned = b.lines.filter((l) => l.planned !== null);
  const canEdit = can('budget.manage') && !archived;
  const utilization = Number(b.totalPlanned) > 0 ? (Number(b.totalActual) - Number(b.unbudgetedActual)) / Number(b.totalPlanned) * 100 : 0;

  if (editing) {
    return (
      <Card>
        <CardHeader title="Plan the budget" subtitle={`Amounts in ${b.currency}. Leave a category empty if it has no budget.`} />
        <BudgetEditor budget={b} onDone={() => setEditing(false)} />
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader
        title="Budget by category"
        subtitle={`Alerts at ${b.warnPercent}% and ${b.criticalPercent}% of each category's plan`}
        action={canEdit && <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>{planned.length ? 'Edit plan' : 'Plan budget'}</Button>}
      />
      {planned.length === 0 ? (
        <EmptyState
          icon={<PiggyBank className="h-5 w-5" aria-hidden />}
          title="No budget planned yet"
          body={canEdit ? 'Set a planned amount for each category to compare plan against actual spending.' : 'An admin can plan a budget for each category.'}
          action={canEdit && <Button onClick={() => setEditing(true)}>Plan budget</Button>}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 px-4 pt-3 sm:grid-cols-3 sm:px-5 [&>*]:min-w-0">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Planned</p>
              <Money value={b.totalPlanned} currency={b.currency} className="block truncate text-lg font-semibold" />
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Spent in plan</p>
              <Money value={(Number(b.totalActual) - Number(b.unbudgetedActual)).toFixed(2)} currency={b.currency} className="block truncate text-lg font-semibold" />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Used</p>
              <p className="num text-lg font-semibold">{utilization.toFixed(1)}%</p>
            </div>
          </div>
          <ul className="mt-3 divide-y divide-line border-t border-line">
            {planned.map((l) => {
              const level = LEVEL[l.level];
              return (
                <li key={l.categoryId} className="px-4 py-3 sm:px-5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate text-sm font-medium">{l.categoryName}</span>
                    <Badge tone={level.tone}>{level.label}</Badge>
                  </div>
                  <div className="mt-2">
                    <ProgressBar value={l.utilization ?? 0} tone={level.bar} />
                  </div>
                  <div className="num mt-1.5 flex flex-wrap justify-between gap-x-3 text-xs text-muted">
                    <span>
                      {formatMoney(l.actual, b.currency)} of {formatMoney(l.planned!, b.currency)}
                      {l.utilization !== null ? ` · ${l.utilization}%` : ''}
                    </span>
                    <span className={Number(l.remaining) < 0 ? 'font-medium text-danger' : ''}>
                      {Number(l.remaining) < 0 ? `${formatMoney(Math.abs(Number(l.remaining)), b.currency)} over` : `${formatMoney(l.remaining!, b.currency)} left`}
                    </span>
                  </div>
                  {Number(l.pending) > 0 && (
                    <p className="num mt-1 text-xs text-muted">{formatMoney(l.pending, b.currency)} waiting for approval</p>
                  )}
                </li>
              );
            })}
          </ul>
          {Number(b.unbudgetedActual) > 0 && (
            <p className="num border-t border-line px-4 py-3 text-sm text-muted sm:px-5">
              {formatMoney(b.unbudgetedActual, b.currency)} spent in categories without a budget.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
