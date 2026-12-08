import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BellRing, Pencil, Repeat } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { RECURRING_FREQUENCIES, RECURRING_FREQUENCY_LABELS, type RecurringFrequency, type RecurringItem } from '@grantly/shared';
import { Badge, Button, ButtonLink, Card, CardHeader, EmptyState, ErrorState, Field, Input, LoadingBlock, Modal, Select, Textarea, cn } from '@/components/ui';
import { useCategories, useCurrencies, usePaymentMethods, useRecurring } from '@/hooks/queries';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney, todayIso } from '@/lib/format';

interface FormState {
  title: string;
  amount: string;
  currency: string;
  categoryId: string;
  paymentMethodId: string;
  description: string;
  frequency: RecurringFrequency;
  nextDueOn: string;
}

function RecurringForm({
  grantId,
  defaultCurrency,
  item,
  onClose,
}: {
  grantId: string;
  defaultCurrency: string;
  item: RecurringItem | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const categories = useCategories();
  const currencies = useCurrencies();
  const methods = usePaymentMethods();
  const [form, setForm] = useState<FormState>(() => ({
    title: item?.title ?? '',
    amount: item?.amount ?? '',
    currency: item?.currency ?? defaultCurrency,
    categoryId: item?.categoryId ?? '',
    paymentMethodId: item?.paymentMethodId ?? '',
    description: item?.description ?? '',
    frequency: item?.frequency ?? 'monthly',
    nextDueOn: item?.nextDueOn ?? todayIso(),
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: form.title,
        amount: form.amount,
        currency: form.currency,
        categoryId: form.categoryId,
        paymentMethodId: form.paymentMethodId || null,
        description: form.description || null,
        frequency: form.frequency,
        nextDueOn: form.nextDueOn,
      };
      return item ? api.patch(`/recurring/${item.id}`, body) : api.post('/recurring', { ...body, grantId });
    },
    onSuccess: () => {
      toast.success(item ? 'Reminder updated' : 'Reminder created');
      void qc.invalidateQueries({ queryKey: ['recurring'] });
      void qc.invalidateQueries({ queryKey: ['summary'] });
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      else toast.error(errorMessage(e));
    },
  });
  const activeCategories = (categories.data ?? []).filter((c) => c.isActive || c.id === form.categoryId);
  const activeCurrencies = (currencies.data ?? []).filter((c) => c.isActive || c.code === form.currency);
  const activeMethods = (methods.data ?? []).filter((m) => m.isActive || m.id === form.paymentMethodId);
  return (
    <Modal
      open
      onClose={onClose}
      title={item ? 'Edit reminder' : 'New recurring reminder'}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              const next: Record<string, string> = {};
              if (form.title.trim().length < 2) next.title = 'Please enter a title';
              if (!(Number(form.amount) > 0)) next.amount = 'Please enter an amount greater than zero';
              if (!form.categoryId) next.categoryId = 'Please choose a category';
              setErrors(next);
              if (!Object.keys(next).length) save.mutate();
            }}
          >
            {item ? 'Save' : 'Create reminder'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What is it for" required error={errors.title} className="sm:col-span-2">
          {(id, d) => <Input id={id} aria-describedby={d} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Office internet" maxLength={160} />}
        </Field>
        <Field label="Expected amount" required error={errors.amount}>
          {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" className="num" value={form.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.,]/g, ''))} />}
        </Field>
        <Field label="Currency" error={errors.currency}>
          {(id) => (
            <Select id={id} value={form.currency} onChange={(e) => set('currency', e.target.value)}>
              {activeCurrencies.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Category" required error={errors.categoryId}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">Choose a category</option>
              {activeCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Payment method">
          {(id) => (
            <Select id={id} value={form.paymentMethodId} onChange={(e) => set('paymentMethodId', e.target.value)}>
              <option value="">Not set</option>
              {activeMethods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Repeats">
          {(id) => (
            <Select id={id} value={form.frequency} onChange={(e) => set('frequency', e.target.value as RecurringFrequency)}>
              {RECURRING_FREQUENCIES.map((f) => <option key={f} value={f}>{RECURRING_FREQUENCY_LABELS[f]}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Next due on" error={errors.nextDueOn}>
          {(id, d) => <Input id={id} aria-describedby={d} type="date" value={form.nextDueOn} onChange={(e) => set('nextDueOn', e.target.value)} />}
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          {(id) => <Textarea id={id} rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={1000} />}
        </Field>
      </div>
    </Modal>
  );
}

export function RecurringPanel({ grantId, currency, archived }: { grantId: string; currency: string; archived: boolean }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const list = useRecurring(grantId);
  const [editing, setEditing] = useState<RecurringItem | null | 'new'>(null);
  const mutate = useMutation({
    mutationFn: ({ item, action }: { item: RecurringItem; action: 'skip' | 'stop' | 'resume' }) =>
      action === 'skip' ? api.post(`/recurring/${item.id}/skip`) : api.patch(`/recurring/${item.id}`, { isActive: action === 'resume' }),
    onSuccess: (_d, v) => {
      toast.success(v.action === 'skip' ? 'Moved to the next date' : v.action === 'stop' ? 'Reminder stopped' : 'Reminder resumed');
      void qc.invalidateQueries({ queryKey: ['recurring'] });
      void qc.invalidateQueries({ queryKey: ['summary'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canManage = can('recurring.manage') && !archived;
  return (
    <Card>
      <CardHeader
        title="Recurring reminders"
        subtitle="Get reminded to record regular costs like rent, internet or salaries"
        action={canManage && <Button size="sm" variant="secondary" onClick={() => setEditing('new')}>New</Button>}
      />
      {list.isLoading ? (
        <LoadingBlock rows={3} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.length ? (
        <EmptyState
          icon={<Repeat className="h-5 w-5" aria-hidden />}
          title="No reminders yet"
          body={canManage ? 'Create a reminder and the team is notified when the payment is due.' : 'An admin can set up reminders for regular costs.'}
          action={canManage && <Button onClick={() => setEditing('new')}>New reminder</Button>}
        />
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {list.data.map((r) => (
            <li key={r.id} className={cn('flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:px-5', !r.isActive && 'opacity-60')}>
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className={cn('mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full', r.isDue ? 'bg-warn-soft text-warn' : 'bg-accent-soft text-accent')}>
                  {r.isDue ? <BellRing className="h-5 w-5" aria-hidden /> : <Repeat className="h-5 w-5" aria-hidden />}
                </span>
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{r.title}</span>
                    {!r.isActive ? <Badge>Stopped</Badge> : r.isDue ? <Badge tone="warn">Due</Badge> : null}
                  </p>
                  <p className="num text-sm text-muted">
                    {formatMoney(r.amount, r.currency)} · {RECURRING_FREQUENCY_LABELS[r.frequency]} · {r.categoryName}
                  </p>
                  {r.isActive && <p className="text-sm text-muted">Next due {formatDate(r.nextDueOn)}</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 sm:justify-end">
                {r.isActive && can('expense.create') && !archived && (
                  <ButtonLink size="sm" to={`/expenses/new?grantId=${grantId}&recurring=${r.id}`}>Record</ButtonLink>
                )}
                {r.isActive && r.isDue && !archived && (
                  <Button size="sm" variant="outline" onClick={() => mutate.mutate({ item: r, action: 'skip' })} disabled={mutate.isPending}>
                    Skip
                  </Button>
                )}
                {canManage && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => mutate.mutate({ item: r, action: r.isActive ? 'stop' : 'resume' })} disabled={mutate.isPending}>
                      {r.isActive ? 'Stop' : 'Resume'}
                    </Button>
                    <Button size="icon" variant="ghost" onClick={() => setEditing(r)} aria-label={`Edit ${r.title}`}>
                      <Pencil className="h-4 w-4" aria-hidden />
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <RecurringForm grantId={grantId} defaultCurrency={currency} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </Card>
  );
}
