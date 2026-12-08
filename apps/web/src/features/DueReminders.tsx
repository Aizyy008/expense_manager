import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BellRing } from 'lucide-react';
import { toast } from 'sonner';
import { Button, ButtonLink, Card, CardHeader } from '@/components/ui';
import { useRecurring } from '@/hooks/queries';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney } from '@/lib/format';

export function DueReminders({ grantId, count }: { grantId: string | null; count: number }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const due = useRecurring(grantId, { due: true, enabled: count > 0 });
  const skip = useMutation({
    mutationFn: (id: string) => api.post(`/recurring/${id}/skip`),
    onSuccess: () => {
      toast.success('Moved to the next date');
      void qc.invalidateQueries({ queryKey: ['recurring'] });
      void qc.invalidateQueries({ queryKey: ['summary'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (count === 0 || !due.data?.length) return null;
  return (
    <Card>
      <CardHeader title="Payments due" subtitle="Recurring costs that should be recorded" />
      <ul className="divide-y divide-line">
        {due.data.slice(0, 5).map((r) => (
          <li key={r.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warn-soft text-warn">
                <BellRing className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block truncate font-medium">{r.title}</span>
                <span className="num block truncate text-sm text-muted">
                  {formatMoney(r.amount, r.currency)} · due {formatDate(r.nextDueOn)}
                  {grantId ? '' : ` · ${r.grantName}`}
                </span>
              </span>
            </div>
            <div className="flex gap-2 sm:justify-end">
              {can('expense.create') && (
                <ButtonLink size="sm" to={`/expenses/new?grantId=${r.grantId}&recurring=${r.id}`}>
                  Record
                </ButtonLink>
              )}
              <Button size="sm" variant="outline" onClick={() => skip.mutate(r.id)} disabled={skip.isPending}>
                Skip
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
