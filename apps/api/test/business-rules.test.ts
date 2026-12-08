import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, form, jpeg, setupContext, today, type TestContext } from './helpers';

let ctx: TestContext;
let owner: Record<string, string>;
let memberId: string;
let viewerId: string;

async function createGrant(name: string, approved = '10000.00') {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/grants',
    headers: owner,
    payload: {
      name,
      provider: 'TeraOpenScience',
      approvedAmount: approved,
      currency: 'USD',
      spendingCurrency: 'PKR',
      startDate: '2026-01-01',
      endDate: '2027-12-31',
      status: 'active',
      visibility: 'all',
    },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id as string;
}

async function fund(grantId: string, amount: string, currency = 'USD', exchangeRate?: string) {
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/grants/${grantId}/funding`,
    headers: owner,
    payload: form({ amount, currency, receivedOn: today(), ...(exchangeRate ? { exchangeRate } : {}) }),
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id as string;
}

async function addExpense(
  grantId: string,
  amount: string,
  options: { user?: Record<string, string>; currency?: string; rate?: string; key?: string; files?: Buffer[]; override?: string; paidBy?: string } = {},
) {
  return ctx.app.inject({
    method: 'POST',
    url: '/expenses',
    headers: options.user ?? owner,
    payload: form(
      {
        grantId,
        title: 'Test expense',
        amount,
        currency: options.currency ?? 'USD',
        ...(options.rate ? { exchangeRate: options.rate } : {}),
        categoryId: ctx.categories['Hardware']!,
        spentOn: today(),
        idempotencyKey: options.key ?? randomUUID(),
        ...(options.override ? { overrideReason: options.override } : {}),
        ...(options.paidBy ? { paidBy: options.paidBy } : {}),
      },
      (options.files ?? []).map((body, i) => ({ name: `receipt-${i}.jpg`, body, type: 'image/jpeg' })),
    ),
  });
}

async function totals(grantId: string) {
  const res = await ctx.app.inject({ method: 'GET', url: `/grants/${grantId}/summary`, headers: owner });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

beforeAll(async () => {
  ctx = await setupContext();
  owner = as(ctx.ownerId);
  memberId = await ctx.addUser('Team Member', 'Team member');
  viewerId = await ctx.addUser('Viewer Person', 'Viewer');
});

afterAll(async () => {
  await ctx.close();
});

describe('TRD section 18 financial rules', () => {
  it('new funding installment increases total funds received', async () => {
    const g = await createGrant('Funding grant');
    await fund(g, '1000.00');
    await fund(g, '250.50');
    const s = await totals(g);
    expect(s.totals.received).toBe('1250.50');
    expect(s.totals.unreceived).toBe('8749.50');
  });

  it('new expense decreases available balance', async () => {
    const g = await createGrant('Expense grant');
    await fund(g, '1000.00');
    const res = await addExpense(g, '199.99');
    expect(res.statusCode, res.body).toBe(201);
    const s = await totals(g);
    expect(s.totals.spent).toBe('199.99');
    expect(s.totals.remaining).toBe('800.01');
  });

  it('transfers do not count as expenses, and an expense paid from transferred funds counts once', async () => {
    const g = await createGrant('Transfer grant');
    await fund(g, '1000.00');
    const t = await ctx.app.inject({
      method: 'POST',
      url: '/transfers',
      headers: owner,
      payload: form({ grantId: g, recipientUserId: memberId, amount: '300.00', currency: 'USD', sentOn: today(), purpose: 'Field work' }),
    });
    expect(t.statusCode, t.body).toBe(201);
    let s = await totals(g);
    expect(s.totals.spent).toBe('0.00');
    expect(s.totals.remaining).toBe('1000.00');
    expect(s.totals.transferred).toBe('300.00');
    const e = await addExpense(g, '120.00', { user: as(memberId) });
    expect(e.statusCode, e.body).toBe(201);
    s = await totals(g);
    expect(s.totals.spent).toBe('120.00');
    expect(s.totals.remaining).toBe('880.00');
    const holding = s.holdings.find((h: { userId: string }) => h.userId === memberId);
    expect(holding).toMatchObject({ transferred: '300.00', spent: '120.00', held: '180.00' });
  });

  it('editing an expense recalculates totals and logs the change', async () => {
    const g = await createGrant('Edit grant');
    await fund(g, '1000.00');
    const id = (await addExpense(g, '100.00')).json().id;
    const res = await ctx.app.inject({ method: 'PATCH', url: `/expenses/${id}`, headers: owner, payload: { amount: '150.00', title: 'Edited title' } });
    expect(res.statusCode, res.body).toBe(200);
    expect((await totals(g)).totals.spent).toBe('150.00');
    const log = await ctx.app.inject({ method: 'GET', url: `/activity?entityId=${id}`, headers: owner });
    const updated = log.json().items.find((i: { action: string }) => i.action === 'expense.updated');
    expect(updated.changes).toEqual(
      expect.arrayContaining([
        { field: 'amount', before: '100.00', after: '150.00' },
        { field: 'title', before: 'Test expense', after: 'Edited title' },
      ]),
    );
  });

  it('deleting an expense recalculates totals and keeps the audit history, and admins can restore it', async () => {
    const g = await createGrant('Delete grant');
    await fund(g, '500.00');
    const id = (await addExpense(g, '200.00')).json().id;
    const del = await ctx.app.inject({ method: 'DELETE', url: `/expenses/${id}`, headers: owner });
    expect(del.statusCode).toBe(200);
    expect((await totals(g)).totals.spent).toBe('0.00');
    const [row] = await ctx.sql`select deleted_at, deleted_by from app.expenses where id = ${id}`;
    expect(row!.deleted_at).not.toBeNull();
    expect(row!.deleted_by).toBe(ctx.ownerId);
    const restore = await ctx.app.inject({ method: 'POST', url: `/expenses/${id}/restore`, headers: owner });
    expect(restore.statusCode, restore.body).toBe(200);
    expect((await totals(g)).totals.spent).toBe('200.00');
    const log = await ctx.app.inject({ method: 'GET', url: `/activity?entityId=${id}`, headers: owner });
    expect(log.json().items.map((i: { action: string }) => i.action)).toEqual(
      expect.arrayContaining(['expense.created', 'expense.deleted', 'expense.restored']),
    );
  });

  it('receipts link to the correct expense only, are compressed, and have metadata stripped', async () => {
    const g = await createGrant('Receipt grant');
    await fund(g, '1000.00');
    const a = (await addExpense(g, '10.00', { files: [await jpeg(), await jpeg(800, 600)] })).json();
    const b = (await addExpense(g, '20.00')).json();
    expect(a.attachments).toHaveLength(2);
    expect(b.attachments).toHaveLength(0);
    const [first] = a.attachments;
    expect(Math.max(first.width, first.height)).toBe(1600);
    const stored = [...ctx.storage.objects.entries()].filter(([p]) => p.includes(a.id));
    expect(stored).toHaveLength(2);
    expect(stored.every(([p]) => p.startsWith(`${ctx.orgId}/${g}/${a.id}/`))).toBe(true);
    const meta = await sharp(stored[0]![1].body).metadata();
    expect(meta.exif).toBeUndefined();
    const missing = await ctx.app.inject({ method: 'GET', url: `/transactions?grantId=${g}&receipt=missing`, headers: owner });
    expect(missing.json().items.map((i: { id: string }) => i.id)).toEqual([b.id]);
  });

  it('a new grant starts with independent financial records', async () => {
    const g1 = await createGrant('Independent one');
    await fund(g1, '700.00');
    await addExpense(g1, '70.00');
    const g2 = await createGrant('Independent two');
    const s = await totals(g2);
    expect(s.totals).toMatchObject({ received: '0.00', spent: '0.00', transferred: '0.00', remaining: '0.00' });
    expect(s.recent).toHaveLength(0);
  });

  it('a duplicate submission does not create a duplicate transaction', async () => {
    const g = await createGrant('Idempotent grant');
    await fund(g, '1000.00');
    const key = randomUUID();
    const first = await addExpense(g, '50.00', { key });
    const second = await addExpense(g, '50.00', { key });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    expect(second.headers['x-idempotent-replay']).toBe('true');
    expect(second.json().id).toBe(first.json().id);
    const [row] = await ctx.sql<{ count: number }[]>`select count(*)::int as count from app.expenses where grant_id = ${g}`;
    const count = row!.count;
    expect(count).toBe(1);
  });

  it('an expense above available funds is blocked, and an admin can override with a recorded reason', async () => {
    const g = await createGrant('Funds grant');
    await fund(g, '100.00');
    const blocked = await addExpense(g, '150.00', { user: as(memberId) });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('INSUFFICIENT_FUNDS');
    const ownerNoReason = await addExpense(g, '150.00');
    expect(ownerNoReason.statusCode).toBe(422);
    const memberOverride = await addExpense(g, '150.00', { user: as(memberId), override: 'Urgent' });
    expect(memberOverride.statusCode).toBe(422);
    const ok = await addExpense(g, '150.00', { override: 'Second installment arrives next week' });
    expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json().overrideReason).toBe('Second installment arrives next week');
    expect((await totals(g)).totals.remaining).toBe('-50.00');
  });

  it('old transactions keep the exchange rate saved at entry', async () => {
    const g = await createGrant('Rate grant');
    await fund(g, '1000.00');
    const first = (await addExpense(g, '28000.00', { currency: 'PKR', rate: '280' })).json();
    expect(first.amountReporting).toBe('100.00');
    const second = (await addExpense(g, '29000.00', { currency: 'PKR', rate: '290' })).json();
    expect(second.amountReporting).toBe('100.00');
    const again = await ctx.app.inject({ method: 'GET', url: `/expenses/${first.id}`, headers: owner });
    expect(again.json()).toMatchObject({ exchangeRate: '280.00000000', amountReporting: '100.00' });
    const missingRate = await addExpense(g, '100.00', { currency: 'PKR' });
    expect(missingRate.statusCode).toBe(400);
  });

  it('generates a PDF with all selected records and fails visibly on unreadable receipts', async () => {
    const g = await createGrant('Report grant');
    await fund(g, '1000.00');
    const withReceipt = (await addExpense(g, '40.00', { files: [await jpeg(1200, 1600)] })).json();
    await addExpense(g, '60.00');
    const res = await ctx.app.inject({ method: 'POST', url: '/reports/export', headers: owner, payload: { grantId: g, format: 'pdf' } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(res.headers['x-report-warnings']).toBe('0');
    const preview = await ctx.app.inject({ method: 'POST', url: '/reports/preview', headers: owner, payload: { grantId: g } });
    expect(preview.json()).toMatchObject({ expenseCount: 2, receiptCount: 1, missingReceipts: 1 });
    ctx.storage.failDownloads.add([...ctx.storage.objects.keys()].find((k) => k.includes(withReceipt.id))!);
    const broken = await ctx.app.inject({ method: 'POST', url: '/reports/export', headers: owner, payload: { grantId: g, format: 'pdf' } });
    expect(broken.statusCode).toBe(200);
    expect(broken.headers['x-report-warnings']).toBe('1');
    const [rec] = await ctx.sql`select status, error_message from app.report_exports where grant_id = ${g} order by created_at desc limit 1`;
    expect(rec!.status).toBe('completed');
    expect(rec!.error_message).toContain('Receipts not loaded');
  });
});

describe('security and permissions', () => {
  it('rejects requests without a valid session', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/grants' })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'GET', url: '/grants', headers: as(randomUUID()) })).statusCode).toBe(403);
  });

  it('blocks switched off members', async () => {
    const id = await ctx.addUser('Gone Person', 'Manager');
    await ctx.sql`update app.users set is_active = false where id = ${id}`;
    expect((await ctx.app.inject({ method: 'GET', url: '/me', headers: as(id) })).statusCode).toBe(403);
  });

  it('enforces role permissions from the database, and permission changes apply immediately', async () => {
    const g = await createGrant('Permission grant');
    await fund(g, '100.00');
    expect((await addExpense(g, '1.00', { user: as(viewerId) })).statusCode).toBe(403);
    const create = await ctx.app.inject({
      method: 'POST',
      url: '/grants',
      headers: as(memberId),
      payload: { name: 'Nope', provider: 'X', approvedAmount: '1', currency: 'USD', spendingCurrency: 'USD', startDate: '2026-01-01', endDate: '2026-02-01', status: 'active' },
    });
    expect(create.statusCode).toBe(403);
    const upd = await ctx.app.inject({
      method: 'PATCH',
      url: `/roles/${ctx.roles['Viewer']}`,
      headers: owner,
      payload: { name: 'Viewer', permissions: ['expense.create'] },
    });
    expect(upd.statusCode, upd.body).toBe(200);
    expect((await addExpense(g, '1.00', { user: as(viewerId) })).statusCode).toBe(201);
    await ctx.app.inject({ method: 'PATCH', url: `/roles/${ctx.roles['Viewer']}`, headers: owner, payload: { name: 'Viewer', permissions: [] } });
    expect((await addExpense(g, '1.00', { user: as(viewerId) })).statusCode).toBe(403);
  });

  it('only the owner can manage roles, and the owner role is protected', async () => {
    const adminId = await ctx.addUser('Admin Person', 'Admin');
    const byAdmin = await ctx.app.inject({ method: 'POST', url: '/roles', headers: as(adminId), payload: { name: 'Sneaky', permissions: ['team.manage'] } });
    expect(byAdmin.statusCode).toBe(403);
    const [ownerRole] = await ctx.sql`select id from app.roles where organization_id = ${ctx.orgId} and is_system`;
    const edit = await ctx.app.inject({ method: 'PATCH', url: `/roles/${ownerRole!.id}`, headers: owner, payload: { name: 'Owner', permissions: [] } });
    expect(edit.statusCode).toBe(403);
    const assign = await ctx.app.inject({ method: 'PATCH', url: `/team/${memberId}`, headers: as(adminId), payload: { roleId: ownerRole!.id } });
    expect(assign.statusCode).toBe(403);
    const unknown = await ctx.app.inject({ method: 'POST', url: '/roles', headers: owner, payload: { name: 'Bad', permissions: ['root.everything'] } });
    expect(unknown.statusCode).toBe(400);
  });

  it('isolates organizations through RLS even when an id is known', async () => {
    const g = await createGrant('Private grant');
    const other = await setupContext();
    try {
      const res = await other.app.inject({ method: 'GET', url: `/grants/${g}`, headers: as(other.ownerId) });
      expect(res.statusCode).toBe(404);
      const list = await other.app.inject({ method: 'GET', url: '/grants', headers: as(other.ownerId) });
      expect(list.json().map((x: { id: string }) => x.id)).not.toContain(g);
      const rows = await other.handle.db.transaction(async (tx) => {
        await tx.execute(`select set_config('app.org_id', '${other.orgId}', true)` as never);
        await tx.execute('set local role app_rls' as never);
        return tx.execute(`select id from app.grants where id = '${g}'` as never);
      });
      expect([...rows]).toHaveLength(0);
    } finally {
      await other.close();
    }
  });

  it('restricted grants are hidden from members who are not assigned', async () => {
    const g = await createGrant('Restricted grant');
    await ctx.app.inject({ method: 'PATCH', url: `/grants/${g}`, headers: owner, payload: { visibility: 'assigned' } });
    expect((await ctx.app.inject({ method: 'GET', url: `/grants/${g}`, headers: as(memberId) })).statusCode).toBe(404);
    await ctx.app.inject({ method: 'PUT', url: `/grants/${g}/members`, headers: owner, payload: { userIds: [memberId] } });
    expect((await ctx.app.inject({ method: 'GET', url: `/grants/${g}`, headers: as(memberId) })).statusCode).toBe(200);
  });

  it('rejects files that are not real images by checking signatures', async () => {
    const g = await createGrant('Upload grant');
    await fund(g, '100.00');
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/expenses',
      headers: owner,
      payload: form(
        { grantId: g, title: 'Fake', amount: '1.00', currency: 'USD', categoryId: ctx.categories['Food']!, spentOn: today(), idempotencyKey: randomUUID() },
        [{ name: 'evil.jpg', body: Buffer.from('<script>alert(1)</script>'), type: 'image/jpeg' }],
      ),
    });
    expect(res.statusCode).toBe(400);
    const [row] = await ctx.sql<{ count: number }[]>`select count(*)::int as count from app.expenses where grant_id = ${g}`;
    const count = row!.count;
    expect(count).toBe(0);
  });

  it('members cannot record expenses paid by someone else', async () => {
    const g = await createGrant('Payer grant');
    await fund(g, '100.00');
    const res = await addExpense(g, '5.00', { user: as(memberId), paidBy: ctx.ownerId });
    expect(res.statusCode).toBe(403);
  });

  it('validates amounts in plain words', async () => {
    const g = await createGrant('Validation grant');
    const res = await addExpense(g, '0');
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Please enter an amount greater than zero');
  });
});
