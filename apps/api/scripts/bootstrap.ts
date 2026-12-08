import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import postgres from 'postgres';
import { PERMISSION_KEYS } from '@grantly/shared';
import { migrate } from './migrate';

export const SEED_ROLES = [
  { name: 'Admin', description: 'Full access except managing roles', permissions: [...PERMISSION_KEYS] },
  {
    name: 'Manager',
    description: 'Views grants, manages expenses and transfers, exports reports',
    permissions: [
      'grant.viewAll',
      'expense.create',
      'expense.setPaidBy',
      'expense.editOwn',
      'expense.editAny',
      'expense.deleteOwn',
      'expense.deleteAny',
      'expense.approve',
      'budget.manage',
      'recurring.manage',
      'transfer.create',
      'report.export',
      'activity.view',
    ],
  },
  { name: 'Team member', description: 'Adds expenses and receipts', permissions: ['expense.create', 'expense.editOwn', 'expense.deleteOwn'] },
  { name: 'Viewer', description: 'Read only access to permitted grants', permissions: [] as string[] },
];

export const SEED_CURRENCIES = [
  ['USD', 'US Dollar'],
  ['PKR', 'Pakistani Rupee'],
  ['EUR', 'Euro'],
  ['GBP', 'British Pound'],
];

export const SEED_PAYMENT_METHODS = ['Cash', 'Bank transfer', 'Card', 'Mobile wallet', 'Cheque', 'Other'];

export const SEED_CATEGORIES = [
  'Equipment',
  'Hardware',
  'Software and subscriptions',
  'Development',
  'Transportation',
  'Accommodation',
  'Food',
  'Communication and internet',
  'Marketing',
  'Administrative expenses',
  'Other',
];

export async function seedOrganization(
  sql: postgres.Sql,
  input: { orgName: string; currency: string; ownerId: string; ownerName: string; ownerEmail: string },
): Promise<string> {
  return sql.begin(async (tx) => {
    const [org] = await tx<{ id: string }[]>`
      insert into app.organizations (name, base_currency, created_by) values (${input.orgName}, ${input.currency}, ${input.ownerId})
      returning id`;
    const orgId = org!.id;
    for (const [code, name] of SEED_CURRENCIES) {
      await tx`insert into app.currencies (organization_id, code, name, created_by) values (${orgId}, ${code!}, ${name!}, ${input.ownerId})`;
    }
    if (!SEED_CURRENCIES.some(([c]) => c === input.currency)) {
      await tx`insert into app.currencies (organization_id, code, name, created_by) values (${orgId}, ${input.currency}, ${input.currency}, ${input.ownerId})`;
    }
    const [owner] = await tx<{ id: string }[]>`
      insert into app.roles (organization_id, name, description, is_system, permissions, created_by)
      values (${orgId}, 'Owner', 'Full access, manages roles and permissions', true, ${tx.array([...PERMISSION_KEYS])}, ${input.ownerId})
      returning id`;
    for (const r of SEED_ROLES) {
      await tx`insert into app.roles (organization_id, name, description, permissions, created_by)
               values (${orgId}, ${r.name}, ${r.description}, ${tx.array(r.permissions)}, ${input.ownerId})`;
    }
    for (const [i, name] of SEED_PAYMENT_METHODS.entries()) {
      await tx`insert into app.payment_methods (organization_id, name, sort_order, created_by) values (${orgId}, ${name}, ${i + 1}, ${input.ownerId})`;
    }
    for (const [i, name] of SEED_CATEGORIES.entries()) {
      await tx`insert into app.categories (organization_id, name, sort_order, created_by) values (${orgId}, ${name}, ${i + 1}, ${input.ownerId})`;
    }
    await tx`insert into app.users (id, organization_id, name, email, role_id, created_by)
             values (${input.ownerId}, ${orgId}, ${input.ownerName}, ${input.ownerEmail.toLowerCase()}, ${owner!.id}, ${input.ownerId})`;
    await tx`insert into app.activity_logs (organization_id, actor_id, action, entity_type, entity_id, summary)
             values (${orgId}, ${input.ownerId}, 'organization.created', 'organization', ${orgId}, ${`${input.ownerName} set up ${input.orgName}`})`;
    return orgId;
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      org: { type: 'string' },
      name: { type: 'string' },
      email: { type: 'string' },
      currency: { type: 'string', default: 'USD' },
      password: { type: 'string' },
    },
  });
  if (!values.org || !values.name || !values.email) {
    console.error('Usage: bootstrap --org "Organization" --name "Owner Name" --email owner@example.com [--currency USD]');
    process.exit(1);
  }
  const { DATABASE_URL, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  if (!DATABASE_URL || !SUPABASE_URL || !SUPABASE_SECRET_KEY) throw new Error('DATABASE_URL, SUPABASE_URL and SUPABASE_SECRET_KEY are required');
  await migrate(DATABASE_URL);
  const sql = postgres(DATABASE_URL, { max: 1, onnotice: () => undefined });
  try {
    const [existing] = await sql`select count(*)::int as count from app.organizations`;
    if (existing!.count > 0) {
      console.log('An organization already exists. Nothing to do.');
      return;
    }
    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const password = values.password || `${randomBytes(12).toString('base64url')}A7!`;
    if (password.length < 8) throw new Error('Password must be at least 8 characters');
    const created = await supabase.auth.admin.createUser({
      email: values.email,
      password,
      email_confirm: true,
      user_metadata: { name: values.name },
    });
    if (created.error || !created.data.user) throw new Error(`Could not create owner: ${created.error?.message}`);
    await seedOrganization(sql, {
      orgName: values.org,
      currency: values.currency!.toUpperCase(),
      ownerId: created.data.user.id,
      ownerName: values.name,
      ownerEmail: values.email,
    });
    console.log(values.password ? `Owner ${values.email} created` : JSON.stringify({ email: values.email, temporaryPassword: password }));
  } finally {
    await sql.end();
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
