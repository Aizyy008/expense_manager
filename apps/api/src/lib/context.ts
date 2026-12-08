import type { SupabaseClient } from '@supabase/supabase-js';
import type { Permission } from '@grantly/shared';
import type { Database } from '../db/client';
import type { Env } from '../env';
import type { EmailDigest } from './email-digest';
import type { Mailer, MailTransport } from './mailer';
import type { ReportJobs } from './report-jobs';
import type { FileStorage } from './storage';

export interface TokenClaims {
  sub: string;
  email?: string;
}

export interface Deps {
  env: Env;
  db: Database;
  storage: FileStorage;
  supabase: SupabaseClient | null;
  verifyToken: (token: string) => Promise<TokenClaims>;
  mailTransport?: MailTransport | null;
}

export interface AuthContext {
  userId: string;
  organizationId: string;
  name: string;
  email: string;
  role: { id: string; name: string; isSystem: boolean };
  permissions: Permission[];
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: Deps;
    reports: ReportJobs;
    mailer: Mailer;
    digest: EmailDigest;
  }
  interface FastifyRequest {
    auth: AuthContext;
  }
}
