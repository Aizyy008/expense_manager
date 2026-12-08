import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import type { Expense } from '@grantly/shared';
import { ActivityTimeline } from '@/features/ActivityTimeline';
import { ExpenseEditModal } from '@/features/ExpenseEditModal';
import { ReceiptPicker, type PickedFile } from '@/features/ReceiptPicker';
import { ReceiptViewer, Thumb } from '@/features/ReceiptViewer';
import { Alert, Badge, Button, Card, CardHeader, ConfirmDialog, ErrorState, LoadingBlock, PageHeader } from '@/components/ui';
import { useActivity, useExpense } from '@/hooks/queries';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { expenseCode, formatDate, formatDateTime, formatMoney } from '@/lib/format';
import { invalidateFinancial } from '@/lib/invalidate';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-[15px] break-words text-ink sm:text-right">{children}</dd>
    </div>
  );
}

export function ExpenseDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { me, can } = useAuth();
  const expense = useExpense(id);
  const history = useActivity({ entityId: id, pageSize: 50 }, Boolean(id));
  const [viewer, setViewer] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newFiles, setNewFiles] = useState<PickedFile[]>([]);

  const refresh = (data?: Expense) => {
    if (data) qc.setQueryData(['expense', id], data);
    invalidateFinancial(qc);
  };

  const del = useMutation({
    mutationFn: () => api.del(`/expenses/${id}`),
    onSuccess: () => {
      toast.success('Expense deleted. An admin can restore it.');
      refresh();
      setConfirmDelete(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const restore = useMutation({
    mutationFn: () => api.post<Expense>(`/expenses/${id}/restore`),
    onSuccess: (d) => {
      toast.success('Expense restored');
      refresh(d);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const removeReceipt = useMutation({
    mutationFn: (attId: string) => api.del<Expense>(`/attachments/${attId}`),
    onSuccess: (d) => {
      toast.success('Receipt removed');
      refresh(d);
      setRemoveId(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      for (const f of newFiles) fd.append('receipts', f.file, f.file.name);
      return api.form<Expense>(`/expenses/${id}/attachments`, fd);
    },
    onSuccess: (d) => {
      toast.success('Receipts added');
      refresh(d);
      setNewFiles([]);
      setAdding(false);
    },
    onError: (e) => toast.error(`${errorMessage(e)} Your files are still selected, so you can try again.`),
  });

  if (expense.isLoading) return <Card><LoadingBlock rows={6} /></Card>;
  if (expense.isError || !expense.data) return <Card><ErrorState error={expense.error} onRetry={() => expense.refetch()} /></Card>;
  const e = expense.data;
  const own = e.createdBy === me?.id || e.paidBy === me?.id;
  const canEdit = !e.deletedAt && (can('expense.editAny') || (can('expense.editOwn') && own));
  const canDelete = !e.deletedAt && (can('expense.deleteAny') || (can('expense.deleteOwn') && own));

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        back={
          <button type="button" onClick={() => navigate(-1)} className="mb-2 inline-flex h-9 items-center gap-1 text-sm font-medium text-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back
          </button>
        }
        title={e.title}
        subtitle={`${expenseCode(e.id)} · ${e.grantName}`}
        actions={
          <>
            {canEdit && (
              <Button variant="outline" icon={<Pencil className="h-4 w-4" aria-hidden />} onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            {canDelete && (
              <Button variant="outline" icon={<Trash2 className="h-4 w-4" aria-hidden />} onClick={() => setConfirmDelete(true)} className="text-danger">
                Delete
              </Button>
            )}
            {e.deletedAt && can('expense.restore') && (
              <Button icon={<RotateCcw className="h-4 w-4" aria-hidden />} onClick={() => restore.mutate()} loading={restore.isPending}>
                Restore
              </Button>
            )}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {e.deletedAt && (
          <Alert tone="danger" title="This expense was deleted">
            Deleted by {e.deletedByName} on {formatDateTime(e.deletedAt)}. It is excluded from totals but kept for the audit history.
          </Alert>
        )}
        <Card className="p-5 sm:p-6">
          <p className="num text-[32px] font-semibold tracking-tight">{formatMoney(e.amount, e.currency)}</p>
          {e.currency !== e.reportingCurrency && (
            <p className="num text-sm text-muted">
              {formatMoney(e.amountReporting, e.reportingCurrency)} at 1 {e.reportingCurrency} = {Number(e.exchangeRate)} {e.currency}
            </p>
          )}
          <dl className="mt-4 divide-y divide-line border-t border-line">
            <Row label="Grant">
              <Link to={`/grants/${e.grantId}`} className="font-medium text-accent hover:underline">
                {e.grantName}
              </Link>
            </Row>
            <Row label="Category">{e.categoryName}</Row>
            <Row label="Date">{formatDate(e.spentOn, 'long')}</Row>
            <Row label="Paid by">{e.paidByName}</Row>
            {e.paymentMethodName && <Row label="Payment method">{e.paymentMethodName}</Row>}
            {e.description && <Row label="Notes">{e.description}</Row>}
            {e.overrideReason && (
              <Row label="Funds override">
                <Badge tone="warn">{e.overrideReason}</Badge>
              </Row>
            )}
            <Row label="Recorded by">
              {e.createdByName} · {formatDateTime(e.createdAt)}
            </Row>
            {e.updatedByName && <Row label="Last edited by">{e.updatedByName} · {formatDateTime(e.updatedAt)}</Row>}
          </dl>
        </Card>

        <Card>
          <CardHeader
            title="Receipts"
            subtitle={e.attachments.length ? `${e.attachments.length} file${e.attachments.length > 1 ? 's' : ''}` : undefined}
            action={
              canEdit &&
              !adding && (
                <Button variant="secondary" size="sm" icon={<Upload className="h-4 w-4" aria-hidden />} onClick={() => setAdding(true)}>
                  Add receipts
                </Button>
              )
            }
          />
          <div className="p-4 sm:p-5">
            {e.attachments.length === 0 && !adding && (
              <Alert tone="warn" title="Receipt not attached">
                This expense is flagged as missing documentation.
              </Alert>
            )}
            {e.attachments.length > 0 && (
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {e.attachments.map((a, i) => (
                  <li key={a.id}>
                    <Thumb item={a} onOpen={() => setViewer(i)} onRemove={canEdit ? () => setRemoveId(a.id) : undefined} />
                  </li>
                ))}
              </ul>
            )}
            {adding && (
              <div className="mt-4 flex flex-col gap-3">
                <ReceiptPicker files={newFiles} onChange={setNewFiles} max={10 - e.attachments.length} label="New receipts" maxEdge={me?.organization.imageMaxEdge} quality={(me?.organization.imageQuality ?? 75) / 100} />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => { setAdding(false); setNewFiles([]); }}>
                    Cancel
                  </Button>
                  <Button onClick={() => upload.mutate()} disabled={!newFiles.length} loading={upload.isPending}>
                    Upload {newFiles.length || ''} file{newFiles.length === 1 ? '' : 's'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="History" />
          <div className="p-4 sm:p-5">
            {history.isLoading ? <LoadingBlock rows={2} /> : history.data?.items.length ? <ActivityTimeline items={history.data.items} /> : <p className="text-sm text-muted">No history yet.</p>}
          </div>
        </Card>
      </div>

      {viewer !== null && <ReceiptViewer items={e.attachments} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
      {editing && <ExpenseEditModal expense={e} onClose={() => setEditing(false)} onSaved={(d) => { refresh(d); setEditing(false); }} />}
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => del.mutate()}
        loading={del.isPending}
        title="Delete this expense?"
        body="It will be removed from totals and reports. The record and its receipts are kept for the audit history and an admin can restore it."
        confirmLabel="Delete expense"
      />
      <ConfirmDialog
        open={removeId !== null}
        onClose={() => setRemoveId(null)}
        onConfirm={() => removeId && removeReceipt.mutate(removeId)}
        loading={removeReceipt.isPending}
        title="Remove this receipt?"
        body="The file is kept for the audit history but will no longer appear on the expense or in reports."
        confirmLabel="Remove receipt"
      />
    </div>
  );
}
