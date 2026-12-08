import type { QueryClient } from '@tanstack/react-query';
import { financialKeys } from '@/hooks/queries';

export function invalidateFinancial(qc: QueryClient) {
  for (const key of financialKeys) void qc.invalidateQueries({ queryKey: key });
}
