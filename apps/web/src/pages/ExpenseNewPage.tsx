import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ClipboardCheck, CloudOff, FileClock } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { expenseCreateSchema, type Expense } from '@grantly/shared';
import { ReceiptPicker, type PickedFile } from '@/features/ReceiptPicker';
import { RateField } from '@/features/RateField';
import { Alert, Button, ButtonLink, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, PageHeader, Select, Textarea, cn } from '@/components/ui';
import { useBudgets, useCategories, useCurrencies, useGrants, usePaymentMethods, useRates, useRecurring, useTeam } from '@/hooks/queries';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney, todayIso } from '@/lib/format';
import { lastUsed, useGrantScope } from '@/lib/grant-scope';
import { invalidateFinancial } from '@/lib/invalidate';
import { enqueueExpense, isNetworkError } from '@/lib/offline-queue';

type Errors = Partial<Record<string, string>>;

export function ExpenseNewPage() {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const scope = useGrantScope();
  const grants = useGrants();
  const categories = useCategories();
  const currencies = useCurrencies();
  const methods = usePaymentMethods();
  const team = useTeam();
  const writable = useMemo(() => (grants.data ?? []).filter((g) => g.status !== 'archived'), [grants.data]);

  const [grantId, setGrantId] = useState<string>('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('');
  const [rate, setRate] = useState('');
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [spentOn, setSpentOn] = useState(todayIso());
  const [paidBy, setPaidBy] = useState('');
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [funds, setFunds] = useState<{ message: string; canOverride: boolean } | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [saved, setSaved] = useState<Expense | null>(null);
  const [queued, setQueued] = useState<{ title: string; grantName: string } | null>(null);
  const [asDraft, setAsDraft] = useState(false);
  const recurringId = params.get('recurring');
  const prefilled = useRef(false);
  const idempotencyKey = useRef(crypto.randomUUID());
  const amountRef = useRef<HTMLInputElement>(null);

  const grant = writable.find((g) => g.id === grantId);
  const rates = useRates(grantId || undefined);
  const budgets = useBudgets(grantId || undefined);
  const reminders = useRecurring(null, { enabled: Boolean(recurringId) });
  const reminder = recurringId ? reminders.data?.find((r) => r.id === recurringId && r.isActive) : undefined;
  const budgetLine = budgets.data?.lines.find((l) => l.categoryId === categoryId && l.planned !== null);

  useEffect(() => {
    if (!reminder || prefilled.current) return;
    prefilled.current = true;
    setGrantId(reminder.grantId);
    setTitle(reminder.title);
    setAmount(reminder.amount);
    setCategoryId(reminder.categoryId);
    if (reminder.paymentMethodId) setPaymentMethodId(reminder.paymentMethodId);
    if (reminder.description) setDescription(reminder.description);
    setTimeout(() => setCurrency(reminder.currency), 0);
  }, [reminder]);

  useEffect(() => {
    if (grantId || !writable.length) return;
    const candidates = [params.get('grantId'), scope.grantId, lastUsed.grant()];
    const activeOnly = writable.filter((g) => g.status === 'active');
    const pick =
      candidates.find((c) => c && writable.some((g) => g.id === c)) ??
      (writable.length === 1 ? writable[0]!.id : activeOnly.length === 1 ? activeOnly[0]!.id : '');
    setGrantId(pick ?? '');
  }, [writable, grantId, params, scope.grantId]);

  useEffect(() => {
    if (grant) setCurrency(grant.spendingCurrency);
    else if (me && !currency) setCurrency(me.organization.baseCurrency);
  }, [grant?.id, me]);

  useEffect(() => {
    if (!grant || !currency || currency === grant.currency) return setRate('');
    const known = rates.data?.[currency];
    if (known) setRate(String(Number(known)));
  }, [currency, grant?.id, rates.data]);

  useEffect(() => {
    if (categoryId || !categories.data) return;
    const last = lastUsed.category();
    if (last && categories.data.some((c) => c.id === last && c.isActive)) setCategoryId(last);
  }, [categories.data, categoryId]);

  useEffect(() => {
    if (me && !paidBy) setPaidBy(me.id);
  }, [me, paidBy]);

  useEffect(() => {
    setFunds(null);
    setOverrideReason('');
  }, [amount, grantId, currency, rate]);

  const active = (categories.data ?? []).filter((c) => c.isActive);
  const chips = [...active].sort((a, b) => b.usageCount - a.usageCount || a.sortOrder - b.sortOrder).slice(0, 6);
  const chipIds = new Set(chips.map((c) => c.id));

  const mutation = useMutation({
    mutationFn: async (draft: boolean) => {
      const fd = new FormData();
      const fields: Record<string, string> = {
        grantId,
        title,
        amount,
        currency,
        categoryId,
        spentOn,
        paidBy,
        idempotencyKey: idempotencyKey.current,
      };
      if (grant && currency !== grant.currency) fields.exchangeRate = rate;
      if (paymentMethodId) fields.paymentMethodId = paymentMethodId;
      if (description.trim()) fields.description = description.trim();
      if (overrideReason.trim()) fields.overrideReason = overrideReason.trim();
      if (draft) fields.asDraft = 'true';
      if (reminder && !draft) fields.recurringId = reminder.id;
      for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      for (const f of files) fd.append('receipts', f.file, f.file.name);
      try {
        return await api.form<Expense>('/expenses', fd);
      } catch (err) {
        if (isNetworkError(err) && me && !reminder) {
          await enqueueExpense({
            id: idempotencyKey.current,
            ownerId: me.id,
            fields,
            files: files.map((f) => ({ name: f.file.name, type: f.file.type, blob: f.file })),
            summary: { title, amount, currency, grantName: grant?.name ?? '' },
          });
          return null;
        }
        throw err;
      }
    },
    onSuccess: (expense) => {
      if (!expense) {
        lastUsed.remember(grantId, categoryId);
        toast.warning('No connection. The expense is saved on this device and uploads automatically.');
        setQueued({ title, grantName: grant?.name ?? '' });
        return;
      }
      lastUsed.remember(expense.grantId, expense.categoryId);
      invalidateFinancial(qc);
      void qc.invalidateQueries({ queryKey: ['categories'] });
      if (expense.status === 'draft') toast.success('Draft saved. Only you can see it.');
      else if (expense.status === 'submitted') toast.success('Sent for approval');
      else toast.success(expense.attachments.length ? 'Expense saved with receipts' : 'Expense saved. Remember to add the receipt.');
      setSaved(expense);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'INSUFFICIENT_FUNDS') {
        setFunds({ message: err.message, canOverride: Boolean(err.details?.canOverride) });
        return;
      }
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      toast.error(errorMessage(err));
    },
  });

  const submit = (e: React.FormEvent, draft = false) => {
    e.preventDefault();
    if (mutation.isPending) return;
    setAsDraft(draft);
    const parsed = expenseCreateSchema.safeParse({
      grantId,
      title,
      amount,
      currency,
      exchangeRate: grant && currency !== grant.currency ? rate || undefined : undefined,
      categoryId,
      spentOn,
      paidBy: paidBy || undefined,
      idempotencyKey: idempotencyKey.current,
    });
    const next: Errors = {};
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
    if (!grantId) next.grantId = 'Please choose a grant';
    if (!categoryId) next.categoryId = 'Please choose a category';
    if (grant && currency !== grant.currency && !(Number(rate) > 0)) next.exchangeRate = `Please enter how many ${currency} equal 1 ${grant.currency}`;
    if (!draft && funds && funds.canOverride && overrideReason.trim().length < 3) next.overrideReason = 'Please give a reason for the override';
    setErrors(next);
    if (Object.keys(next).length) {
      if (next.amount) amountRef.current?.focus();
      return;
    }
    mutation.mutate(draft);
  };

  const reset = () => {
    for (const f of files) if (f.preview) URL.revokeObjectURL(f.preview);
    setSaved(null);
    setQueued(null);
    setAsDraft(false);
    if (recurringId) navigate('/expenses/new', { replace: true });
    setAmount('');
    setTitle('');
    setDescription('');
    setFiles([]);
    setErrors({});
    setFunds(null);
    setOverrideReason('');
    setSpentOn(todayIso());
    idempotencyKey.current = crypto.randomUUID();
    setTimeout(() => amountRef.current?.focus(), 50);
  };

  if (!can('expense.create')) {
    return (
      <Card>
        <EmptyState title="You cannot add expenses" body="Your role does not allow adding expenses. Ask an admin if you need access." />
      </Card>
    );
  }
  if (grants.isLoading || categories.isLoading || currencies.isLoading) return <Card><LoadingBlock rows={6} /></Card>;
  if (grants.isError) return <Card><ErrorState error={grants.error} onRetry={() => grants.refetch()} /></Card>;
  if (!writable.length) {
    return (
      <Card>
        <EmptyState
          title="No grant to add expenses to"
          body={can('grant.create') ? 'Create a grant first. Expenses are always recorded against a grant.' : 'An admin needs to create a grant or give you access first.'}
          action={can('grant.create') && <ButtonLink to="/grants/new">Create a grant</ButtonLink>}
        />
      </Card>
    );
  }

  if (queued) {
    return (
      <div className="mx-auto max-w-xl">
        <Card className="p-6 text-center sm:p-8">
          <CloudOff className="mx-auto h-12 w-12 text-warn" aria-hidden />
          <h1 className="mt-3 text-xl font-semibold">Saved on this device</h1>
          <p className="mt-1 text-muted">
            {queued.title} · {queued.grantName}
          </p>
          <p className="mt-3 text-sm text-muted">There is no connection right now. It uploads automatically when you are back online. You can see it under Pending upload on the home screen.</p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button onClick={reset}>Add another expense</Button>
            <Button variant="outline" onClick={() => navigate('/')}>Go home</Button>
          </div>
        </Card>
      </div>
    );
  }

  if (saved) {
    const icon =
      saved.status === 'draft' ? <FileClock className="mx-auto h-12 w-12 text-muted" aria-hidden /> : saved.status === 'submitted' ? <ClipboardCheck className="mx-auto h-12 w-12 text-warn" aria-hidden /> : <CheckCircle2 className="mx-auto h-12 w-12 text-success" aria-hidden />;
    return (
      <div className="mx-auto max-w-xl">
        <Card className="p-6 text-center sm:p-8">
          {icon}
          <h1 className="mt-3 text-xl font-semibold">{saved.status === 'draft' ? 'Draft saved' : saved.status === 'submitted' ? 'Sent for approval' : 'Expense saved'}</h1>
          <p className="mt-1 text-muted">
            {saved.title} · {saved.grantName}
          </p>
          {saved.status === 'draft' && <p className="mt-3 text-sm text-muted">Only you can see it. Open it later and choose Submit when it is complete.</p>}
          {saved.status === 'submitted' && <p className="mt-3 text-sm text-muted">It counts against the balance once a reviewer approves it.</p>}
          {saved.attachments.length === 0 && saved.status !== 'draft' && (
            <div className="mt-4 text-left">
              <Alert tone="warn" title="No receipt attached">
                This expense is flagged until a receipt is added. You can add it from the expense page.
              </Alert>
            </div>
          )}
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button onClick={reset}>Add another expense</Button>
            <Button variant="outline" onClick={() => navigate(`/expenses/${saved.id}`)}>
              View expense
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const otherCurrencies = (currencies.data ?? []).filter((c) => c.isActive);

  return (
    <div className="w-full">
      <PageHeader title="Add expense" subtitle="Record what was spent and attach the receipt in one step." />
      {reminder && (
        <div className="mb-4">
          <Alert tone="accent" title={`Recording ${reminder.title}`}>
            Filled in from the recurring reminder due {formatDate(reminder.nextDueOn)}. Saving moves the reminder to its next date.
          </Alert>
        </div>
      )}
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Card className="p-4 sm:p-6">
          <label htmlFor="amount" className="text-sm font-medium text-muted">
            Amount
          </label>
          <div className="mt-1 flex items-center gap-2">
            <Select
              unstyled
              aria-label="Currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="h-14 w-auto shrink-0 rounded-control border border-line bg-page px-3 text-base font-semibold focus:border-accent focus:outline-none"
            >
              {otherCurrencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </Select>
            <input
              id="amount"
              ref={amountRef}
              autoFocus
              inputMode="decimal"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))}
              aria-invalid={!!errors.amount || undefined}
              aria-describedby={errors.amount ? 'amount-error' : undefined}
              className={cn(
                'num h-14 min-w-0 flex-1 rounded-control border bg-card px-3 text-[32px] font-semibold tracking-tight focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none',
                errors.amount ? 'border-danger' : 'border-line',
              )}
            />
          </div>
          {errors.amount && (
            <p id="amount-error" className="mt-1.5 text-sm text-danger" role="alert">
              {errors.amount}
            </p>
          )}
          {grant && (
            <div className="mt-4">
              <RateField currency={currency} reportingCurrency={grant.currency} amount={amount} value={rate} onChange={setRate} error={errors.exchangeRate} />
            </div>
          )}
        </Card>

        <Card className="flex flex-col gap-4 p-4 sm:p-6">
          <Field
            label="Grant"
            required
            error={errors.grantId}
            hint={grant ? `Reports in ${grant.currency}. Spending usually in ${grant.spendingCurrency}.${grant.approvalEnabled ? ' Expenses on this grant need approval.' : ''}` : undefined}
          >
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={grantId} onChange={(e) => setGrantId(e.target.value)} invalid={!!errors.grantId} className="font-medium">
                <option value="">Choose a grant</option>
                {writable.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="What was it for?" required error={errors.title}>
            {(id, d) => <Input id={id} aria-describedby={d} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="For example, Internet bill for December" invalid={!!errors.title} maxLength={160} />}
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">
              Category <span className="text-danger">*</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {chips.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={categoryId === c.id}
                  onClick={() => setCategoryId(c.id)}
                  className={cn(
                    'h-10 rounded-full border px-4 text-sm font-medium transition-colors',
                    categoryId === c.id ? 'border-accent bg-accent text-on-accent' : 'border-line bg-card text-ink hover:border-accent/50',
                  )}
                >
                  {c.name}
                </button>
              ))}
              <Select
                unstyled
                aria-label="More categories"
                value={chipIds.has(categoryId) ? '' : categoryId}
                onChange={(e) => e.target.value && setCategoryId(e.target.value)}
                className={cn(
                  'h-10 max-w-44 rounded-full border px-4 text-sm font-medium focus:ring-2 focus:ring-accent/30 focus:outline-none',
                  categoryId && !chipIds.has(categoryId) ? 'border-accent bg-accent text-on-accent' : 'border-line bg-card text-ink',
                )}
              >
                <option value="">More…</option>
                {active
                  .filter((c) => !chipIds.has(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </Select>
            </div>
            {errors.categoryId && (
              <p className="mt-1.5 text-sm text-danger" role="alert">
                {errors.categoryId}
              </p>
            )}
            {budgetLine && grant && (
              <p className={cn('num mt-1.5 text-sm', budgetLine.level === 'ok' ? 'text-muted' : budgetLine.level === 'warning' ? 'text-warn' : 'text-danger')}>
                {Number(budgetLine.remaining) >= 0
                  ? `${budgetLine.categoryName} budget: ${formatMoney(budgetLine.remaining!, grant.currency)} left of ${formatMoney(budgetLine.planned!, grant.currency)}`
                  : `${budgetLine.categoryName} is already ${formatMoney(Math.abs(Number(budgetLine.remaining)), grant.currency)} over its budget`}
              </p>
            )}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date" required error={errors.spentOn}>
              {(id, d) => <Input id={id} aria-describedby={d} type="date" value={spentOn} max={todayIso()} onChange={(e) => setSpentOn(e.target.value)} invalid={!!errors.spentOn} />}
            </Field>
            <Field label="Paid by" error={errors.paidBy}>
              {(id, d) => (
                <Select id={id} aria-describedby={d} value={paidBy} onChange={(e) => setPaidBy(e.target.value)} disabled={!can('expense.setPaidBy')}>
                  {(team.data ?? [])
                    .filter((m) => m.isActive || m.id === paidBy)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id === me?.id ? `${m.name} (you)` : m.name}
                      </option>
                    ))}
                  {!team.data && me && <option value={me.id}>{me.name} (you)</option>}
                </Select>
              )}
            </Field>
          </div>
          <ReceiptPicker files={files} onChange={setFiles} maxEdge={me?.organization.imageMaxEdge} quality={(me?.organization.imageQuality ?? 75) / 100} />
          <details className="group rounded-control">
            <summary className="flex h-11 cursor-pointer list-none items-center text-sm font-medium text-accent">More details (optional)</summary>
            <div className="mt-2 flex flex-col gap-4">
              <Field label="Payment method">
                {(id) => (
                  <Select id={id} value={paymentMethodId} onChange={(e) => setPaymentMethodId(e.target.value)}>
                    <option value="">Not specified</option>
                    {(methods.data ?? [])
                      .filter((m) => m.isActive)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              <Field label="Notes">{(id) => <Textarea id={id} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />}</Field>
            </div>
          </details>
        </Card>

        <button
          type="button"
          onClick={(e) => submit(e, true)}
          disabled={mutation.isPending}
          className="h-11 rounded-control text-sm font-medium text-accent hover:underline sm:hidden"
        >
          Save as draft instead
        </button>

        {funds && (
          <Card className="flex flex-col gap-3 border-warn/40 p-4 sm:p-6">
            <Alert tone="warn" title="Not enough funds in this grant">
              {funds.message}
            </Alert>
            {funds.canOverride && (
              <Field label="Reason for override" required error={errors.overrideReason} hint="This is recorded in the activity history.">
                {(id, d) => <Textarea id={id} aria-describedby={d} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} maxLength={500} invalid={!!errors.overrideReason} />}
              </Field>
            )}
          </Card>
        )}

        <div className="sticky bottom-20 z-10 flex gap-2 rounded-card border border-line bg-card/95 p-3 backdrop-blur lg:bottom-4">
          <Link to="/" className="inline-flex h-12 items-center justify-center rounded-control px-4 font-medium text-muted hover:bg-page">
            Cancel
          </Link>
          <span className="hidden sm:flex">
            <Button variant="outline" size="lg" onClick={(e) => submit(e, true)} disabled={mutation.isPending}>
              Save draft
            </Button>
          </span>
          <Button type="submit" size="lg" className="flex-1" loading={mutation.isPending && !asDraft} disabled={(funds !== null && !funds.canOverride) || (mutation.isPending && asDraft)}>
            {mutation.isPending && !asDraft
              ? files.length
                ? 'Uploading receipts…'
                : 'Saving…'
              : funds?.canOverride
                ? 'Save with override'
                : grant?.approvalEnabled
                  ? 'Submit for approval'
                  : 'Save expense'}
          </Button>
        </div>
      </form>
    </div>
  );
}
