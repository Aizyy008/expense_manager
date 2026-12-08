import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { fundingCreateSchema } from '@grantly/shared';
import { GrantPicker, useDefaultGrant } from '@/features/GrantPicker';
import { MarketEquivalent } from '@/features/MarketRate';
import { RateField } from '@/features/RateField';
import { ReceiptPicker, type PickedFile } from '@/features/ReceiptPicker';
import { Button, ButtonLink, Card, EmptyState, Field, Input, LoadingBlock, PageHeader, Select, Textarea } from '@/components/ui';
import { useCurrencies, useGrants, useRates } from '@/hooks/queries';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { todayIso } from '@/lib/format';
import { invalidateFinancial } from '@/lib/invalidate';

export function FundingNewPage() {
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const grants = useGrants();
  const currencies = useCurrencies();
  const writable = useMemo(() => (grants.data ?? []).filter((g) => g.status !== 'archived'), [grants.data]);
  const [grantId, setGrantId] = useState('');
  useDefaultGrant(writable, params.get('grantId'), grantId, setGrantId);
  const grant = writable.find((g) => g.id === grantId);
  const rates = useRates(grantId || undefined);
  const [v, setV] = useState({ amount: '', currency: '', exchangeRate: '', receivedOn: todayIso(), reference: '', receivingAccount: '', notes: '' });
  const [proof, setProof] = useState<PickedFile[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof v) => (val: string) => setV((s) => ({ ...s, [k]: val }));

  useEffect(() => {
    if (grant) setV((s) => ({ ...s, currency: grant.currency }));
  }, [grant?.id]);
  useEffect(() => {
    if (grant && v.currency && v.currency !== grant.currency && rates.data?.[v.currency]) setV((s) => ({ ...s, exchangeRate: String(Number(rates.data![v.currency])) }));
  }, [v.currency, grant?.id, rates.data]);

  const mutation = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      for (const [k, val] of Object.entries(v)) if (val && !(k === 'exchangeRate' && v.currency === grant?.currency)) fd.append(k, val);
      if (proof[0]) fd.append('proof', proof[0].file, proof[0].file.name);
      return api.form(`/grants/${grantId}/funding`, fd);
    },
    onSuccess: () => {
      invalidateFinancial(qc);
      toast.success('Funds recorded. Total received is updated.');
      navigate(`/grants/${grantId}?tab=funding`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      toast.error(errorMessage(err));
    },
  });

  if (!can('funding.create')) return <Card><EmptyState title="You cannot record funding" body="Ask the owner for permission." /></Card>;
  if (grants.isLoading) return <Card><LoadingBlock rows={5} /></Card>;
  if (!writable.length) return <Card><EmptyState title="Create a grant first" body="Funding is recorded against a grant." action={can('grant.create') && <ButtonLink to="/grants/new">Create a grant</ButtonLink>} /></Card>;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = fundingCreateSchema.safeParse({ ...v, exchangeRate: v.currency !== grant?.currency ? v.exchangeRate || undefined : undefined });
    const next: Record<string, string> = {};
    if (!grantId) next.grantId = 'Please choose a grant';
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
    if (grant && v.currency !== grant.currency && !(Number(v.exchangeRate) > 0)) next.exchangeRate = `Please enter how many ${v.currency} equal 1 ${grant.currency}`;
    setErrors(next);
    if (!Object.keys(next).length) mutation.mutate();
  };

  return (
    <div className="w-full">
      <PageHeader
        back={<button type="button" onClick={() => navigate(-1)} className="mb-2 inline-flex h-9 items-center gap-1 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" aria-hidden /> Back</button>}
        title="Add received funds"
        subtitle="Record each installment separately. Totals update automatically."
      />
      <form onSubmit={submit} noValidate>
        <Card className="flex flex-col gap-4 p-4 sm:p-6">
          <GrantPicker grants={writable} value={grantId} onChange={setGrantId} error={errors.grantId} />
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <Field label="Amount received" required error={errors.amount}>
              {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" className="num text-lg font-semibold" value={v.amount} onChange={(e) => set('amount')(e.target.value.replace(/[^\d.,]/g, ''))} invalid={!!errors.amount} />}
            </Field>
            <Field label="Currency">
              {(id) => (
                <Select id={id} value={v.currency} onChange={(e) => set('currency')(e.target.value)} className="w-28">
                  {(currencies.data ?? []).filter((c) => c.isActive).map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
                </Select>
              )}
            </Field>
          </div>
          {grant && <RateField currency={v.currency} reportingCurrency={grant.currency} amount={v.amount} value={v.exchangeRate} onChange={set('exchangeRate')} error={errors.exchangeRate} />}
          {grant && <MarketEquivalent amount={v.amount} from={v.currency} to={v.currency === grant.spendingCurrency ? grant.currency : grant.spendingCurrency} className="rounded-control bg-accent-soft/60 px-3 py-2.5" />}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date received" required error={errors.receivedOn}>
              {(id) => <Input id={id} type="date" max={todayIso()} value={v.receivedOn} onChange={(e) => set('receivedOn')(e.target.value)} />}
            </Field>
            <Field label="Payment reference" error={errors.reference}>
              {(id) => <Input id={id} value={v.reference} onChange={(e) => set('reference')(e.target.value)} placeholder="For example, Installment 1" />}
            </Field>
          </div>
          <Field label="Received into (account or person)">
            {(id) => <Input id={id} value={v.receivingAccount} onChange={(e) => set('receivingAccount')(e.target.value)} placeholder={me?.name} />}
          </Field>
          <ReceiptPicker files={proof} onChange={setProof} single label="Proof of payment (optional)" maxEdge={me?.organization.imageMaxEdge} quality={(me?.organization.imageQuality ?? 75) / 100} />
          <Field label="Notes">{(id) => <Textarea id={id} value={v.notes} onChange={(e) => set('notes')(e.target.value)} />}</Field>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => navigate(-1)}>Cancel</Button>
            <Button type="submit" loading={mutation.isPending}>Save funds received</Button>
          </div>
        </Card>
      </form>
    </div>
  );
}
