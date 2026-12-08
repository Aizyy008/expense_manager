import { sql, type SQL } from 'drizzle-orm';
import type { reportExportSchema } from '@grantly/shared';
import type { Executor } from '../db/client';
import { getAccessibleGrant, grantVisibleSql } from './access';
import type { AuthContext } from './context';
import { add, sub } from './decimal';
import { COUNTED_EXPENSE } from './finance';
import type { ConsolidatedData, ReportData, ReportExpense } from './pdf';
import { loadOrg } from '../modules/org';

export type Filters = ReturnType<typeof reportExportSchema.parse>;

export async function collectGrant(tx: Executor, auth: AuthContext, grantId: string, input: Filters): Promise<ReportData> {
  const grant = await getAccessibleGrant(tx, auth, grantId);
  const org = await loadOrg(tx, auth.organizationId);
  const [refRow] = await tx.execute<{ reference: string | null }>(sql`select reference from app.grants where id = ${grant.id}`);
  const from = input.from ?? grant.startDate;
  const to = input.to ?? grant.endDate;
  const expenseFilters: SQL[] = [sql`e.grant_id = ${grant.id}`, COUNTED_EXPENSE, sql`e.spent_on between ${from}::date and ${to}::date`];
  if (input.categoryId) expenseFilters.push(sql`e.category_id = ${input.categoryId}`);
  if (input.memberId) expenseFilters.push(sql`e.paid_by = ${input.memberId}`);
  const hasReceipt = sql`exists (select 1 from app.expense_attachments a where a.expense_id = e.id and a.deleted_at is null)`;
  if (input.receipt === 'missing') expenseFilters.push(sql`not ${hasReceipt}`);
  if (input.receipt === 'attached') expenseFilters.push(hasReceipt);
  const rows = await tx.execute<Record<string, unknown>>(sql`
    select e.id, e.title, c.name as category_name, e.spent_on::text as spent_on, e.amount::text as amount, e.currency,
           e.amount_reporting::text as amount_reporting, e.exchange_rate::text as exchange_rate, u.name as paid_by_name,
           pm.name as payment_method_name, e.description, e.status,
           coalesce((
             select json_agg(json_build_object(
               'id', a.id, 'storagePath', a.storage_path, 'fileName', a.file_name, 'mimeType', a.mime_type,
               'width', a.width, 'height', a.height) order by a.sort_order, a.created_at)
             from app.expense_attachments a where a.expense_id = e.id and a.deleted_at is null
           ), '[]'::json) as attachments
    from app.expenses e
    join app.categories c on c.id = e.category_id
    join app.users u on u.id = e.paid_by
    left join app.payment_methods pm on pm.id = e.payment_method_id
    where ${sql.join(expenseFilters, sql` and `)}
    order by e.spent_on asc, e.created_at asc
  `);
  const expensesList: ReportExpense[] = rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    categoryName: String(r.category_name),
    spentOn: String(r.spent_on),
    amount: String(r.amount),
    currency: String(r.currency),
    amountReporting: String(r.amount_reporting),
    exchangeRate: String(r.exchange_rate),
    paidByName: String(r.paid_by_name),
    paymentMethodName: (r.payment_method_name as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    status: String(r.status),
    attachments: (typeof r.attachments === 'string' ? JSON.parse(r.attachments) : r.attachments) as ReportExpense['attachments'],
  }));
  const funding = await tx.execute<{ receivedOn: string; reference: string | null; amount: string; currency: string; amountReporting: string }>(sql`
    select received_on::text as "receivedOn", reference, amount::text as amount, currency, amount_reporting::text as "amountReporting"
    from app.grant_funding
    where grant_id = ${grant.id} and deleted_at is null and received_on between ${from}::date and ${to}::date
    order by received_on asc
  `);
  const transferRows = await tx.execute<{ sentOn: string; recipient: string; purpose: string; amount: string; currency: string; amountReporting: string }>(sql`
    select t.sent_on::text as "sentOn", coalesce(u.name, t.recipient_name) as recipient, t.purpose, t.amount::text as amount,
           t.currency, t.amount_reporting::text as "amountReporting"
    from app.transfers t left join app.users u on u.id = t.recipient_user_id
    where t.grant_id = ${grant.id} and t.deleted_at is null and t.sent_on between ${from}::date and ${to}::date
    ${input.memberId ? sql`and t.recipient_user_id = ${input.memberId}` : sql``}
    order by t.sent_on asc
  `);
  const categoryMap = new Map<string, { name: string; amount: string; count: number }>();
  for (const e of expensesList) {
    const c = categoryMap.get(e.categoryName) ?? { name: e.categoryName, amount: '0', count: 0 };
    categoryMap.set(e.categoryName, { name: c.name, amount: add(c.amount, e.amountReporting), count: c.count + 1 });
  }
  const received = add(...funding.map((f) => f.amountReporting));
  const spent = add(...expensesList.map((e) => e.amountReporting));
  const filterParts: string[] = [];
  if (input.categoryId) filterParts.push(`category ${expensesList[0]?.categoryName ?? 'selected'}`);
  if (input.memberId) filterParts.push(`paid by ${expensesList[0]?.paidByName ?? 'selected member'}`);
  if (input.receipt === 'missing') filterParts.push('only expenses with missing receipts');
  if (input.receipt === 'attached') filterParts.push('only expenses with receipts');
  return {
    organizationName: org.name,
    grant: {
      id: grant.id,
      status: grant.status,
      name: grant.name,
      provider: grant.provider,
      reference: refRow?.reference ?? null,
      currency: grant.currency,
      approvedAmount: grant.approvedAmount,
      startDate: grant.startDate,
      endDate: grant.endDate,
    },
    period: { from, to },
    filtersLabel: filterParts.length ? filterParts.join(', ') : null,
    totals: {
      approved: grant.approvedAmount,
      received,
      spent,
      remaining: sub(received, spent),
      transferred: add(...transferRows.map((t) => t.amountReporting)),
    },
    funding: [...funding],
    transfers: [...transferRows],
    expenses: expensesList,
    categories: [...categoryMap.values()].sort((a, b) => Number(b.amount) - Number(a.amount)),
    generatedBy: auth.name,
    generatedAt: new Date(),
  };
}


export async function collectAll(
  tx: Executor,
  auth: AuthContext,
  input: Filters,
): Promise<{ consolidated: ConsolidatedData; grants: ReportData[] }> {
  const org = await loadOrg(tx, auth.organizationId);
  const rows = await tx.execute<{ id: string }>(sql`
    select g.id from app.grants g
    where ${grantVisibleSql(auth, sql`g.id`)} and g.status <> 'archived'
    order by g.start_date desc, g.name
  `);
  const grants: ReportData[] = [];
  for (const r of rows) {
    const [range] = await tx.execute<{ from: string; to: string }>(sql`
      select greatest(start_date, coalesce(${input.from ?? null}::date, start_date))::text as "from",
             least(end_date, coalesce(${input.to ?? null}::date, end_date))::text as "to"
      from app.grants where id = ${r.id}
    `);
    if (!range || range.from > range.to) continue;
    grants.push(await collectGrant(tx, auth, r.id, { ...input, from: range.from, to: range.to }));
  }
  const byCurrency = new Map<string, { approved: string; received: string; spent: string }>();
  for (const g of grants) {
    const c = byCurrency.get(g.grant.currency) ?? { approved: '0', received: '0', spent: '0' };
    byCurrency.set(g.grant.currency, {
      approved: add(c.approved, g.totals.approved),
      received: add(c.received, g.totals.received),
      spent: add(c.spent, g.totals.spent),
    });
  }
  return {
    grants,
    consolidated: {
      organizationName: org.name,
      period: { from: input.from ?? null, to: input.to ?? null },
      grants: grants.map((g) => ({
        name: g.grant.name,
        provider: g.grant.provider,
        reference: g.grant.reference,
        status: g.grant.status,
        currency: g.grant.currency,
        startDate: g.grant.startDate,
        endDate: g.grant.endDate,
        totals: g.totals,
        expenseCount: g.expenses.length,
        missingReceipts: g.expenses.filter((e) => !e.attachments.length).length,
        categories: g.categories,
      })),
      currencyTotals: [...byCurrency.entries()].map(([currency, t]) => ({ currency, ...t, remaining: sub(t.received, t.spent) })),
      generatedBy: auth.name,
      generatedAt: new Date(),
    },
  };
}
