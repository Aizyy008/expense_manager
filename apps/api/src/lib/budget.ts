import { sql } from 'drizzle-orm';
import { formatMoney, type BudgetLine, type GrantBudget } from '@grantly/shared';
import type { Executor } from '../db/client';
import type { AuthContext } from './context';
import { add, fixed, gt, sub } from './decimal';
import { notify, usersWithPermission } from './notify';

type Thresholds = { warnPercent: number; criticalPercent: number };

function levelFor(planned: string | null, actual: string, t: Thresholds): { utilization: number | null; level: BudgetLine['level'] } {
  if (planned === null) return { utilization: null, level: 'none' };
  if (Number(planned) === 0) return { utilization: gt(actual, '0') ? 100 : 0, level: gt(actual, '0') ? 'over' : 'ok' };
  const utilization = Math.round((Number(actual) / Number(planned)) * 1000) / 10;
  if (gt(actual, planned)) return { utilization, level: 'over' };
  if (utilization >= t.criticalPercent) return { utilization, level: 'critical' };
  if (utilization >= t.warnPercent) return { utilization, level: 'warning' };
  return { utilization, level: 'ok' };
}

async function thresholds(tx: Executor, organizationId: string): Promise<Thresholds> {
  const [row] = await tx.execute<{ warn: number; critical: number }>(
    sql`select warn_percent as warn, critical_percent as critical from app.organizations where id = ${organizationId}`,
  );
  return { warnPercent: row?.warn ?? 70, criticalPercent: row?.critical ?? 90 };
}

export async function computeBudget(tx: Executor, organizationId: string, grantId: string, currency: string): Promise<GrantBudget> {
  const t = await thresholds(tx, organizationId);
  const rows = await tx.execute<{
    category_id: string;
    category_name: string;
    is_active: boolean;
    planned: string | null;
    actual: string;
    pending: string;
  }>(sql`
    select c.id as category_id, c.name as category_name, c.is_active,
           b.planned_amount::text as planned,
           coalesce(sum(e.amount_reporting) filter (where e.status in ('recorded','approved')), 0)::text as actual,
           coalesce(sum(e.amount_reporting) filter (where e.status = 'submitted'), 0)::text as pending
    from app.categories c
    left join app.budgets b on b.category_id = c.id and b.grant_id = ${grantId}
    left join app.expenses e on e.category_id = c.id and e.grant_id = ${grantId} and e.deleted_at is null
    group by c.id, c.name, c.is_active, c.sort_order, b.planned_amount
    having b.planned_amount is not null or count(e.id) > 0 or c.is_active
    order by (b.planned_amount is null), c.sort_order, c.name
  `);
  const lines: BudgetLine[] = rows.map((r) => {
    const planned = r.planned === null ? null : fixed(r.planned);
    const actual = fixed(r.actual);
    const { utilization, level } = levelFor(planned, actual, t);
    return {
      categoryId: r.category_id,
      categoryName: r.category_name,
      isActive: r.is_active,
      planned,
      actual,
      pending: fixed(r.pending),
      remaining: planned === null ? null : sub(planned, actual),
      utilization,
      level,
    };
  });
  return {
    grantId,
    currency,
    warnPercent: t.warnPercent,
    criticalPercent: t.criticalPercent,
    totalPlanned: add(...lines.filter((l) => l.planned !== null).map((l) => l.planned!)),
    totalActual: add(...lines.map((l) => l.actual)),
    unbudgetedActual: add(...lines.filter((l) => l.planned === null).map((l) => l.actual)),
    lines,
  };
}

export async function alertBudget(
  tx: Executor,
  auth: AuthContext,
  grant: { id: string; name: string; currency: string },
  categoryId: string,
): Promise<void> {
  const budget = await computeBudget(tx, auth.organizationId, grant.id, grant.currency);
  const line = budget.lines.find((l) => l.categoryId === categoryId);
  if (!line || line.planned === null || line.level === 'ok' || line.level === 'none') return;
  const recipients = await usersWithPermission(tx, grant.id, ['budget.manage', 'grant.update']);
  const over = line.level === 'over';
  const message = over
    ? `${line.categoryName} on ${grant.name} is over budget: ${formatMoney(line.actual, grant.currency)} spent of ${formatMoney(line.planned, grant.currency)} planned`
    : `${line.categoryName} on ${grant.name} has used ${line.utilization}% of its budget (${formatMoney(line.actual, grant.currency)} of ${formatMoney(line.planned, grant.currency)})`;
  await notify(tx, {
    organizationId: auth.organizationId,
    userIds: recipients,
    type: over ? 'budget.exceeded' : 'budget.warning',
    message,
    entityType: 'budget',
    entityId: categoryId,
    grantId: grant.id,
    dedupeKey: `budget:${grant.id}:${categoryId}:${line.level}:${line.planned}`,
    createdBy: auth.userId,
  });
}
