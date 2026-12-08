import { and, eq, sql } from 'drizzle-orm';
import { formatMoney, type RecurringFrequency } from '@grantly/shared';
import type { Executor } from '../db/client';
import { recurringExpenses } from '../db/schema';
import type { AuthContext } from './context';
import { badRequest } from './errors';
import { notify } from './notify';

const MONTHS: Record<RecurringFrequency, number> = { weekly: 0, monthly: 1, quarterly: 3, yearly: 12 };

export function nextOccurrence(date: string, frequency: RecurringFrequency): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  if (frequency === 'weekly') {
    const next = new Date(Date.UTC(y, m - 1, d + 7));
    return next.toISOString().slice(0, 10);
  }
  const day = d;
  const total = m - 1 + MONTHS[frequency];
  const year = y + Math.floor(total / 12);
  const month = total % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, last))).toISOString().slice(0, 10);
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function advanceRecurring(tx: Executor, auth: AuthContext, id: string, grantId: string): Promise<void> {
  const [row] = await tx
    .select()
    .from(recurringExpenses)
    .where(and(eq(recurringExpenses.id, id), eq(recurringExpenses.grantId, grantId)))
    .for('update');
  if (!row || !row.isActive) throw badRequest('This reminder is no longer active');
  await tx
    .update(recurringExpenses)
    .set({ nextDueOn: nextOccurrence(row.nextDueOn, row.frequency as RecurringFrequency), updatedBy: auth.userId })
    .where(eq(recurringExpenses.id, id));
}

export async function syncReminders(tx: Executor, organizationId: string): Promise<void> {
  const due = await tx.execute<{
    id: string;
    grant_id: string;
    grant_name: string;
    title: string;
    amount: string;
    currency: string;
    next_due_on: string;
    created_by: string;
  }>(sql`
    select r.id, r.grant_id, g.name as grant_name, r.title, r.amount::text as amount, r.currency,
           r.next_due_on::text as next_due_on, r.created_by
    from app.recurring_expenses r
    join app.grants g on g.id = r.grant_id
    where r.is_active and g.status in ('active','upcoming') and r.next_due_on <= current_date
      and (r.last_notified_on is null or r.last_notified_on < r.next_due_on)
    for update of r skip locked
  `);
  for (const r of due) {
    const recipients = await tx.execute<{ id: string }>(sql`
      select u.id from app.users u join app.roles ro on ro.id = u.role_id
      join app.grants g on g.id = ${r.grant_id}
      where u.is_active and (u.id = ${r.created_by} or ro.is_system or 'recurring.manage' = any(ro.permissions))
        and (ro.is_system or 'grant.viewAll' = any(ro.permissions) or g.visibility = 'all'
             or exists (select 1 from app.grant_members gm where gm.grant_id = g.id and gm.user_id = u.id))
    `);
    await notify(tx, {
      organizationId,
      userIds: recipients.map((x) => x.id),
      type: 'recurring.due',
      message: `${r.title} (${formatMoney(r.amount, r.currency)}) on ${r.grant_name} is due on ${longDate(r.next_due_on)}`,
      entityType: 'recurring',
      entityId: r.id,
      grantId: r.grant_id,
      dedupeKey: `recurring:${r.id}:${r.next_due_on}`,
    });
    await tx.execute(sql`update app.recurring_expenses set last_notified_on = ${r.next_due_on}::date where id = ${r.id}`);
  }
}

export function longDate(iso: string): string {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
