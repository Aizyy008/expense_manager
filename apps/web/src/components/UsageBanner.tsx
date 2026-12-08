import { Link } from 'react-router';
import { useUsage } from '@/hooks/queries';
import { useAuth } from '@/lib/auth';
import { Alert } from './ui';

export function UsageBanner() {
  const { can } = useAuth();
  const { data } = useUsage();
  if (!data || data.level === 'ok') return null;
  const pct = Math.round(Math.max(data.storage.ratio, data.database.ratio) * 100);
  if (data.level === 'full') {
    return (
      <div className="mb-4">
        <Alert tone="danger" title="Free storage is full">
          New receipt uploads are paused so no data is lost. All records stay readable.{' '}
          {can('settings.manage') && (
            <Link to="/settings" className="font-medium underline">
              Review usage
            </Link>
          )}
        </Alert>
      </div>
    );
  }
  if (!can('settings.manage')) return null;
  return (
    <div className="mb-4">
      <Alert tone={data.level === 'critical' ? 'danger' : 'warn'} title={`Free plan usage is at ${pct}%`}>
        <Link to="/settings" className="font-medium underline">
          Review storage and database usage
        </Link>
      </Alert>
    </div>
  );
}
