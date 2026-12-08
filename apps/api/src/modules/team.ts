import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { inviteSchema, memberUpdateSchema, uuidSchema, type Member } from '@grantly/shared';
import { renderEmail } from '../lib/mailer';
import { withOrg, type Executor } from '../db/client';
import { roles, users } from '../db/schema';
import { requirePermission } from '../lib/access';
import { diff, logActivity } from '../lib/activity';
import { isoOrNull } from '../lib/time';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors';

async function listMembers(app: FastifyInstance, tx: Executor): Promise<Member[]> {
  const rows = await tx.execute<{
    id: string;
    name: string;
    email: string;
    isActive: boolean;
    invitedAt: string | null;
    acceptedAt: string | null;
    roleId: string;
    roleName: string;
    isSystem: boolean;
  }>(sql`
    select u.id, u.name, u.email, u.is_active as "isActive", u.invited_at::text as "invitedAt", u.accepted_at::text as "acceptedAt",
           r.id as "roleId", r.name as "roleName", r.is_system as "isSystem"
    from app.users u join app.roles r on r.id = u.role_id
    order by u.is_active desc, r.is_system desc, u.name asc
  `);
  const signIns = new Map<string, string | null>();
  if (rows.length) {
    try {
      const ids = rows.map((r) => r.id);
      const result = await app.deps.db.execute<{ id: string; last: string | null }>(sql`
        select id, last_sign_in_at::text as last from auth.users
        where id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
      `);
      for (const r of result) signIns.set(r.id, r.last);
    } catch {
      signIns.clear();
    }
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    isActive: r.isActive,
    invitedAt: isoOrNull(r.invitedAt),
    acceptedAt: isoOrNull(r.acceptedAt),
    invitationPending: r.invitedAt !== null && r.acceptedAt === null,
    lastSignInAt: isoOrNull(signIns.get(r.id)),
    role: { id: r.roleId, name: r.roleName, isSystem: r.isSystem },
  }));
}

async function generateLink(
  app: FastifyInstance,
  type: 'invite' | 'recovery',
  email: string,
  name?: string,
): Promise<{ userId: string; link: string }> {
  const supabase = app.deps.supabase;
  if (!supabase) throw new AppError(503, 'AUTH_UNAVAILABLE', 'Authentication service is not configured');
  const base = app.deps.env.WEB_APP_URL.replace(/\/$/, '');
  let result = await supabase.auth.admin.generateLink(
    type === 'invite' ? { type: 'invite', email, options: { data: { name } } } : { type: 'recovery', email },
  );
  let linkType: 'invite' | 'recovery' = type;
  if (result.error && type === 'invite' && /already|registered|exists/i.test(result.error.message)) {
    result = await supabase.auth.admin.generateLink({ type: 'recovery', email });
    linkType = 'recovery';
  }
  if (result.error || !result.data.user || !result.data.properties?.hashed_token) {
    throw new AppError(502, 'AUTH_LINK_FAILED', `Could not create the sign in link: ${result.error?.message ?? 'unknown error'}`);
  }
  const params = new URLSearchParams({ token_hash: result.data.properties.hashed_token, type: linkType });
  return { userId: result.data.user.id, link: `${base}/accept-invite?${params.toString()}` };
}

async function organizationName(app: FastifyInstance, organizationId: string): Promise<string> {
  const [row] = await withOrg(app.deps.db, organizationId, (tx) => tx.execute<{ name: string }>(sql`select name from app.organizations where id = ${organizationId}`));
  return row?.name ?? 'your organization';
}

export default async function teamRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/team', async (req) => withOrg(db, req.auth.organizationId, (tx) => listMembers(app, tx)));

  app.post('/team/invite', { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    requirePermission(req.auth, 'team.manage');
    const input = inviteSchema.parse(req.body);
    const role = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [r] = await tx.select().from(roles).where(eq(roles.id, input.roleId));
      if (!r) throw badRequest('Please choose a role', { roleId: 'Please choose a role' });
      if (r.isSystem) throw forbidden('The owner role cannot be assigned');
      return r;
    });
    const existing = await db.execute(sql`select 1 from app.users where lower(email) = ${input.email}`);
    if (existing.length) throw conflict('This person is already a member');
    const { userId, link } = await generateLink(app, 'invite', input.email, input.name);
    const member = await withOrg(db, req.auth.organizationId, async (tx) => {
      await tx.insert(users).values({
        id: userId,
        organizationId: req.auth.organizationId,
        name: input.name,
        email: input.email,
        roleId: role.id,
        isActive: true,
        invitedAt: new Date().toISOString(),
        createdBy: req.auth.userId,
      });
      await logActivity(tx, req.auth, {
        action: 'member.invited',
        entityType: 'user',
        entityId: userId,
        summary: `${req.auth.name} invited ${input.name} as ${role.name}`,
        after: { name: input.name, email: input.email, role: role.name },
      });
      return (await listMembers(app, tx)).find((m) => m.id === userId)!;
    });
    const orgName = await organizationName(app, req.auth.organizationId);
    const { html, text } = renderEmail({
      heading: `You are invited to ${orgName}`,
      intro: `${req.auth.name} invited you to join ${orgName} on Grantly as ${role.name}. Use the button below to set your password and sign in.`,
      action: { label: 'Accept invitation', url: link },
      footer: 'This link works once and expires soon. If you were not expecting this email you can ignore it.',
    });
    const email = await app.mailer.send({
      to: input.email,
      subject: `${req.auth.name} invited you to ${orgName} on Grantly`,
      html,
      text,
      kind: 'invite',
      organizationId: req.auth.organizationId,
    });
    reply.status(201);
    return { member, inviteLink: link, email };
  });

  app.post('/team/:id/access-link', { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req) => {
    requirePermission(req.auth, 'team.manage');
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const member = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [row] = await tx
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          isActive: users.isActive,
          isSystem: roles.isSystem,
          roleName: roles.name,
          invitedAt: users.invitedAt,
          acceptedAt: users.acceptedAt,
        })
        .from(users)
        .innerJoin(roles, eq(roles.id, users.roleId))
        .where(eq(users.id, id));
      if (!row) throw notFound('Member');
      if (row.isSystem && !req.auth.role.isSystem) throw forbidden();
      if (!row.isActive) throw badRequest('Switch this member on before sending a link');
      const pending = Boolean(row.invitedAt && !row.acceptedAt);
      await logActivity(tx, req.auth, {
        action: 'member.access_link',
        entityType: 'user',
        entityId: id,
        summary: pending ? `${req.auth.name} resent the invitation to ${row.name}` : `${req.auth.name} created a password link for ${row.name}`,
      });
      return { ...row, pending };
    });
    const { link } = await generateLink(app, 'recovery', member.email);
    const orgName = await organizationName(app, req.auth.organizationId);
    const { html, text } = member.pending
      ? renderEmail({
          heading: `Reminder: you are invited to ${orgName}`,
          intro: `${req.auth.name} invited you to join ${orgName} on Grantly as ${member.roleName}. Use the button below to set your password and sign in.`,
          action: { label: 'Accept invitation', url: link },
          footer: 'This link works once and expires soon. If you were not expecting this email you can ignore it.',
        })
      : renderEmail({
          heading: 'Set your Grantly password',
          intro: `${req.auth.name} sent you a link to set a new password for ${orgName} on Grantly.`,
          action: { label: 'Set password', url: link },
          footer: 'This link works once and expires soon. If you did not ask for it you can ignore this email.',
        });
    const email = await app.mailer.send({
      to: member.email,
      subject: member.pending ? `Reminder: ${req.auth.name} invited you to ${orgName} on Grantly` : 'Set your Grantly password',
      html,
      text,
      kind: 'access_link',
      organizationId: req.auth.organizationId,
    });
    return { link, email, pending: member.pending };
  });

  app.patch('/team/:id', async (req) => {
    requirePermission(req.auth, 'team.manage');
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const input = memberUpdateSchema.parse(req.body);
    const result = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [current] = await tx
        .select({
          id: users.id,
          name: users.name,
          roleId: users.roleId,
          isActive: users.isActive,
          isSystem: roles.isSystem,
          invitedAt: users.invitedAt,
          acceptedAt: users.acceptedAt,
        })
        .from(users)
        .innerJoin(roles, eq(roles.id, users.roleId))
        .where(eq(users.id, id));
      if (!current) throw notFound('Member');
      if (current.isSystem) throw forbidden('The owner account cannot be changed here');
      if (input.roleId !== undefined && input.roleId !== current.roleId && current.invitedAt && !current.acceptedAt) {
        throw conflict(`${current.name} has not accepted the invitation yet. You can change the role after they accept.`);
      }
      if (id === req.auth.userId && (input.roleId !== undefined || input.isActive !== undefined)) {
        throw forbidden('You cannot change your own role or switch yourself off');
      }
      if (input.roleId) {
        const [r] = await tx.select().from(roles).where(and(eq(roles.id, input.roleId)));
        if (!r) throw badRequest('Please choose a role');
        if (r.isSystem) throw forbidden('The owner role cannot be assigned');
      }
      const { invitedAt: _invitedAt, acceptedAt: _acceptedAt, ...comparable } = current;
      const changes = diff(comparable as unknown as Record<string, unknown>, input);
      if (!changes) return { current, changed: false };
      await tx.update(users).set(input).where(eq(users.id, id));
      const action =
        input.isActive === false ? 'member.deactivated' : input.isActive === true ? 'member.reactivated' : 'member.updated';
      await logActivity(tx, req.auth, {
        action,
        entityType: 'user',
        entityId: id,
        summary: `${req.auth.name} ${action === 'member.deactivated' ? 'switched off' : action === 'member.reactivated' ? 'switched on' : 'updated'} ${current.name}`,
        ...changes,
      });
      return { current, changed: true };
    });
    if (result.changed && input.isActive !== undefined && app.deps.supabase) {
      await app.deps.supabase.auth.admin
        .updateUserById(id, { ban_duration: input.isActive ? 'none' : '876000h' })
        .catch((err: unknown) => req.log.warn({ err }, 'Could not update auth ban state'));
    }
    return withOrg(db, req.auth.organizationId, async (tx) => (await listMembers(app, tx)).find((m) => m.id === id));
  });
}
