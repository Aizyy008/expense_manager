import type { FastifyInstance } from 'fastify';
import activityRoutes from './activity';
import expenseRoutes from './expenses';
import grantRoutes from './grants';
import orgRoutes from './org';
import referenceRoutes from './reference';
import reportRoutes from './reports';
import roleRoutes from './roles';
import teamRoutes from './team';
import transferRoutes from './transfers';

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  await app.register(orgRoutes);
  await app.register(roleRoutes);
  await app.register(teamRoutes);
  await app.register(referenceRoutes);
  await app.register(grantRoutes);
  await app.register(expenseRoutes);
  await app.register(transferRoutes);
  await app.register(activityRoutes);
  await app.register(reportRoutes);
}
