import { Field, Input } from '@/components/ui';
import { formatMoney } from '@/lib/format';

export function RateField({
  currency,
  reportingCurrency,
  amount,
  value,
  onChange,
  error,
}: {
  currency: string;
  reportingCurrency: string;
  amount: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  if (!currency || currency === reportingCurrency) return null;
  const rate = Number(value);
  const amt = Number(String(amount).replace(/,/g, ''));
  const converted = rate > 0 && amt > 0 ? amt / rate : null;
  return (
    <Field
      label={`Exchange rate: 1 ${reportingCurrency} equals how many ${currency}?`}
      required
      error={error}
      hint={converted !== null ? `Recorded as ${formatMoney(converted, reportingCurrency)}. This rate is saved with the record and never changes later.` : 'The rate is saved with this record and never recalculated later.'}
    >
      {(id, d) => (
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm text-muted">1 {reportingCurrency} =</span>
          <Input
            id={id}
            aria-describedby={d}
            inputMode="decimal"
            value={value}
            onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))}
            className="num pr-14 pl-20"
            invalid={!!error}
            placeholder="0.00"
          />
          <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-sm text-muted">{currency}</span>
        </div>
      )}
    </Field>
  );
}
