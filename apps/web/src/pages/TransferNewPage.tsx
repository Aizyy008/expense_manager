import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { transferCreateSchema, type Transfer } from '@grantly/shared';
import { GrantPicker, useDefaultGrant } from '@/features/GrantPicker';
import { RateField } from '@/features/RateField';
import { ReceiptPicker, type PickedFile } from '@/features/ReceiptPicker';
import { Alert, Button, ButtonLink, Card, EmptyState, Field, Input, LoadingBlock, PageHeader, Segmented, Select } from '@/components/ui';
import { useCurrencies, useGrants, usePaymentMethods, useRates, useTeam } from '@/hooks/queries';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { todayIso } from '@/lib/format';
import { invalidateFinancial } from '@/lib/invalidate';

export function TransferNewPage() {
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const grants = useGrants();
  const currencies = useCurrencies();
  const methods = usePaymentMethods();
  const team = useTeam();
  const writable = useMemo(() => (grants.data ?? []).filter((g) => g.status !== 'archived'), [grants.data]);
  const [grantId, setGrantId] = useState('');
  useDefaultGrant(writable, params.get('grantId'), grantId, setGrantId);
  const grant = writable.find((g) => g.id === grantId);
  const rates = useRates(grantId || undefined);
  const [to, setTo] = useState<'member' | 'other'>('member');
  const [v, setV] = useState({ recipientUserId: '', recipientName: '', amount: '', currency: '', exchangeRate: '', sentOn: todayIso(), purpose: '', paymentMethodId: '', reference: '' });
  const [proof, setProof] = useState<PickedFile[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof v) => (val: string) => setV((s) => ({ ...s, [k]: val }));

  useEffect(() => {
    if (grant) setV((s) => ({ ...s, currency: grant.spendingCurrency }));
  }, [grant?.id]);
  useEffect(() => {
    if (grant && v.currency && v.currency !== grant.currency && rates.data?.[v.currency]) setV((s) => ({ ...s, exchangeRate: String(Number(rates.data![v.currency])) }));
  }, [v.currency, grant?.id, rates.data]);

  const body = () => ({
    grantId,
    recipientUserId: to === 'member' ? v.recipientUserId || undefined : undefined,
    recipientName: to === 'other' ? v.recipientName || undefined : undefined,
    amount: v.amount,
    currency: v.currency,
    exchangeRate: grant && v.currency !== grant.currency ? v.exchangeRate || undefined : undefined,
    sentOn: v.sentOn,
    purpose: v.purpose,
    paymentMethodId: v.paymentMethodId || undefined,
    reference: v.reference || undefined,
  });

  const mutation = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      for (const [k, val] of Object.entries(body())) if (val) fd.append(k, String(val));
      if (proof[0]) fd.append('proof', proof[0].file, proof[0].file.name);
      return api.form<Transfer>('/transfers', fd);
    },
    onSuccess: (t) => {
      invalidateFinancial(qc);
      toast.success('Transfer recorded');
      navigate(`/transfers/${t.id}`, { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      toast.error(errorMessage(err));
    },
  });

  if (!can('transfer.create')) return <Card><EmptyState title="You cannot record transfers" body="Ask the owner for permission." /></Card>;
  if (grants.isLoading) return <Card><LoadingBlock rows={5} /></Card>;
  if (!writable.length) return <Card><EmptyState title="Create a grant first" body="Transfers are recorded against a grant." action={can('grant.create') && <ButtonLink to="/grants/new">Create a grant</ButtonLink>} /></Card>;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = transferCreateSchema.safeParse(body());
    const next: Record<string, string> = {};
    if (!grantId) next.grantId = 'Please choose a grant';
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
    if (to === 'member' && !v.recipientUserId) next.recipientUserId = 'Please choose a team member';
    if (grant && v.currency !== grant.currency && !(Number(v.exchangeRate) > 0)) next.exchangeRate = `Please enter how many ${v.currency} equal 1 ${grant.currency}`;
    setErrors(next);
    if (!Object.keys(next).length) mutation.mutate();
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        back={<button type="button" onClick={() => navigate(-1)} className="mb-2 inline-flex h-9 items-center gap-1 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" aria-hidden /> Back</button>}
        title="Record money transfer"
      />
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Alert tone="accent" title="Transfers are not expenses">
          A transfer only changes who holds the money. Record the actual spending as expenses, paid by the person who received the transfer.
        </Alert>
        <Card className="flex flex-col gap-4 p-4 sm:p-6">
          <GrantPicker grants={writable} value={grantId} onChange={setGrantId} error={errors.grantId} />
          <div>
            <p className="mb-1.5 text-sm font-medium">Sent to</p>
            <Segmented label="Recipient type" value={to} onChange={setTo} options={[{ value: 'member', label: 'Team member' }, { value: 'other', label: 'Supplier or other' }]} />
          </div>
          {to === 'member' ? (
            <Field label="Team member" required error={errors.recipientUserId}>
              {(id, d) => (
                <Select id={id} aria-describedby={d} value={v.recipientUserId} onChange={(e) => set('recipientUserId')(e.target.value)} invalid={!!errors.recipientUserId}>
                  <option value="">Choose a member</option>
                  {(team.data ?? []).filter((m) => m.isActive && m.id !== me?.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              )}
            </Field>
          ) : (
            <Field label="Recipient name" required error={errors.recipientName}>
              {(id, d) => <Input id={id} aria-describedby={d} value={v.recipientName} onChange={(e) => set('recipientName')(e.target.value)} invalid={!!errors.recipientName} />}
            </Field>
          )}
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <Field label="Amount" required error={errors.amount}>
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
          <Field label="Purpose" required error={errors.purpose}>
            {(id, d) => <Input id={id} aria-describedby={d} value={v.purpose} onChange={(e) => set('purpose')(e.target.value)} invalid={!!errors.purpose} placeholder="For example, Field equipment purchase" />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Date sent" required>{(id) => <Input id={id} type="date" max={todayIso()} value={v.sentOn} onChange={(e) => set('sentOn')(e.target.value)} />}</Field>
            <Field label="Method">
              {(id) => (
                <Select id={id} value={v.paymentMethodId} onChange={(e) => set('paymentMethodId')(e.target.value)}>
                  <option value="">Not specified</option>
                  {(methods.data ?? []).filter((m) => m.isActive).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Reference number">{(id) => <Input id={id} value={v.reference} onChange={(e) => set('reference')(e.target.value)} />}</Field>
          </div>
          <ReceiptPicker files={proof} onChange={setProof} single label="Proof (optional)" maxEdge={me?.organization.imageMaxEdge} quality={(me?.organization.imageQuality ?? 75) / 100} />
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => navigate(-1)}>Cancel</Button>
            <Button type="submit" loading={mutation.isPending}>Save transfer</Button>
          </div>
        </Card>
      </form>
    </div>
  );
}
