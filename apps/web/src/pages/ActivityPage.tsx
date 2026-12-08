import { History } from 'lucide-react';
import { useState } from 'react';
import { ActivityTimeline } from '@/features/ActivityTimeline';
import { Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/ui';
import { useActivity } from '@/hooks/queries';
import { useAuth } from '@/lib/auth';
import { useGrantScope } from '@/lib/grant-scope';

export function ActivityPage() {
  const { can } = useAuth();
  const { grantId } = useGrantScope();
  const [page, setPage] = useState(1);
  const activity = useActivity({ grantId: grantId ?? undefined, page, pageSize: 30 }, can('activity.view'));
  if (!can('activity.view')) return <Card><EmptyState title="You cannot view the activity history" /></Card>;
  const total = activity.data ? Math.ceil(activity.data.total / activity.data.pageSize) : 1;
  return (
    <>
      <PageHeader title="Activity history" subtitle="Who changed what and when. Entries can never be edited or removed." />
      <Card className="p-4 sm:p-6">
        {activity.isLoading ? (
          <LoadingBlock rows={6} />
        ) : activity.isError ? (
          <ErrorState error={activity.error} onRetry={() => activity.refetch()} />
        ) : activity.data?.items.length ? (
          <ActivityTimeline items={activity.data.items} />
        ) : (
          <EmptyState icon={<History className="h-5 w-5" aria-hidden />} title="No activity yet" />
        )}
        {total > 1 && (
          <div className="mt-6 flex items-center justify-between border-t border-line pt-4">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Newer</Button>
            <span className="num text-sm text-muted">Page {page} of {total}</span>
            <Button variant="outline" size="sm" disabled={page >= total} onClick={() => setPage((p) => p + 1)}>Older</Button>
          </div>
        )}
      </Card>
    </>
  );
}
