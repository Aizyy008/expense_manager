import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { MarketEquivalent } from '@/features/MarketRate';
import { useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { GRANT_STATUSES, GRANT_STATUS_LABELS, grantCreateSchema, grantUpdateSchema, type Grant } from '@grantly/shared';
import { Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, PageHeader, Select, Textarea, Toggle } from '@/components/ui';
import { useCurrencies, useGrant } from '@/hooks/queries';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { invalidateFinancial } from '@/lib/invalidate';

const empty = {
  name: '',
  provider: '',
  reference: '',
  description: '',
  approvedAmount: '',
  currency: '',
  spendingCurrency: '',
  startDate: '',
  endDate: '',
  status: 'active',
  visibility: 'all',
  notes: '',
};
type FormValues = typeof empty & { approvalEnabled: boolean };

export function GrantFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can, me } = useAuth();
  const currencies = useCurrencies();
  const grant = useGrant(id);
  const [v, setV] = useState<FormValues>({ ...empty, approvalEnabled: false });
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (grant.data) {
      const g = grant.data;
      setV({
        name: g.name,
        provider: g.provider,
        reference: g.reference ?? '',
        description: g.description ?? '',
        approvedAmount: g.approvedAmount,
        currency: g.currency,
        spendingCurrency: g.spendingCurrency,
        startDate: g.startDate,
        endDate: g.endDate,
        status: g.status,
        visibility: g.visibility,
        notes: g.notes ?? '',
        approvalEnabled: g.approvalEnabled,
      });
    }
  }, [grant.data]);

  useEffect(() => {
    if (!editing && me && !v.currency) setV((s) => ({ ...s, currency: me.organization.baseCurrency, spendingCurrency: me.organization.baseCurrency }));
  }, [editing, me, v.currency]);

  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }));

  const mutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => (editing ? api.patch<Grant>(`/grants/${id}`, body) : api.post<Grant>('/grants', body)),
    onSuccess: (g) => {
      invalidateFinancial(qc);
      toast.success(editing ? 'Grant updated' : 'Grant created');
      navigate(`/grants/${g.id}`, { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      toast.error(errorMessage(err));
    },
  });

  if (!can(editing ? 'grant.update' : 'grant.create')) return <Card><EmptyState title="You cannot change grants" body="Ask the owner for permission." /></Card>;
  if (editing && grant.isLoading) return <Card><LoadingBlock rows={6} /></Card>;
  if (editing && grant.isError) return <Card><ErrorState error={grant.error} /></Card>;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body: Record<string, unknown> = { ...v };
    if (editing) delete body.currency;
    const parsed = (editing ? grantUpdateSchema : grantCreateSchema).safeParse(body);
    const next: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
    setErrors(next);
    if (!Object.keys(next).length) mutation.mutate(body);
  };

  const options = (currencies.data ?? []).filter((c) => c.isActive || c.code === v.currency || c.code === v.spendingCurrency);

  return (
    <div className="w-full">
      <PageHeader
        back={
          <button type="button" onClick={() => navigate(-1)} className="mb-2 inline-flex h-9 items-center gap-1 text-sm font-medium text-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back
          </button>
        }
        title={editing ? 'Edit grant' : 'New grant'}
        subtitle={editing ? undefined : 'Amount received is never typed in. It is the sum of the funding entries you record.'}
      />
      <form onSubmit={submit} noValidate>
        <Card className="flex flex-col gap-4 p-4 sm:p-6">
          <Field label="Grant name" required error={errors.name}>
            {(id, d) => <Input id={id} aria-describedby={d} value={v.name} onChange={set('name')} placeholder="For example, TeraOpenScience Grant 1" invalid={!!errors.name} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Funding organization" required error={errors.provider}>
              {(id, d) => <Input id={id} aria-describedby={d} value={v.provider} onChange={set('provider')} invalid={!!errors.provider} />}
            </Field>
            <Field label="Reference" error={errors.reference}>
              {(id) => <Input id={id} value={v.reference} onChange={set('reference')} />}
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Approved amount" required error={errors.approvedAmount} className="sm:col-span-1">
              {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" className="num" value={v.approvedAmount} onChange={set('approvedAmount')} invalid={!!errors.approvedAmount} />}
            </Field>
            <Field label="Reporting currency" required error={errors.currency} hint={editing ? 'Fixed after creation' : undefined}>
              {(id, d) => (
                <Select id={id} aria-describedby={d} value={v.currency} onChange={set('currency')} disabled={editing}>
                  {options.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} · {c.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Local spending currency" required error={errors.spendingCurrency}>
              {(id) => (
                <Select id={id} value={v.spendingCurrency} onChange={set('spendingCurrency')}>
                  {options.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} · {c.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <MarketEquivalent amount={v.approvedAmount} from={v.currency} to={v.spendingCurrency} className="-mt-1 rounded-control bg-accent-soft/60 px-3 py-2.5" />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Start date" required error={errors.startDate}>
              {(id, d) => <Input id={id} aria-describedby={d} type="date" value={v.startDate} onChange={set('startDate')} invalid={!!errors.startDate} />}
            </Field>
            <Field label="End date" required error={errors.endDate}>
              {(id, d) => <Input id={id} aria-describedby={d} type="date" value={v.endDate} onChange={set('endDate')} invalid={!!errors.endDate} />}
            </Field>
            <Field label="Status" required>
              {(id) => (
                <Select id={id} value={v.status} onChange={set('status')}>
                  {GRANT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {GRANT_STATUS_LABELS[s]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Field label="Who can see this grant">
            {(id) => (
              <Select id={id} value={v.visibility} onChange={set('visibility')}>
                <option value="all">All team members</option>
                <option value="assigned">Only members I assign</option>
              </Select>
            )}
          </Field>
          <Toggle
            checked={v.approvalEnabled}
            onChange={(approvalEnabled) => setV((s) => ({ ...s, approvalEnabled }))}
            label="Expenses need approval"
            description="New expenses wait for someone with approval permission before they count against the balance."
          />
          <Field label="Description">{(id) => <Textarea id={id} value={v.description} onChange={set('description')} />}</Field>
          <Field label="Notes">{(id) => <Textarea id={id} value={v.notes} onChange={set('notes')} />}</Field>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => navigate(-1)}>
              Cancel
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              {editing ? 'Save changes' : 'Create grant'}
            </Button>
          </div>
        </Card>
      </form>
    </div>
  );
}
