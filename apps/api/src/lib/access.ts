import { sql, type SQL } from 'drizzle-orm';
import { PERMISSION_KEYS, can, type Permission } from '@grantly/shared';
import type { Executor } from '../db/client';
import type { AuthContext } from './context';
import { forbidden, notFound } from './errors';

export function hasPermission(auth: AuthContext, permission: Permission): boolean {
  return can(auth.permissions, permission);
}

export function requirePermission(auth: AuthContext, permission: Permission): void {
  if (!hasPermission(auth, permission)) throw forbidden();
}

export function requireOwner(auth: AuthContext): void {
  if (!auth.role.isSystem) throw forbidden('Only the owner can manage roles and permissions');
}

export function effectivePermissions(isSystem: boolean, stored: string[]): Permission[] {
  if (isSystem) return [...PERMISSION_KEYS];
  return stored.filter((p): p is Permission => (PERMISSION_KEYS as string[]).includes(p));
}

export function grantVisibleSql(auth: AuthContext, grantIdColumn: SQL): SQL {
  if (hasPermission(auth, 'grant.viewAll')) return sql`true`;
  return sql`exists (
    select 1 from app.grants vg
    where vg.id = ${grantIdColumn}
      and (vg.visibility = 'all' or exists (
        select 1 from app.grant_members vgm where vgm.grant_id = vg.id and vgm.user_id = ${auth.userId}
      ))
  )`;
}

export type GrantRow = {
  id: string;
  name: string;
  provider: string;
  currency: string;
  spendingCurrency: string;
  status: string;
  approvedAmount: string;
  startDate: string;
  endDate: string;
  visibility: string;
  approvalEnabled: boolean;
};

export async function getAccessibleGrant(
  tx: Executor,
  auth: AuthContext,
  grantId: string,
  options: { forUpdate?: boolean } = {},
): Promise<GrantRow> {
  const lock = options.forUpdate ? sql`for update` : sql``;
  const rows = await tx.execute<GrantRow>(sql`
    select g.id, g.name, g.provider, g.currency, g.spending_currency as "spendingCurrency", g.status,
           g.approved_amount::text as "approvedAmount", g.start_date::text as "startDate",
           g.end_date::text as "endDate", g.visibility, g.approval_enabled as "approvalEnabled"
    from app.grants g
    where g.id = ${grantId} and ${grantVisibleSql(auth, sql`g.id`)}
    ${lock}
  `);
  const row = rows[0];
  if (!row) throw notFound('Grant');
  return row;
}

export function assertGrantWritable(grant: GrantRow): void {
  if (grant.status === 'archived') throw forbidden('This grant is archived. Reactivate it before adding records.');
}
