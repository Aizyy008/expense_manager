import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { roleUpsertSchema, uuidSchema, type Role } from '@grantly/shared';
import { withOrg, type Executor } from '../db/client';
import { roles } from '../db/schema';
import { effectivePermissions, requireOwner } from '../lib/access';
import { logActivity } from '../lib/activity';
import { conflict, forbidden, notFound } from '../lib/errors';

async function listRoles(tx: Executor): Promise<Role[]> {
  const rows = await tx.execute<{
    id: string;
    name: string;
    description: string | null;
    isSystem: boolean;
    permissions: string[];
    memberCount: number;
  }>(sql`
    select r.id, r.name, r.description, r.is_system as "isSystem", r.permissions,
           (select count(*)::int from app.users u where u.role_id = r.id) as "memberCount"
    from app.roles r
    order by r.is_system desc, r.name asc
  `);
  return rows.map((r) => ({ ...r, permissions: effectivePermissions(r.isSystem, r.permissions) }));
}

export default async function roleRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/roles', async (req) => withOrg(db, req.auth.organizationId, listRoles));

  app.post('/roles', async (req, reply) => {
    requireOwner(req.auth);
    const input = roleUpsertSchema.parse(req.body);
    const role = await withOrg(db, req.auth.organizationId, async (tx) => {
      const [created] = await tx
        .insert(roles)
        .values({
          organizationId: req.auth.organizationId,
          name: input.name,
          description: input.description ?? null,
          permissions: input.permissions,
          createdBy: req.auth.userId,
        })
        .returning();
      await logActivity(tx, req.auth, {
        action: 'role.created',
        entityType: 'role',
        entityId: created!.id,
        summary: `${req.auth.name} created the role ${input.name}`,
        after: { name: input.name, permissions: input.permissions },
      });
      return created!;
    });
    reply.status(201);
    return role;
  });

  app.patch('/roles/:id', async (req) => {
    requireOwner(req.auth);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const input = roleUpsertSchema.parse(req.body);
    return withOrg(db, req.auth.organizationId, async (tx) => {
      const [existing] = await tx.select().from(roles).where(eq(roles.id, id));
      if (!existing) throw notFound('Role');
      if (existing.isSystem) throw forbidden('The owner role always has full access and cannot be changed');
      await tx
        .update(roles)
        .set({ name: input.name, description: input.description ?? null, permissions: input.permissions })
        .where(eq(roles.id, id));
      await logActivity(tx, req.auth, {
        action: 'role.updated',
        entityType: 'role',
        entityId: id,
        summary: `${req.auth.name} updated the role ${input.name}`,
        before: { name: existing.name, permissions: existing.permissions },
        after: { name: input.name, permissions: input.permissions },
      });
      return (await listRoles(tx)).find((r) => r.id === id);
    });
  });

  app.delete('/roles/:id', async (req) => {
    requireOwner(req.auth);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    await withOrg(db, req.auth.organizationId, async (tx) => {
      const [existing] = await tx.select().from(roles).where(eq(roles.id, id));
      if (!existing) throw notFound('Role');
      if (existing.isSystem) throw forbidden('The owner role cannot be deleted');
      const [{ count } = { count: 0 }] = await tx.execute<{ count: number }>(
        sql`select count(*)::int as count from app.users where role_id = ${id}`,
      );
      if (count > 0) throw conflict('Move the members of this role to another role before deleting it');
      await tx.delete(roles).where(and(eq(roles.id, id), eq(roles.isSystem, false)));
      await logActivity(tx, req.auth, {
        action: 'role.deleted',
        entityType: 'role',
        entityId: id,
        summary: `${req.auth.name} deleted the role ${existing.name}`,
        before: { name: existing.name, permissions: existing.permissions },
      });
    });
    return { ok: true };
  });
}
