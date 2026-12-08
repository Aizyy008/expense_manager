import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import nodemailer from 'nodemailer';
import type { Database } from '../db/client';

export type EmailKind = 'invite' | 'access_link' | 'digest' | 'test';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  kind: EmailKind;
  organizationId?: string | null;
}

export interface EmailResult {
  status: 'sent' | 'failed' | 'skipped';
  reason?: string;
}

export interface MailTransport {
  sendMail(message: { from: string; to: string; subject: string; html: string; text: string; messageId?: string }): Promise<{ messageId?: string }>;
}

export interface MailerOptions {
  db: Database;
  log: FastifyBaseLogger;
  transport: MailTransport | null;
  from: string;
  monthlyLimit: number;
  dailyLimit: number;
}

export function smtpTransport(input: { host: string; port: number; user?: string; password?: string }): MailTransport | null {
  if (!input.user || !input.password) return null;
  return nodemailer.createTransport({
    host: input.host,
    port: input.port,
    secure: input.port === 465,
    auth: { user: input.user, pass: input.password.replace(/\s+/g, '') },
    pool: true,
    maxConnections: 2,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

export class Mailer {
  constructor(private readonly opts: MailerOptions) {}

  async enabled(): Promise<boolean> {
    return this.opts.transport !== null;
  }

  async usage(): Promise<{ month: number; day: number; monthlyLimit: number; dailyLimit: number }> {
    const [row] = await this.opts.db.execute<{ month: number; day: number }>(sql`
      select count(*) filter (where created_at >= date_trunc('month', now()))::int as month,
             count(*) filter (where created_at >= date_trunc('day', now()))::int as day
      from app.email_log where status = 'sent'
    `);
    return { month: row?.month ?? 0, day: row?.day ?? 0, monthlyLimit: this.opts.monthlyLimit, dailyLimit: this.opts.dailyLimit };
  }

  async send(message: EmailMessage): Promise<EmailResult> {
    const result = await this.deliver(message).catch((err: unknown) => ({
      status: 'failed' as const,
      reason: err instanceof Error ? err.message.slice(0, 300) : 'Unknown error',
      providerId: undefined,
    }));
    await this.opts.db
      .execute(sql`
        insert into app.email_log (organization_id, to_email, kind, status, reason, provider_id)
        values (${message.organizationId ?? null}, ${message.to}, ${message.kind}, ${result.status}, ${result.reason ?? null}, ${result.providerId ?? null})
      `)
      .catch((err: unknown) => this.opts.log.error({ err }, 'Could not record email'));
    if (result.status === 'failed') this.opts.log.warn({ kind: message.kind, reason: result.reason }, 'Email not delivered');
    return { status: result.status, reason: result.reason };
  }

  private async deliver(message: EmailMessage): Promise<EmailResult & { providerId?: string }> {
    const transport = this.opts.transport;
    if (!transport) return { status: 'skipped', reason: 'Email is not set up' };
    const used = await this.usage();
    if (used.month >= this.opts.monthlyLimit) return { status: 'skipped', reason: 'Monthly email limit reached' };
    if (used.day >= this.opts.dailyLimit) return { status: 'skipped', reason: 'Daily email limit reached' };
    const info = await transport.sendMail({ from: this.opts.from, to: message.to, subject: message.subject, html: message.html, text: message.text });
    return { status: 'sent', providerId: info.messageId };
  }
}

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderEmail(input: { heading: string; intro: string; items?: string[]; action?: { label: string; url: string }; footer: string }): { html: string; text: string } {
  const items = input.items ?? [];
  const html = `<!doctype html><html><body style="margin:0;background:#f7f8fa;font-family:Inter,Segoe UI,Arial,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f8fa;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e5e7eb;border-radius:16px">
<tr><td style="padding:28px 28px 8px"><div style="font-size:15px;font-weight:700;color:#0f766e">Grantly</div>
<h1 style="margin:16px 0 8px;font-size:20px;line-height:1.3">${escape(input.heading)}</h1>
<p style="margin:0;font-size:15px;line-height:1.6;color:#4b5563">${escape(input.intro)}</p></td></tr>
${items.length ? `<tr><td style="padding:12px 28px 0"><ul style="margin:0;padding-left:18px;font-size:14px;line-height:1.7;color:#111827">${items.map((i) => `<li>${escape(i)}</li>`).join('')}</ul></td></tr>` : ''}
${input.action ? `<tr><td style="padding:24px 28px 4px"><a href="${escape(input.action.url)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 20px;border-radius:12px">${escape(input.action.label)}</a></td></tr>` : ''}
<tr><td style="padding:24px 28px 28px;font-size:12px;line-height:1.6;color:#6b7280">${escape(input.footer)}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [input.heading, '', input.intro, ...items.map((i) => `- ${i}`), ...(input.action ? ['', `${input.action.label}: ${input.action.url}`] : []), '', input.footer].join('\n');
  return { html, text };
}
