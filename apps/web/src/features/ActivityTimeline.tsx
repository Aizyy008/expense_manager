import type { ActivityEntry } from '@grantly/shared';
import { formatDate, formatDateTime } from '@/lib/format';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isReference(value: unknown): boolean {
  return (typeof value === 'string' && UUID.test(value)) || (Array.isArray(value) && value.some((v) => typeof v === 'string' && UUID.test(v)));
}

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'none';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' && ISO_DATE.test(value)) return formatDate(value);
  return String(value);
}

function labelFor(field: string): string {
  if (LABELS[field]) return LABELS[field];
  if (UUID.test(field)) return 'Item';
  const words = field.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const LABELS: Record<string, string> = {
  amount: 'Amount',
  amountReporting: 'Reporting amount',
  exchangeRate: 'Exchange rate',
  currency: 'Currency',
  title: 'Title',
  categoryId: 'Category',
  spentOn: 'Date',
  paidBy: 'Paid by',
  description: 'Notes',
  paymentMethodId: 'Payment method',
  overrideReason: 'Override reason',
  approvalEnabled: 'Expenses need approval',
  visibility: 'Who can see this grant',
  provider: 'Funding organization',
  approvedAmount: 'Approved amount',
  spendingCurrency: 'Local spending currency',
  startDate: 'Start date',
  endDate: 'End date',
  roleId: 'Role',
  isActive: 'Active',
  receivedOn: 'Date received',
  sentOn: 'Date sent',
  recipientId: 'Recipient',
  memberIds: 'Assigned members',
  notes: 'Notes',
};

export function ActivityTimeline({ items, showChanges = true }: { items: ActivityEntry[]; showChanges?: boolean }) {
  return (
    <ol className="relative ml-2 border-l border-line">
      {items.map((a) => (
        <li key={a.id} className="mb-5 ml-5 last:mb-0">
          <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-accent ring-4 ring-card" aria-hidden />
          <p className="text-[15px] text-ink">{a.summary}</p>
          <p className="text-xs text-muted">
            {formatDateTime(a.createdAt)}
            {a.grantName ? ` · ${a.grantName}` : ''}
          </p>
          {showChanges && a.action.endsWith('.updated') && a.changes.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1 rounded-xl bg-page p-3 text-sm">
              {a.changes.map((c) => (
                <li key={c.field} className="break-words">
                  <span className="text-muted">{labelFor(c.field)}: </span>
                  {isReference(c.before) || isReference(c.after) ? (
                    <span className="font-medium text-ink">changed</span>
                  ) : (
                    <>
                      <span className="text-muted line-through">{show(c.before)}</span> <span aria-hidden>→</span>{' '}
                      <span className="font-medium text-ink">{show(c.after)}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}
