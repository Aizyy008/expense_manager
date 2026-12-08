import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bell, BellRing, CheckCircle2, ClipboardCheck, FileDown, PiggyBank, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { NotificationItem, NotificationType } from '@grantly/shared';
import { Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, cn } from '@/components/ui';
import { keys, useNotifications } from '@/hooks/queries';
import { api, errorMessage } from '@/lib/api';
import { relativeTime } from '@/lib/format';

const ICONS: Record<NotificationType, { icon: ReactNode; tone: string }> = {
  'expense.submitted': { icon: <ClipboardCheck className="h-5 w-5" aria-hidden />, tone: 'bg-accent-soft text-accent' },
  'expense.approved': { icon: <CheckCircle2 className="h-5 w-5" aria-hidden />, tone: 'bg-success-soft text-success' },
  'expense.rejected': { icon: <XCircle className="h-5 w-5" aria-hidden />, tone: 'bg-danger-soft text-danger' },
  'budget.warning': { icon: <PiggyBank className="h-5 w-5" aria-hidden />, tone: 'bg-warn-soft text-warn' },
  'budget.exceeded': { icon: <AlertTriangle className="h-5 w-5" aria-hidden />, tone: 'bg-danger-soft text-danger' },
  'recurring.due': { icon: <BellRing className="h-5 w-5" aria-hidden />, tone: 'bg-warn-soft text-warn' },
  'report.ready': { icon: <FileDown className="h-5 w-5" aria-hidden />, tone: 'bg-success-soft text-success' },
  'report.failed': { icon: <AlertTriangle className="h-5 w-5" aria-hidden />, tone: 'bg-danger-soft text-danger' },
};

export function notificationHref(n: NotificationItem): string | null {
  if (n.entityType === 'expense' && n.entityId) return `/expenses/${n.entityId}`;
  if (n.entityType === 'budget' && n.grantId) return `/grants/${n.grantId}?tab=budget`;
  if (n.entityType === 'recurring' && n.grantId) return `/grants/${n.grantId}?tab=recurring`;
  if (n.entityType === 'report') return '/reports';
  return null;
}

export function NotificationsPage() {
  const list = useNotifications();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const markAll = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.notifications }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const open = async (n: NotificationItem) => {
    if (!n.readAt) {
      await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
      void qc.invalidateQueries({ queryKey: keys.notifications });
    }
    const href = notificationHref(n);
    if (href) navigate(href);
  };
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Notifications"
        actions={
          list.data && list.data.unread > 0 && (
            <Button variant="outline" onClick={() => markAll.mutate()} loading={markAll.isPending}>
              Mark all as read
            </Button>
          )
        }
      />
      <Card>
        {list.isLoading ? (
          <LoadingBlock rows={4} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.items.length ? (
          <EmptyState icon={<Bell className="h-5 w-5" aria-hidden />} title="You are all caught up" body="Approvals, budget alerts, payment reminders and finished reports appear here." />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.items.map((n) => {
              const meta = ICONS[n.type] ?? ICONS['report.ready'];
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => void open(n)}
                    className={cn('flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-page sm:px-5', !n.readAt && 'bg-accent-soft/40')}
                  >
                    <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full', meta.tone)}>{meta.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-[15px] break-words', n.readAt ? 'text-muted' : 'font-medium text-ink')}>{n.message}</span>
                      <span className="block text-xs text-muted">{relativeTime(n.createdAt)}</span>
                    </span>
                    {!n.readAt && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
