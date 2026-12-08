import { Layers } from 'lucide-react';
import { useEffect } from 'react';
import { useGrants } from '@/hooks/queries';
import { useGrantScope } from '@/lib/grant-scope';
import { cn } from './ui';

export function GrantSwitcher({ className }: { className?: string }) {
  const { grantId, setGrantId } = useGrantScope();
  const { data: grants } = useGrants();
  useEffect(() => {
    if (grants && grantId && !grants.some((g) => g.id === grantId)) setGrantId(null);
  }, [grants, grantId, setGrantId]);
  const visible = (grants ?? []).filter((g) => g.status !== 'archived' || g.id === grantId);
  return (
    <label className={cn('relative flex h-11 min-w-0 items-center gap-2 rounded-control border border-line bg-card pr-2 pl-3', className)}>
      <Layers className="h-4 w-4 shrink-0 text-accent" aria-hidden />
      <span className="sr-only">Grant shown</span>
      <select
        value={grantId ?? ''}
        onChange={(e) => setGrantId(e.target.value || null)}
        className="h-full min-w-0 flex-1 cursor-pointer appearance-none truncate bg-transparent pr-6 text-[15px] font-medium text-ink focus:outline-none"
      >
        <option value="">All grants combined</option>
        {visible.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      <svg className="pointer-events-none absolute right-3 h-4 w-4 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path d="m6 9 6 6 6-6" />
      </svg>
    </label>
  );
}
