import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, form, jpeg, sentEmails, setupContext, today, type TestContext } from './helpers';

let ctx: TestContext;
let owner: Record<string, string>;
let memberId: string;
let viewerId: string;

async function createGrant(name: string, approved = '10000.00', extra: Record<string, unknown> = {}) {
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
      ...extra,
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
  options: {
    user?: Record<string, string>;
    currency?: string;
    rate?: string;
    key?: string;
    files?: Buffer[];
    override?: string;
    paidBy?: string;
    draft?: boolean;
    title?: string;
    category?: string;
    recurringId?: string;
  } = {},
) {
  return ctx.app.inject({
    method: 'POST',
    url: '/expenses',
    headers: options.user ?? owner,
    payload: form(
      {
        grantId,
        title: options.title ?? 'Test expense',
        amount,
        currency: options.currency ?? 'USD',
        ...(options.rate ? { exchangeRate: options.rate } : {}),
        categoryId: ctx.categories[options.category ?? 'Hardware']!,
        spentOn: today(),
        ...(options.draft ? { asDraft: 'true' } : {}),
        ...(options.recurringId ? { recurringId: options.recurringId } : {}),
        idempotencyKey: options.key ?? randomUUID(),
        ...(options.override ? { overrideReason: options.override } : {}),
        ...(options.paidBy ? { paidBy: options.paidBy } : {}),
      },
      (options.files ?? []).map((body, i) => ({ name: `receipt-${i}.jpg`, body, type: 'image/jpeg' })),
    ),
  });
}

async function exportReport(payload: Record<string, unknown>, user = owner) {
  const res = await ctx.app.inject({ method: 'POST', url: '/reports/export', headers: user, payload });
  expect(res.statusCode, res.body).toBe(202);
  const id = res.json().id as string;
  for (let i = 0; i < 100; i++) {
    const rec = (await ctx.app.inject({ method: 'GET', url: `/reports/exports/${id}`, headers: user })).json();
    if (rec.status === 'completed' || rec.status === 'failed') return rec;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Report did not finish');
}

async function download(id: string, user = owner) {
  const res = await ctx.app.inject({ method: 'GET', url: `/reports/exports/${id}/download`, headers: user });
  expect(res.statusCode, res.body).toBe(200);
  return res;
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
    const done = await exportReport({ grantId: g, format: 'pdf' });
    expect(done.status).toBe('completed');
    expect(done.warnings).toBe(0);
    const res = await download(done.id);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const preview = await ctx.app.inject({ method: 'POST', url: '/reports/preview', headers: owner, payload: { grantId: g } });
    expect(preview.json()).toMatchObject({ expenseCount: 2, receiptCount: 1, missingReceipts: 1 });
    ctx.storage.failDownloads.add([...ctx.storage.objects.keys()].find((k) => k.includes(withReceipt.id))!);
    const broken = await exportReport({ grantId: g, format: 'pdf' });
    expect(broken.status).toBe('completed');
    expect(broken.warnings).toBe(1);
    expect(broken.errorMessage).toContain('Receipts not loaded');
    ctx.storage.failDownloads.clear();
    const notes = (await ctx.app.inject({ method: 'GET', url: '/notifications', headers: owner })).json();
    expect(notes.items.some((n: { type: string }) => n.type === 'report.ready')).toBe(true);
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

  it('emails one digest per person, respects their preference, and never sends twice', async () => {
    const memberId = await ctx.addUser('Digest Member', 'Team member');
    const insert = (userId: string, message: string, type = 'expense.approved') =>
      ctx.sql`insert into app.notifications (organization_id, user_id, type, message) values (${ctx.orgId}, ${userId}, ${type}, ${message})`;
    await ctx.app.digest.run();
    sentEmails.length = 0;
    await insert(ctx.ownerId, 'Your expense Taxi was approved');
    await insert(ctx.ownerId, 'Budget for Travel is above 80%', 'budget.warning');
    await insert(ctx.ownerId, 'Report ready', 'report.ready');
    const pref = await ctx.app.inject({ method: 'PUT', url: '/me/email-preferences', headers: as(memberId), payload: { emailNotifications: false } });
    expect(pref.statusCode).toBe(200);
    await insert(memberId, 'Your expense Lunch was approved');
    await ctx.app.digest.run();
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]!.subject).toBe('Grantly: 2 new updates');
    expect(sentEmails[0]!.text).toContain('Your expense Taxi was approved');
    expect(sentEmails[0]!.text).not.toContain('Report ready');
    await ctx.app.digest.run();
    expect(sentEmails).toHaveLength(1);
    const me = await ctx.app.inject({ method: 'GET', url: '/me', headers: as(memberId) });
    expect(me.json().emailNotifications).toBe(false);
    const [log] = await ctx.sql<{ n: number }[]>`select count(*)::int as n from app.email_log where kind = 'digest' and status = 'sent'`;
    expect(log!.n).toBeGreaterThanOrEqual(1);
  });

  it('shows pending invitations and only allows role changes after the person accepts', async () => {
    const invitedId = await ctx.addUser('Pending Person', 'Viewer');
    await ctx.sql`update app.users set invited_at = now(), accepted_at = null where id = ${invitedId}`;
    const team = await ctx.app.inject({ method: 'GET', url: '/team', headers: as(ctx.ownerId) });
    const pending = team.json().find((m: { id: string }) => m.id === invitedId);
    expect(pending.invitationPending).toBe(true);
    const blocked = await ctx.app.inject({ method: 'PATCH', url: `/team/${invitedId}`, headers: as(ctx.ownerId), payload: { roleId: ctx.roles['Manager'] } });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.message).toContain('has not accepted the invitation yet');
    const switchedOff = await ctx.app.inject({ method: 'PATCH', url: `/team/${invitedId}`, headers: as(ctx.ownerId), payload: { isActive: false } });
    expect(switchedOff.statusCode).toBe(200);
    await ctx.app.inject({ method: 'PATCH', url: `/team/${invitedId}`, headers: as(ctx.ownerId), payload: { isActive: true } });
    const accepted = await ctx.app.inject({ method: 'POST', url: '/me/accept-invitation', headers: as(invitedId) });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().acceptedAt).toBeTruthy();
    const again = await ctx.app.inject({ method: 'POST', url: '/me/accept-invitation', headers: as(invitedId) });
    expect(again.json().acceptedAt).toBe(accepted.json().acceptedAt);
    const changed = await ctx.app.inject({ method: 'PATCH', url: `/team/${invitedId}`, headers: as(ctx.ownerId), payload: { roleId: ctx.roles['Manager'] } });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().role.name).toBe('Manager');
    expect(changed.json().invitationPending).toBe(false);
    const [log] = await ctx.sql<{ n: number }[]>`select count(*)::int as n from app.activity_logs where action = 'member.accepted' and entity_id = ${invitedId}`;
    expect(log!.n).toBe(1);
  });

  it('serves market rates for active currencies only', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/rates/live?base=usd', headers: as(ctx.ownerId) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.base).toBe('USD');
    expect(body.rates.PKR).toBe('280.5');
    expect(body.rates.XYZ).toBeUndefined();
    expect(body.rates.USD).toBeUndefined();
    const bad = await ctx.app.inject({ method: 'GET', url: '/rates/live?base=1', headers: as(ctx.ownerId) });
    expect(bad.statusCode).toBe(400);
  });
});

describe('milestone 2 workflows', () => {
  let managerId: string;
  let manager: Record<string, string>;
  let member: Record<string, string>;

  beforeAll(async () => {
    managerId = await ctx.addUser('Manager Person', 'Manager');
    manager = as(managerId);
    member = as(memberId);
  });

  it('approval workflow: submitted expenses do not count until approved, and nobody approves their own', async () => {
    const g = await createGrant('Approval grant', '10000.00', { approvalEnabled: true });
    await fund(g, '500.00');
    const submitted = await addExpense(g, '120.00', { user: member, title: 'Train tickets' });
    expect(submitted.statusCode, submitted.body).toBe(201);
    expect(submitted.json().status).toBe('submitted');
    expect((await totals(g)).totals.spent).toBe('0.00');
    const pending = (await ctx.app.inject({ method: 'GET', url: '/approvals', headers: manager })).json();
    expect(pending.map((p: { id: string }) => p.id)).toContain(submitted.json().id);
    const memberTry = await ctx.app.inject({ method: 'POST', url: `/expenses/${submitted.json().id}/review`, headers: member, payload: { decision: 'approved' } });
    expect(memberTry.statusCode).toBe(403);
    const managerOwn = await addExpense(g, '10.00', { user: manager, title: 'Manager lunch' });
    const selfReview = await ctx.app.inject({ method: 'POST', url: `/expenses/${managerOwn.json().id}/review`, headers: manager, payload: { decision: 'approved' } });
    expect(selfReview.statusCode).toBe(403);
    const noReason = await ctx.app.inject({ method: 'POST', url: `/expenses/${submitted.json().id}/review`, headers: manager, payload: { decision: 'rejected' } });
    expect(noReason.statusCode).toBe(400);
    const rejected = await ctx.app.inject({
      method: 'POST',
      url: `/expenses/${submitted.json().id}/review`,
      headers: manager,
      payload: { decision: 'rejected', reason: 'Please attach the ticket' },
    });
    expect(rejected.json().status).toBe('rejected');
    const memberNotes = (await ctx.app.inject({ method: 'GET', url: '/notifications', headers: member })).json();
    expect(memberNotes.items.some((n: { type: string }) => n.type === 'expense.rejected')).toBe(true);
    const resubmit = await ctx.app.inject({ method: 'POST', url: `/expenses/${submitted.json().id}/submit`, headers: member, payload: {} });
    expect(resubmit.json().status).toBe('submitted');
    const approved = await ctx.app.inject({ method: 'POST', url: `/expenses/${submitted.json().id}/review`, headers: manager, payload: { decision: 'approved' } });
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json().status).toBe('approved');
    expect(approved.json().approvals).toHaveLength(2);
    expect((await totals(g)).totals.spent).toBe('120.00');
    const tooBig = await addExpense(g, '450.00', { user: member, title: 'Laptop' });
    expect(tooBig.statusCode).toBe(422);
  });

  it('drafts are private to their author and only count once submitted', async () => {
    const g = await createGrant('Draft grant');
    await fund(g, '300.00');
    const draft = await addExpense(g, '50.00', { user: member, draft: true, title: 'Half finished' });
    expect(draft.json().status).toBe('draft');
    expect((await totals(g)).totals.spent).toBe('0.00');
    const ownerView = await ctx.app.inject({ method: 'GET', url: `/expenses/${draft.json().id}`, headers: owner });
    expect(ownerView.statusCode).toBe(404);
    const list = (await ctx.app.inject({ method: 'GET', url: `/transactions?grantId=${g}`, headers: owner })).json();
    expect(list.items).toHaveLength(1);
    const mine = (await ctx.app.inject({ method: 'GET', url: `/transactions?grantId=${g}`, headers: member })).json();
    expect(mine.items.find((i: { id: string }) => i.id === draft.json().id)?.status).toBe('draft');
    const done = await ctx.app.inject({ method: 'POST', url: `/expenses/${draft.json().id}/submit`, headers: member, payload: {} });
    expect(done.json().status).toBe('recorded');
    expect((await totals(g)).totals.spent).toBe('50.00');
  });

  it('budgets track planned against actual and warn at the organization thresholds', async () => {
    const g = await createGrant('Budget grant');
    await fund(g, '2000.00');
    const denied = await ctx.app.inject({
      method: 'PUT',
      url: `/grants/${g}/budgets`,
      headers: member,
      payload: { items: [{ categoryId: ctx.categories['Transportation']!, plannedAmount: '100' }] },
    });
    expect(denied.statusCode).toBe(403);
    const plan = await ctx.app.inject({
      method: 'PUT',
      url: `/grants/${g}/budgets`,
      headers: owner,
      payload: { items: [{ categoryId: ctx.categories['Transportation']!, plannedAmount: '200.00' }] },
    });
    expect(plan.statusCode, plan.body).toBe(200);
    await addExpense(g, '150.00', { category: 'Transportation', title: 'Flight' });
    const budget = (await ctx.app.inject({ method: 'GET', url: `/grants/${g}/budgets`, headers: member })).json();
    const travel = budget.lines.find((l: { categoryId: string }) => l.categoryId === ctx.categories['Transportation']);
    expect(travel).toMatchObject({ planned: '200.00', actual: '150.00', remaining: '50.00', utilization: 75, level: 'warning' });
    await addExpense(g, '60.00', { category: 'Transportation', title: 'Taxi' });
    const notes = (await ctx.app.inject({ method: 'GET', url: '/notifications', headers: owner })).json();
    const types = notes.items.filter((n: { grantId: string }) => n.grantId === g).map((n: { type: string }) => n.type);
    expect(types).toContain('budget.warning');
    expect(types).toContain('budget.exceeded');
  });

  it('recurring reminders notify when due and move forward when recorded or skipped', async () => {
    const g = await createGrant('Recurring grant');
    await fund(g, '1000.00');
    const denied = await ctx.app.inject({
      method: 'POST',
      url: '/recurring',
      headers: member,
      payload: { grantId: g, title: 'Office rent', amount: '100', currency: 'USD', categoryId: ctx.categories['Hardware']!, frequency: 'monthly', nextDueOn: today() },
    });
    expect(denied.statusCode).toBe(403);
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/recurring',
      headers: owner,
      payload: { grantId: g, title: 'Office rent', amount: '100', currency: 'USD', categoryId: ctx.categories['Hardware']!, frequency: 'monthly', nextDueOn: '2026-01-31' },
    });
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().id as string;
    expect(created.json().isDue).toBe(true);
    const notes = (await ctx.app.inject({ method: 'GET', url: '/notifications', headers: owner })).json();
    expect(notes.items.filter((n: { entityId: string }) => n.entityId === id)).toHaveLength(1);
    const again = (await ctx.app.inject({ method: 'GET', url: '/notifications', headers: owner })).json();
    expect(again.items.filter((n: { entityId: string }) => n.entityId === id)).toHaveLength(1);
    const recorded = await addExpense(g, '100.00', { recurringId: id, title: 'Office rent' });
    expect(recorded.statusCode, recorded.body).toBe(201);
    const after = (await ctx.app.inject({ method: 'GET', url: `/recurring?grantId=${g}`, headers: owner })).json();
    expect(after[0].nextDueOn).toBe('2026-02-28');
    const skipped = await ctx.app.inject({ method: 'POST', url: `/recurring/${id}/skip`, headers: owner });
    expect(skipped.json().nextDueOn).toBe('2026-03-28');
  });

  it('exports Excel, CSV and ZIP files, consolidated reports, and neutralises spreadsheet formulas', async () => {
    const g = await createGrant('Export grant');
    await fund(g, '500.00');
    await addExpense(g, '25.00', { title: '=HYPERLINK("http://evil")', files: [await jpeg(800, 1000)] });
    await addExpense(g, '35.00', { title: 'Plain expense' });
    const csv = await exportReport({ grantId: g, format: 'csv' });
    const csvBody = (await download(csv.id)).body;
    expect(csvBody).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvBody).toContain('Plain expense');
    const xlsx = await exportReport({ grantId: g, format: 'xlsx' });
    expect((await download(xlsx.id)).rawPayload.subarray(0, 2).toString()).toBe('PK');
    const zip = await exportReport({ grantId: g, format: 'zip' });
    expect(zip.status).toBe('completed');
    const zipBody = (await download(zip.id)).rawPayload;
    expect(zipBody.subarray(0, 2).toString()).toBe('PK');
    expect(zipBody.includes(Buffer.from('report.pdf'))).toBe(true);
    expect(zipBody.includes(Buffer.from('receipts/EXP-'))).toBe(true);
    const missing = await exportReport({ grantId: g, format: 'csv', receipt: 'missing' });
    const missingBody = (await download(missing.id)).body;
    expect(missingBody).toContain('Plain expense');
    expect(missingBody).not.toContain('HYPERLINK');
    const all = await exportReport({ format: 'pdf' });
    expect(all.scope).toBe('all');
    expect((await download(all.id)).rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const allXlsx = await exportReport({ format: 'xlsx' });
    expect(allXlsx.status).toBe('completed');
    const zipAll = await ctx.app.inject({ method: 'POST', url: '/reports/export', headers: owner, payload: { format: 'zip' } });
    expect(zipAll.statusCode).toBe(400);
    const otherUser = await ctx.app.inject({ method: 'GET', url: `/reports/exports/${csv.id}/download`, headers: member });
    expect(otherUser.statusCode).toBe(403);
  });
});
