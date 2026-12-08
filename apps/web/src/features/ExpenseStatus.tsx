import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { EXPENSE_STATUS_LABELS, type Expense, type ExpenseStatus } from '@grantly/shared';
import { Alert, Badge, Button, Field, Modal, Textarea } from '@/components/ui';
import { api, ApiError, errorMessage } from '@/lib/api';

const TONES: Record<ExpenseStatus, 'neutral' | 'accent' | 'warn' | 'danger' | 'success'> = {
  recorded: 'neutral',
  draft: 'neutral',
  submitted: 'warn',
  approved: 'success',
  rejected: 'danger',
};

export function ExpenseStatusBadge({ status, hideRecorded = true }: { status: ExpenseStatus | null; hideRecorded?: boolean }) {
  if (!status || (hideRecorded && status === 'recorded')) return null;
  return <Badge tone={TONES[status]}>{EXPENSE_STATUS_LABELS[status]}</Badge>;
}

type Action = { kind: 'approve' } | { kind: 'reject' } | { kind: 'submit' };

export function ExpenseDecisionModal({
  expense,
  action,
  onClose,
  onDone,
}: {
  expense: Pick<Expense, 'id' | 'title'>;
  action: Action;
  onClose: () => void;
  onDone: (e: Expense) => void;
}) {
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState('');
  const [funds, setFunds] = useState<{ message: string; canOverride: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => {
      if (action.kind === 'submit') return api.post<Expense>(`/expenses/${expense.id}/submit`, { overrideReason: override || null });
      return api.post<Expense>(`/expenses/${expense.id}/review`, {
        decision: action.kind === 'approve' ? 'approved' : 'rejected',
        reason: reason || null,
        overrideReason: override || null,
      });
    },
    onSuccess: (e) => {
      toast.success(
        action.kind === 'approve' ? 'Expense approved' : action.kind === 'reject' ? 'Expense rejected' : e.status === 'submitted' ? 'Sent for approval' : 'Expense recorded',
      );
      onDone(e);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'INSUFFICIENT_FUNDS') {
        setFunds({ message: e.message, canOverride: Boolean(e.details?.canOverride) });
        return;
      }
      if (e instanceof ApiError && e.fields) setError(Object.values(e.fields)[0] ?? e.message);
      else toast.error(errorMessage(e));
    },
  });
  const title = action.kind === 'approve' ? 'Approve this expense?' : action.kind === 'reject' ? 'Reject this expense?' : 'Submit this expense?';
  const needsOverride = funds?.canOverride && override.trim().length < 3;
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            variant={action.kind === 'reject' ? 'danger' : 'primary'}
            loading={mutation.isPending}
            disabled={(action.kind === 'reject' && reason.trim().length < 3) || Boolean(funds && !funds.canOverride) || Boolean(needsOverride)}
            onClick={() => mutation.mutate()}
          >
            {action.kind === 'approve' ? 'Approve' : action.kind === 'reject' ? 'Reject' : 'Submit'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[15px] text-muted">
          {action.kind === 'approve'
            ? `${expense.title} will count against the grant balance.`
            : action.kind === 'reject'
              ? `${expense.title} will not count. The person who recorded it is notified and can fix and resubmit it.`
              : `${expense.title} will be sent on. If the grant needs approval it waits for a reviewer.`}
        </p>
        {action.kind === 'reject' && (
          <Field label="Reason" required error={error ?? undefined} hint="Shown to the person who recorded it">
            {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus />}
          </Field>
        )}
        {funds && (
          <Alert tone="danger" title="Not enough funds">
            {funds.message}
          </Alert>
        )}
        {funds?.canOverride && (
          <Field label="Reason for overriding the balance" required>
            {(id) => <Textarea id={id} rows={2} value={override} onChange={(e) => setOverride(e.target.value)} maxLength={500} />}
          </Field>
        )}
      </div>
    </Modal>
  );
}
