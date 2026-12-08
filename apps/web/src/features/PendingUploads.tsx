import { CloudOff, Loader2, RotateCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, CardHeader, ConfirmDialog } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { formatMoney, relativeTime } from '@/lib/format';
import { removeQueued, retryQueued, useQueuedExpenses, type QueuedExpense } from '@/lib/offline-queue';

export function PendingUploads() {
  const { me } = useAuth();
  const items = useQueuedExpenses(me?.id);
  const [discard, setDiscard] = useState<QueuedExpense | null>(null);
  if (!me || !items.length) return null;
  return (
    <Card>
      <CardHeader
        title="Saved on this device"
        subtitle="These expenses upload automatically when the connection is back. Keep this browser until they finish."
      />
      <ul className="divide-y divide-line">
        {items.map((i) => (
          <li key={i.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warn-soft text-warn">
                {i.state === 'uploading' ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <CloudOff className="h-5 w-5" aria-hidden />}
              </span>
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-medium">{i.summary.title}</span>
                  <Badge tone={i.state === 'failed' ? 'danger' : 'warn'}>{i.state === 'failed' ? 'Needs attention' : i.state === 'uploading' ? 'Uploading' : 'Pending upload'}</Badge>
                </span>
                <span className="num block truncate text-sm text-muted">
                  {formatMoney(i.summary.amount, i.summary.currency)} · {i.summary.grantName} · {i.files.length} receipt{i.files.length === 1 ? '' : 's'} · {relativeTime(i.createdAt)}
                </span>
                {i.error && <span className="block text-sm text-danger">{i.error}</span>}
              </span>
            </div>
            <div className="flex gap-2 sm:justify-end">
              <Button size="sm" variant="outline" icon={<RotateCw className="h-4 w-4" aria-hidden />} disabled={i.state === 'uploading'} onClick={() => void retryQueued(i.id, me.id)}>
                Retry
              </Button>
              <Button size="icon" variant="ghost" className="text-muted hover:text-danger" aria-label={`Discard ${i.summary.title}`} disabled={i.state === 'uploading'} onClick={() => setDiscard(i)}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={discard !== null}
        onClose={() => setDiscard(null)}
        onConfirm={() => {
          if (discard) void removeQueued(discard.id);
          setDiscard(null);
        }}
        title="Discard this expense?"
        body="It was never uploaded, so it will be lost from this device."
        confirmLabel="Discard"
      />
    </Card>
  );
}
