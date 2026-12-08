import { sql, type SQL } from 'drizzle-orm';
import type { CategoryTotal, LocalTotals, MemberHolding, Totals } from '@grantly/shared';
import type { Executor } from '../db/client';
import { add, fixed, ratio, sub } from './decimal';

export const COUNTED_EXPENSE = sql`e.deleted_at is null and e.status in ('recorded', 'approved')`;

export type GrantFigures = {
  grantId: string;
  currency: string;
  spendingCurrency?: string;
  approved: string;
  received: string;
  spent: string;
  transferred: string;
  /** Per kind: amounts recorded in the spending currency, and the reporting value of everything else. */
  receivedNative?: string;
  receivedNativeReporting?: string;
  receivedOther?: string;
  spentNative?: string;
  spentOther?: string;
  transferredNative?: string;
  transferredOther?: string;
};

type FigureInput = Pick<GrantFigures, 'approved' | 'received' | 'spent' | 'transferred'> & Partial<GrantFigures>;

/**
 * Money actually received and spent in the grant's spending currency, for grants where some funds arrived in it.
 * Everything recorded in another currency is left in reporting terms, for the app to show at the latest market rate.
 */
function localTotals(f: FigureInput): LocalTotals | null {
  if (!f.spendingCurrency || f.spendingCurrency === f.currency) return null;
  if (!Number(f.receivedNative ?? 0)) return null;
  return {
    currency: f.spendingCurrency,
    received: fixed(f.receivedNative),
    spent: fixed(f.spentNative),
    transferred: fixed(f.transferredNative),
    receivedReporting: fixed(f.receivedNativeReporting),
    receivedOther: fixed(f.receivedOther),
    spentOther: fixed(f.spentOther),
    transferredOther: fixed(f.transferredOther),
  };
}

export function toTotals(f: FigureInput): Totals {
  const unreceived = sub(f.approved, f.received);
  return {
    approved: fixed(f.approved),
    received: fixed(f.received),
    spent: fixed(f.spent),
    transferred: fixed(f.transferred),
    remaining: sub(f.received, f.spent),
    unreceived: Number(unreceived) > 0 ? unreceived : '0.00',
    utilization: ratio(f.spent, f.approved),
    local: localTotals(f),
  };
}

export async function grantFigures(tx: Executor, grantCondition: SQL): Promise<GrantFigures[]> {
  const rows = await tx.execute<GrantFigures>(sql`
    select g.id as "grantId", g.currency, g.spending_currency as "spendingCurrency",
           g.approved_amount::text as approved,
           coalesce(f.total, 0)::text as received,
           coalesce(x.total, 0)::text as spent,
           coalesce(t.total, 0)::text as transferred,
           coalesce(f.native, 0)::text as "receivedNative",
           coalesce(f.native_reporting, 0)::text as "receivedNativeReporting",
           coalesce(f.other, 0)::text as "receivedOther",
           coalesce(x.native, 0)::text as "spentNative",
           coalesce(x.other, 0)::text as "spentOther",
           coalesce(t.native, 0)::text as "transferredNative",
           coalesce(t.other, 0)::text as "transferredOther"
    from app.grants g
    left join (
      select r.grant_id, sum(r.amount_reporting) as total,
             sum(r.amount) filter (where r.currency = gg.spending_currency) as native,
             sum(r.amount_reporting) filter (where r.currency = gg.spending_currency) as native_reporting,
             sum(r.amount_reporting) filter (where r.currency <> gg.spending_currency) as other
      from app.grant_funding r join app.grants gg on gg.id = r.grant_id
      where r.deleted_at is null group by r.grant_id
    ) f on f.grant_id = g.id
    left join (
      select e.grant_id, sum(e.amount_reporting) as total,
             sum(e.amount) filter (where e.currency = gg.spending_currency) as native,
             sum(e.amount_reporting) filter (where e.currency <> gg.spending_currency) as other
      from app.expenses e join app.grants gg on gg.id = e.grant_id
      where ${COUNTED_EXPENSE} group by e.grant_id
    ) x on x.grant_id = g.id
    left join (
      select r.grant_id, sum(r.amount_reporting) as total,
             sum(r.amount) filter (where r.currency = gg.spending_currency) as native,
             sum(r.amount_reporting) filter (where r.currency <> gg.spending_currency) as other
      from app.transfers r join app.grants gg on gg.id = r.grant_id
      where r.deleted_at is null group by r.grant_id
    ) t on t.grant_id = g.id
    where ${grantCondition}
  `);
  return [...rows];
}

export function totalsByCurrency(figures: GrantFigures[]): { currency: string; totals: Totals }[] {
  const groups = new Map<string, GrantFigures[]>();
  for (const f of figures) groups.set(f.currency, [...(groups.get(f.currency) ?? []), f]);
  return [...groups.entries()]
    .map(([currency, list]) => {
      const totals = toTotals({
        approved: add(...list.map((l) => l.approved)),
        received: add(...list.map((l) => l.received)),
        spent: add(...list.map((l) => l.spent)),
        transferred: add(...list.map((l) => l.transferred)),
      });
      return { currency, totals: { ...totals, local: combineLocal(list) } };
    })
    .sort((a, b) => Number(b.totals.approved) - Number(a.totals.approved));
}

/** Adds up each grant's spending-currency figures, when every grant has them in the same currency. */
function combineLocal(list: GrantFigures[]): LocalTotals | null {
  const locals = list.map((l) => toTotals(l).local);
  const first = locals[0];
  if (!first || locals.some((l) => !l || l.currency !== first.currency)) return null;
  const all = locals as LocalTotals[];
  const sum = (k: Exclude<keyof LocalTotals, 'currency'>) => add(...all.map((l) => l[k]));
  return {
    currency: first.currency,
    received: sum('received'),
    spent: sum('spent'),
    transferred: sum('transferred'),
    receivedReporting: sum('receivedReporting'),
    receivedOther: sum('receivedOther'),
    spentOther: sum('spentOther'),
    transferredOther: sum('transferredOther'),
  };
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
