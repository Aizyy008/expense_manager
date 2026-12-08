import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { expenseUpdateSchema, type Expense } from '@grantly/shared';
import { Alert, Button, Field, Input, Modal, Select, Textarea } from '@/components/ui';
import { useCategories, useCurrencies, usePaymentMethods, useTeam } from '@/hooks/queries';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { todayIso } from '@/lib/format';
import { RateField } from './RateField';

export function ExpenseEditModal({ expense, onClose, onSaved }: { expense: Expense; onClose: () => void; onSaved: (e: Expense) => void }) {
  const { can } = useAuth();
  const categories = useCategories();
  const currencies = useCurrencies();
  const methods = usePaymentMethods();
  const team = useTeam();
  const [v, setV] = useState({
    title: expense.title,
    amount: expense.amount,
    currency: expense.currency,
    exchangeRate: expense.currency === expense.reportingCurrency ? '' : String(Number(expense.exchangeRate)),
    categoryId: expense.categoryId,
    spentOn: expense.spentOn,
    paidBy: expense.paidBy,
    paymentMethodId: expense.paymentMethodId ?? '',
    description: expense.description ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [funds, setFunds] = useState<{ message: string; canOverride: boolean } | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const set = (k: keyof typeof v) => (val: string) => {
    setV((s) => ({ ...s, [k]: val }));
    setFunds(null);
  };

  const mutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch<Expense>(`/expenses/${expense.id}`, body),
    onSuccess: (d) => {
      toast.success('Changes saved and recorded in the history');
      onSaved(d);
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

  const save = () => {
    const body: Record<string, unknown> = {
      title: v.title,
      amount: v.amount,
      currency: v.currency,
      categoryId: v.categoryId,
      spentOn: v.spentOn,
      paidBy: v.paidBy,
      paymentMethodId: v.paymentMethodId || null,
      description: v.description || null,
    };
    if (v.currency !== expense.reportingCurrency) body.exchangeRate = v.exchangeRate;
    if (overrideReason.trim()) body.overrideReason = overrideReason.trim();
    const parsed = expenseUpdateSchema.safeParse(body);
    const next: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
    setErrors(next);
    if (Object.keys(next).length) return;
    mutation.mutate(body);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit expense"
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={mutation.isPending} disabled={funds !== null && !funds.canOverride}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Title" required error={errors.title}>
          {(id, d) => <Input id={id} aria-describedby={d} value={v.title} onChange={(e) => set('title')(e.target.value)} invalid={!!errors.title} />}
        </Field>
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <Field label="Amount" required error={errors.amount}>
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" className="num" value={v.amount} onChange={(e) => set('amount')(e.target.value.replace(/[^\d.,]/g, ''))} invalid={!!errors.amount} />}
          </Field>
          <Field label="Currency">
            {(id) => (
              <Select id={id} value={v.currency} onChange={(e) => set('currency')(e.target.value)} className="w-28">
                {(currencies.data ?? [])
                  .filter((c) => c.isActive || c.code === v.currency)
                  .map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        </div>
        <RateField currency={v.currency} reportingCurrency={expense.reportingCurrency} amount={v.amount} value={v.exchangeRate} onChange={set('exchangeRate')} error={errors.exchangeRate} autoFill={false} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category" required error={errors.categoryId}>
            {(id) => (
              <Select id={id} value={v.categoryId} onChange={(e) => set('categoryId')(e.target.value)}>
                {(categories.data ?? [])
                  .filter((c) => c.isActive || c.id === v.categoryId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.isActive ? '' : ' (switched off)'}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          <Field label="Date" required error={errors.spentOn}>
            {(id) => <Input id={id} type="date" max={todayIso()} value={v.spentOn} onChange={(e) => set('spentOn')(e.target.value)} />}
          </Field>
          <Field label="Paid by">
            {(id) => (
              <Select id={id} value={v.paidBy} onChange={(e) => set('paidBy')(e.target.value)} disabled={!can('expense.setPaidBy')}>
                {(team.data ?? [])
                  .filter((m) => m.isActive || m.id === v.paidBy)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                {!team.data && <option value={v.paidBy}>{expense.paidByName}</option>}
              </Select>
            )}
          </Field>
          <Field label="Payment method">
            {(id) => (
              <Select id={id} value={v.paymentMethodId} onChange={(e) => set('paymentMethodId')(e.target.value)}>
                <option value="">Not specified</option>
                {(methods.data ?? [])
                  .filter((m) => m.isActive || m.id === v.paymentMethodId)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Notes">{(id) => <Textarea id={id} value={v.description} onChange={(e) => set('description')(e.target.value)} />}</Field>
        {funds && (
          <>
            <Alert tone="warn" title="Not enough funds">
              {funds.message}
            </Alert>
            {funds.canOverride && (
              <Field label="Reason for override" required hint="Recorded in the activity history.">
                {(id) => <Textarea id={id} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />}
              </Field>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
