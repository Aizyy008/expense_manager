import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Paperclip, RotateCcw, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { ReceiptViewer } from '@/features/ReceiptViewer';
import { Alert, Button, Card, ConfirmDialog, ErrorState, LoadingBlock, PageHeader } from '@/components/ui';
import { useTransfer } from '@/hooks/queries';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatDateTime, formatMoney } from '@/lib/format';
import { invalidateFinancial } from '@/lib/invalidate';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:justify-between sm:gap-4">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-[15px] break-words sm:text-right">{children}</dd>
    </div>
  );
}

export function TransferDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const transfer = useTransfer(id);
  const [confirm, setConfirm] = useState(false);
  const [viewer, setViewer] = useState(false);
  const del = useMutation({
    mutationFn: () => api.del(`/transfers/${id}`),
    onSuccess: () => { toast.success('Transfer deleted'); invalidateFinancial(qc); setConfirm(false); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const restore = useMutation({
    mutationFn: () => api.post(`/transfers/${id}/restore`),
    onSuccess: () => { toast.success('Transfer restored'); invalidateFinancial(qc); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (transfer.isLoading) return <Card><LoadingBlock rows={5} /></Card>;
  if (transfer.isError || !transfer.data) return <Card><ErrorState error={transfer.error} onRetry={() => transfer.refetch()} /></Card>;
  const t = transfer.data;
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        back={<button type="button" onClick={() => navigate(-1)} className="mb-2 inline-flex h-9 items-center gap-1 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" aria-hidden /> Back</button>}
        title={`Transfer to ${t.recipientName}`}
        subtitle={t.grantName}
        actions={
          <>
            {!t.deletedAt && can('transfer.delete') && <Button variant="outline" className="text-danger" icon={<Trash2 className="h-4 w-4" aria-hidden />} onClick={() => setConfirm(true)}>Delete</Button>}
            {t.deletedAt && can('expense.restore') && <Button icon={<RotateCcw className="h-4 w-4" aria-hidden />} onClick={() => restore.mutate()} loading={restore.isPending}>Restore</Button>}
          </>
        }
      />
      {t.deletedAt && <div className="mb-4"><Alert tone="danger" title="This transfer was deleted">It is excluded from totals and kept for the audit history.</Alert></div>}
      <Card className="p-5 sm:p-6">
        <p className="num text-[32px] font-semibold tracking-tight">{formatMoney(t.amount, t.currency)}</p>
        {t.currency !== t.reportingCurrency && <p className="num text-sm text-muted">{formatMoney(t.amountReporting, t.reportingCurrency)} at 1 {t.reportingCurrency} = {Number(t.exchangeRate)} {t.currency}</p>}
        <dl className="mt-4 divide-y divide-line border-t border-line">
          <Row label="Grant"><Link to={`/grants/${t.grantId}`} className="font-medium text-accent hover:underline">{t.grantName}</Link></Row>
          <Row label="Recipient">{t.recipientName}</Row>
          <Row label="Purpose">{t.purpose}</Row>
          <Row label="Date sent">{formatDate(t.sentOn, 'long')}</Row>
          {t.paymentMethodName && <Row label="Method">{t.paymentMethodName}</Row>}
          {t.reference && <Row label="Reference">{t.reference}</Row>}
          <Row label="Recorded by">{t.createdByName} · {formatDateTime(t.createdAt)}</Row>
          {t.proofFileId && (
            <Row label="Proof">
              <Button variant="secondary" size="sm" icon={<Paperclip className="h-4 w-4" aria-hidden />} onClick={() => setViewer(true)}>View proof</Button>
            </Row>
          )}
        </dl>
      </Card>
      {viewer && t.proofFileId && <ReceiptViewer kind="files" items={[{ id: t.proofFileId, fileName: 'Proof of transfer', mimeType: 'image/jpeg' }]} index={0} onIndex={() => undefined} onClose={() => setViewer(false)} />}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => del.mutate()} loading={del.isPending} title="Delete this transfer?" body="Holdings and transferred totals will update. The record is kept for the audit history." confirmLabel="Delete transfer" />
    </div>
  );
}
