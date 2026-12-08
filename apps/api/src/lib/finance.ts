import { sql, type SQL } from 'drizzle-orm';
import type { CategoryTotal, MemberHolding, Totals } from '@grantly/shared';
import type { Executor } from '../db/client';
import { add, fixed, ratio, sub } from './decimal';

export const COUNTED_EXPENSE = sql`e.deleted_at is null and e.status in ('recorded', 'approved')`;

export type GrantFigures = {
  grantId: string;
  currency: string;
  approved: string;
  received: string;
  spent: string;
  transferred: string;
};

export function toTotals(f: { approved: string; received: string; spent: string; transferred: string }): Totals {
  const unreceived = sub(f.approved, f.received);
  return {
    approved: fixed(f.approved),
    received: fixed(f.received),
    spent: fixed(f.spent),
    transferred: fixed(f.transferred),
    remaining: sub(f.received, f.spent),
    unreceived: Number(unreceived) > 0 ? unreceived : '0.00',
    utilization: ratio(f.spent, f.approved),
  };
}

export async function grantFigures(tx: Executor, grantCondition: SQL): Promise<GrantFigures[]> {
  const rows = await tx.execute<GrantFigures>(sql`
    select g.id as "grantId", g.currency,
           g.approved_amount::text as approved,
           coalesce(f.total, 0)::text as received,
           coalesce(x.total, 0)::text as spent,
           coalesce(t.total, 0)::text as transferred
    from app.grants g
    left join (
      select grant_id, sum(amount_reporting) as total from app.grant_funding
      where deleted_at is null group by grant_id
    ) f on f.grant_id = g.id
    left join (
      select e.grant_id, sum(e.amount_reporting) as total from app.expenses e
      where ${COUNTED_EXPENSE} group by e.grant_id
    ) x on x.grant_id = g.id
    left join (
      select grant_id, sum(amount_reporting) as total from app.transfers
      where deleted_at is null group by grant_id
    ) t on t.grant_id = g.id
    where ${grantCondition}
  `);
  return [...rows];
}

export function totalsByCurrency(figures: GrantFigures[]): { currency: string; totals: Totals }[] {
  const groups = new Map<string, GrantFigures[]>();
  for (const f of figures) groups.set(f.currency, [...(groups.get(f.currency) ?? []), f]);
  return [...groups.entries()]
    .map(([currency, list]) => ({
      currency,
      totals: toTotals({
        approved: add(...list.map((l) => l.approved)),
        received: add(...list.map((l) => l.received)),
        spent: add(...list.map((l) => l.spent)),
        transferred: add(...list.map((l) => l.transferred)),
      }),
    }))
    .sort((a, b) => Number(b.totals.approved) - Number(a.totals.approved));
}

export async function availableFunds(tx: Executor, grantId: string, excludeExpenseId?: string): Promise<string> {
  const exclude = excludeExpenseId ? sql`and e.id <> ${excludeExpenseId}` : sql``;
  const [row] = await tx.execute<{ available: string }>(sql`
    select (
      coalesce((select sum(amount_reporting) from app.grant_funding where grant_id = ${grantId} and deleted_at is null), 0)
      - coalesce((select sum(e.amount_reporting) from app.expenses e where e.grant_id = ${grantId} and ${COUNTED_EXPENSE} ${exclude}), 0)
    )::text as available
  `);
  return fixed(row?.available ?? '0');
}

export async function categoryTotals(tx: Executor, grantCondition: SQL): Promise<(CategoryTotal & { currency: string })[]> {
  const rows = await tx.execute<CategoryTotal & { currency: string } & Record<string, unknown>>(sql`
    select g.currency, c.id as "categoryId", c.name, sum(e.amount_reporting)::text as amount, count(*)::int as count
    from app.expenses e
    join app.grants g on g.id = e.grant_id
    join app.categories c on c.id = e.category_id
    where ${COUNTED_EXPENSE} and ${grantCondition}
    group by g.currency, c.id, c.name
    order by sum(e.amount_reporting) desc
  `);
  return rows.map((r) => ({ ...r, amount: fixed(r.amount) }));
}

export async function memberHoldings(tx: Executor, grantCondition: SQL): Promise<(MemberHolding & { currency: string })[]> {
  const rows = await tx.execute<MemberHolding & { currency: string } & Record<string, unknown>>(sql`
    with sent as (
      select tr.grant_id, tr.recipient_user_id as user_id, sum(tr.amount_reporting) as amount
      from app.transfers tr
      where tr.deleted_at is null and tr.recipient_user_id is not null
      group by tr.grant_id, tr.recipient_user_id
    ),
    spent as (
      select e.grant_id, e.paid_by as user_id, sum(e.amount_reporting) as amount
      from app.expenses e
      where ${COUNTED_EXPENSE}
      group by e.grant_id, e.paid_by
    )
    select g.currency, s.user_id as "userId", u.name,
           sum(s.amount)::text as transferred,
           coalesce(sum(p.amount), 0)::text as spent,
           (sum(s.amount) - coalesce(sum(p.amount), 0))::text as held
    from sent s
    join app.grants g on g.id = s.grant_id
    join app.users u on u.id = s.user_id
    left join spent p on p.grant_id = s.grant_id and p.user_id = s.user_id
    where ${grantCondition}
    group by g.currency, s.user_id, u.name
    order by u.name
  `);
  return rows.map((r) => ({ ...r, transferred: fixed(r.transferred), spent: fixed(r.spent), held: fixed(r.held) }));
}

export async function missingReceiptCount(tx: Executor, grantCondition: SQL): Promise<number> {
  const [row] = await tx.execute<{ count: number }>(sql`
    select count(*)::int as count
    from app.expenses e join app.grants g on g.id = e.grant_id
    where e.deleted_at is null and ${grantCondition}
      and not exists (select 1 from app.expense_attachments a where a.expense_id = e.id and a.deleted_at is null)
  `);
  return row?.count ?? 0;
}
