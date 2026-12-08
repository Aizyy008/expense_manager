import { sql, type SQL } from 'drizzle-orm';
import type { Paged, TransactionQuery, TransactionRow } from '@grantly/shared';
import type { Executor } from '../db/client';
import { grantVisibleSql } from './access';
import type { AuthContext } from './context';
import { fixed } from './decimal';
import { dateOnly, iso, isoOrNull } from './time';

const UNION = sql`
  select 'expense'::text as type, e.id, e.grant_id, g.name as grant_name, e.title,
         e.category_id, c.name as category_name, e.amount, e.currency, e.amount_reporting,
         g.currency as reporting_currency, e.spent_on as date, pu.name as person_name, e.paid_by as person_id,
         cu.name as created_by_name,
         (select count(*) from app.expense_attachments a where a.expense_id = e.id and a.deleted_at is null)::int as receipt_count,
         e.deleted_at, e.created_at, coalesce(e.description, '') as search_extra,
         e.status, e.created_by as creator_id
  from app.expenses e
  join app.grants g on g.id = e.grant_id
  join app.categories c on c.id = e.category_id
  join app.users pu on pu.id = e.paid_by
  join app.users cu on cu.id = e.created_by
  union all
  select 'funding'::text, f.id, f.grant_id, g.name,
         'Funds received' || coalesce(' · ' || f.reference, ''),
         null::uuid, null::text, f.amount, f.currency, f.amount_reporting, g.currency, f.received_on,
         f.receiving_account, f.created_by, cu.name,
         case when f.proof_file_id is null then 0 else 1 end,
         f.deleted_at, f.created_at, coalesce(f.notes, ''), null::text, f.created_by
  from app.grant_funding f
  join app.grants g on g.id = f.grant_id
  join app.users cu on cu.id = f.created_by
  union all
  select 'transfer'::text, t.id, t.grant_id, g.name,
         'Transfer to ' || coalesce(ru.name, t.recipient_name),
         null::uuid, null::text, t.amount, t.currency, t.amount_reporting, g.currency, t.sent_on,
         coalesce(ru.name, t.recipient_name), t.recipient_user_id, cu.name,
         case when t.proof_file_id is null then 0 else 1 end,
         t.deleted_at, t.created_at, t.purpose || ' ' || coalesce(t.reference, ''), null::text, t.created_by
  from app.transfers t
  join app.grants g on g.id = t.grant_id
  left join app.users ru on ru.id = t.recipient_user_id
  join app.users cu on cu.id = t.created_by
`;

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

export async function queryTransactions(
  tx: Executor,
  auth: AuthContext,
  query: TransactionQuery,
  options: { includeDeleted: boolean },
): Promise<Paged<TransactionRow>> {
  const conditions: SQL[] = [grantVisibleSql(auth, sql`x.grant_id`), sql`(x.status is distinct from 'draft' or x.creator_id = ${auth.userId})`];
  conditions.push(options.includeDeleted && query.deleted ? sql`x.deleted_at is not null` : sql`x.deleted_at is null`);
  if (query.grantId) conditions.push(sql`x.grant_id = ${query.grantId}`);
  if (query.type) conditions.push(sql`x.type = ${query.type}`);
  if (query.categoryId) conditions.push(sql`x.category_id = ${query.categoryId}`);
  if (query.memberId) conditions.push(sql`x.person_id = ${query.memberId}`);
  if (query.from) conditions.push(sql`x.date >= ${query.from}::date`);
  if (query.to) conditions.push(sql`x.date <= ${query.to}::date`);
  if (query.minAmount) conditions.push(sql`x.amount >= ${query.minAmount}::numeric`);
  if (query.maxAmount) conditions.push(sql`x.amount <= ${query.maxAmount}::numeric`);
  if (query.receipt === 'missing') conditions.push(sql`x.type = 'expense' and x.receipt_count = 0`);
  if (query.receipt === 'attached') conditions.push(sql`x.type = 'expense' and x.receipt_count > 0`);
  if (query.q) {
    const like = `%${escapeLike(query.q.toLowerCase())}%`;
    conditions.push(sql`(
      lower(x.title) like ${like} or lower(x.grant_name) like ${like}
      or lower(coalesce(x.person_name, '')) like ${like} or lower(x.search_extra) like ${like}
      or lower(coalesce(x.category_name, '')) like ${like} or x.amount::text like ${like}
    )`);
  }
  const where = sql.join(conditions, sql` and `);
  const offset = (query.page - 1) * query.pageSize;
  const rows = await tx.execute<Record<string, unknown>>(sql`
    select x.*, count(*) over()::int as total_count
    from (${UNION}) x
    where ${where}
    order by x.date desc, x.created_at desc
    limit ${query.pageSize} offset ${offset}
  `);
  const items: TransactionRow[] = rows.map((r) => ({
    id: String(r.id),
    type: r.type as TransactionRow['type'],
    grantId: String(r.grant_id),
    grantName: String(r.grant_name),
    title: String(r.title),
    categoryId: (r.category_id as string | null) ?? null,
    categoryName: (r.category_name as string | null) ?? null,
    amount: fixed(r.amount as string),
    currency: String(r.currency),
    amountReporting: fixed(r.amount_reporting as string),
    reportingCurrency: String(r.reporting_currency),
    date: dateOnly(r.date),
    personName: (r.person_name as string | null) ?? null,
    createdByName: String(r.created_by_name),
    receiptCount: Number(r.receipt_count ?? 0),
    status: (r.status as TransactionRow['status']) ?? null,
    deletedAt: isoOrNull(r.deleted_at),
    createdAt: iso(r.created_at),
  }));
  const total = rows.length ? Number(rows[0]!.total_count) : 0;
  return { items, page: query.page, pageSize: query.pageSize, total };
}
