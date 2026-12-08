import type { Executor } from '../db/client';
import { activityLogs } from '../db/schema';
import type { AuthContext } from './context';

export interface ActivityInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  grantId?: string | null;
  summary: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

export async function logActivity(tx: Executor, auth: AuthContext, input: ActivityInput): Promise<void> {
  await tx.insert(activityLogs).values({
    organizationId: auth.organizationId,
    grantId: input.grantId ?? null,
    actorId: auth.userId,
    createdBy: auth.userId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    summary: input.summary.slice(0, 500),
    beforeJson: input.before ?? null,
    afterJson: input.after ?? null,
  });
}

export function diff<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    const next = after[key];
    if (next === undefined) continue;
    if (String(before[key] ?? '') !== String(next ?? '')) {
      b[key] = before[key] ?? null;
      a[key] = next ?? null;
    }
  }
  return Object.keys(a).length ? { before: b, after: a } : null;
}
