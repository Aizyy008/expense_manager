import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { emailPreferenceSchema, orgSettingsUpdateSchema, profileUpdateSchema, type Me, type OrgSettings } from '@grantly/shared';
import { withOrg, type Executor } from '../db/client';
import { currencies, organizations, users } from '../db/schema';
import { requirePermission } from '../lib/access';
import { diff, logActivity } from '../lib/activity';
import { badRequest, notFound } from '../lib/errors';
import { computeUsage } from '../lib/usage';

export async function loadOrg(tx: Executor, organizationId: string): Promise<OrgSettings> {
  const [org] = await tx.select().from(organizations).where(eq(organizations.id, organizationId));
  if (!org) throw notFound('Organization');
  return {
    id: org.id,
    name: org.name,
    baseCurrency: org.baseCurrency,
    storageLimitMb: org.storageLimitMb,
    databaseLimitMb: org.databaseLimitMb,
    warnPercent: org.warnPercent,
    criticalPercent: org.criticalPercent,
    keepOriginalReceipts: org.keepOriginalReceipts,
    imageMaxEdge: org.imageMaxEdge,
    imageQuality: org.imageQuality,
  };
}

export default async function orgRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/me', async (req): Promise<Me> => {
    const [organization, pref] = await withOrg(db, req.auth.organizationId, async (tx) => [
      await loadOrg(tx, req.auth.organizationId),
      (await tx.execute<{ email_notifications: boolean }>(sql`select email_notifications from app.users where id = ${req.auth.userId}`))[0],
    ] as const);
    return {
      id: req.auth.userId,
      name: req.auth.name,
      email: req.auth.email,
      role: req.auth.role,
      permissions: req.auth.permissions,
      organization,
      emailNotifications: pref?.email_notifications ?? true,
    };
  });

  app.post('/me/accept-invitation', async (req) =>
    withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx.execute<{ accepted_at: string; invited_at: string | null; newly: boolean }>(sql`
        update app.users set accepted_at = coalesce(accepted_at, now())
        where id = ${req.auth.userId}
        returning accepted_at::text, invited_at::text, (accepted_at = now()) as newly
      `);
      if (row?.invited_at && row.newly) {
        await logActivity(tx, req.auth, {
          action: 'member.accepted',
          entityType: 'user',
          entityId: req.auth.userId,
          summary: `${req.auth.name} accepted the invitation and joined`,
        });
      }
      return { acceptedAt: row?.accepted_at ?? null };
    }),
  );

  app.put('/me/email-preferences', async (req) => {
    const input = emailPreferenceSchema.parse(req.body);
    await withOrg(db, req.auth.organizationId, (tx) =>
      tx.execute(sql`update app.users set email_notifications = ${input.emailNotifications} where id = ${req.auth.userId}`),
    );
    return { emailNotifications: input.emailNotifications };
  });

  app.patch('/me', async (req) => {
    const input = profileUpdateSchema.parse(req.body);
    await withOrg(db, req.auth.organizationId, async (tx) => {
      await tx.update(users).set({ name: input.name }).where(eq(users.id, req.auth.userId));
      await logActivity(tx, req.auth, {
        action: 'member.updated',
        entityType: 'user',
        entityId: req.auth.userId,
        summary: `${req.auth.name} renamed themselves to ${input.name}`,
        before: { name: req.auth.name },
        after: { name: input.name },
      });
    });
    return { ok: true };
  });

  app.get('/settings/organization', async (req) =>
    withOrg(db, req.auth.organizationId, (tx) => loadOrg(tx, req.auth.organizationId)),
  );

  app.patch('/settings/organization', async (req) => {
    requirePermission(req.auth, 'settings.manage');
    const input = orgSettingsUpdateSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const before = await loadOrg(tx, req.auth.organizationId);
      if (input.baseCurrency) {
        const [cur] = await tx
          .select()
          .from(currencies)
          .where(and(eq(currencies.code, input.baseCurrency), eq(currencies.isActive, true)));
        if (!cur) throw badRequest('Please choose an active currency', { baseCurrency: 'Please choose an active currency' });
      }
      const warn = input.warnPercent ?? before.warnPercent;
      const critical = input.criticalPercent ?? before.criticalPercent;
      if (critical <= warn) throw badRequest('Critical level must be above the warning level');
      await tx.update(organizations).set(input).where(eq(organizations.id, req.auth.organizationId));
      const changes = diff(before as unknown as Record<string, unknown>, input);
      if (changes) {
        await logActivity(tx, req.auth, {
          action: 'settings.updated',
          entityType: 'organization',
          entityId: req.auth.organizationId,
          summary: `${req.auth.name} updated organization settings`,
          ...changes,
        });
      }
      return loadOrg(tx, req.auth.organizationId);
    });
  });

  app.get('/settings/usage', async (req) => {
    const org = await withOrg(db, req.auth.organizationId, (tx) => loadOrg(tx, req.auth.organizationId));
    return computeUsage(db, app.deps.env.STORAGE_BUCKET, org);
  });

  app.get('/settings/ping', async () => {
    await db.execute(sql`select 1`);
    return { ok: true };
  });
}
