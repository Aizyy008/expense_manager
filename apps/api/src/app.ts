import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import { MAX_FILES_PER_EXPENSE, MAX_UPLOAD_BYTES } from '@grantly/shared';
import { effectivePermissions } from './lib/access';
import type { AuthContext, Deps } from './lib/context';
import { EmailDigest } from './lib/email-digest';
import { Mailer, smtpTransport } from './lib/mailer';
import { ReportJobs } from './lib/report-jobs';
import { AppError, forbidden, unauthorized } from './lib/errors';
import { registerRoutes } from './modules/routes';

interface UserLookup extends Record<string, unknown> {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  isActive: boolean;
  roleId: string;
  roleName: string;
  isSystem: boolean;
  permissions: string[];
}

async function authenticate(app: FastifyInstance, req: FastifyRequest): Promise<AuthContext> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  const token = header.slice(7).trim();
  if (!token || token.length > 4096) throw unauthorized();
  const claims = await app.deps.verifyToken(token);
  const rows = await app.deps.db.execute<UserLookup>(sql`
    select u.id, u.organization_id as "organizationId", u.name, u.email, u.is_active as "isActive",
           r.id as "roleId", r.name as "roleName", r.is_system as "isSystem", r.permissions
    from app.users u join app.roles r on r.id = u.role_id
    where u.id = ${claims.sub}
  `);
  const user = rows[0];
  if (!user) throw forbidden('Your account is not part of this workspace. Ask an admin to invite you.');
  if (!user.isActive) throw forbidden('Your account has been switched off. Please contact your admin.');
  return {
    userId: user.id,
    organizationId: user.organizationId,
    name: user.name,
    email: user.email,
    role: { id: user.roleId, name: user.roleName, isSystem: user.isSystem },
    permissions: effectivePermissions(user.isSystem, user.permissions),
  };
}

function zodFields(err: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join('.') || '_';
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

export async function buildApp(deps: Deps): Promise<FastifyInstance> {
  const isProd = deps.env.NODE_ENV === 'production';
  const app = Fastify({
    logger:
      deps.env.NODE_ENV === 'test'
        ? false
        : {
            level: deps.env.LOG_LEVEL,
            redact: ['req.headers.authorization', 'req.headers.cookie'],
          },
    trustProxy: isProd,
    bodyLimit: 1024 * 1024,
    requestTimeout: 120_000,
  });

  app.decorate('deps', deps);
  const reports = new ReportJobs({ db: deps.db, storage: deps.storage, log: app.log, dir: deps.env.REPORT_DIR });
  app.decorate('reports', reports);
  app.addHook('onReady', () => reports.start());
  app.addHook('onClose', async () => reports.stop());
  const mailer = new Mailer({
    db: deps.db,
    log: app.log,
    transport: deps.mailTransport ?? smtpTransport({ host: deps.env.SMTP_HOST, port: deps.env.SMTP_PORT, user: deps.env.SMTP_USER, password: deps.env.SMTP_PASSWORD }),
    from: deps.env.EMAIL_FROM ?? (deps.env.SMTP_USER ? `Grantly <${deps.env.SMTP_USER}>` : 'Grantly'),
    monthlyLimit: deps.env.EMAIL_MONTHLY_LIMIT,
    dailyLimit: deps.env.EMAIL_DAILY_LIMIT,
  });
  const digest = new EmailDigest({ db: deps.db, mailer, log: app.log, webAppUrl: deps.env.WEB_APP_URL });
  app.decorate('mailer', mailer);
  app.decorate('digest', digest);
  if (deps.env.NODE_ENV !== 'test') {
    app.addHook('onReady', async () => digest.start());
    app.addHook('onClose', async () => digest.stop());
  }
  app.decorateRequest('auth', undefined as unknown as AuthContext);

  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      cb(null, deps.env.CORS_ORIGINS.includes(origin.replace(/\/$/, '')));
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    exposedHeaders: ['Content-Disposition', 'X-Report-Warnings', 'X-Idempotent-Replay'],
    maxAge: 600,
  });

  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.ip,
    errorResponseBuilder: () => ({
      statusCode: 429,
      error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment and try again.' },
    }),
  });

  await app.register(multipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: MAX_FILES_PER_EXPENSE, fields: 40, fieldSize: 10_000 },
  });

  app.setErrorHandler((rawErr, req, reply) => {
    const err = rawErr as Error & { statusCode?: number; code?: string };
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: { code: err.code, message: err.message, fields: err.fields, details: err.details },
      });
    }
    if (err instanceof ZodError) {
      const fields = zodFields(err);
      return reply.status(400).send({
        error: { code: 'VALIDATION_FAILED', message: Object.values(fields)[0] ?? 'Please check the form', fields },
      });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status === 413 || (err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.status(413).send({ error: { code: 'FILE_TOO_LARGE', message: 'Each file must be 10 MB or smaller' } });
    }
    if ((err as { code?: string }).code === 'FST_FILES_LIMIT') {
      return reply
        .status(400)
        .send({ error: { code: 'TOO_MANY_FILES', message: `You can attach up to ${MAX_FILES_PER_EXPENSE} files at a time` } });
    }
    if (status === 429) return reply.status(429).send(err);
    const pgCode = (err as { code?: string }).code;
    if (pgCode === '23505') {
      return reply.status(409).send({ error: { code: 'DUPLICATE', message: 'A record with these details already exists' } });
    }
    if (pgCode === '23503') {
      return reply.status(400).send({ error: { code: 'INVALID_REFERENCE', message: 'A selected item no longer exists' } });
    }
    if (status >= 400 && status < 500) {
      return reply.status(status).send({ error: { code: 'BAD_REQUEST', message: err.message } });
    }
    req.log.error({ err }, 'Unhandled error');
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong on our side. Please try again.' } });
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  app.get('/health', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async () => ({ ok: true }));
  app.get('/health/db', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async () => {
    await deps.db.execute(sql`select 1`);
    return { ok: true };
  });

  await app.register(async (secured) => {
    secured.addHook('onRequest', async (req) => {
      req.auth = await authenticate(app, req);
    });
    await registerRoutes(secured);
  });

  return app;
}
