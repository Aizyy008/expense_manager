import { useEffect } from 'react';
import type { GrantListItem } from '@grantly/shared';
import { Field, Select } from '@/components/ui';
import { useGrantScope } from '@/lib/grant-scope';

export function useDefaultGrant(grants: GrantListItem[] | undefined, fromQuery: string | null, value: string, set: (v: string) => void) {
  const scope = useGrantScope();
  useEffect(() => {
    if (value || !grants?.length) return;
    const active = grants.filter((g) => g.status === 'active');
    const pick =
      [fromQuery, scope.grantId].find((c) => c && grants.some((g) => g.id === c)) ??
      (grants.length === 1 ? grants[0]!.id : active.length === 1 ? active[0]!.id : '');
    if (pick) set(pick);
  }, [grants, fromQuery, scope.grantId, value, set]);
}

export function GrantPicker({ grants, value, onChange, error }: { grants: GrantListItem[]; value: string; onChange: (v: string) => void; error?: string }) {
  const g = grants.find((x) => x.id === value);
  return (
    <Field label="Grant" required error={error} hint={g ? `Reports in ${g.currency}` : undefined}>
      {(id, d) => (
        <Select id={id} aria-describedby={d} value={value} onChange={(e) => onChange(e.target.value)} invalid={!!error} className="font-medium">
          <option value="">Choose a grant</option>
          {grants.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}
