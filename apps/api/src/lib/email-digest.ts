import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../db/client';
import { renderEmail, type Mailer } from './mailer';

const EMAIL_TYPES = ['expense.submitted', 'expense.approved', 'expense.rejected', 'budget.warning', 'budget.exceeded', 'recurring.due'];
const INTERVAL_MS = 5 * 60 * 1000;

type Claimed = Record<string, unknown> & {
  user_id: string;
  organization_id: string;
  email: string;
  name: string;
  org_name: string;
  ids: string[];
  messages: string[];
};

export class EmailDigest {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly deps: { db: Database; mailer: Mailer; log: FastifyBaseLogger; webAppUrl: string }) {}

  start(): void {
    this.timer = setInterval(() => void this.run(), INTERVAL_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const { db, mailer } = this.deps;
      await db.execute(sql`
        update app.notifications n set emailed_at = now(), email_status = 'skipped'
        where n.emailed_at is null
          and (n.created_at < now() - interval '1 day'
               or n.type <> all(${`{${EMAIL_TYPES.join(',')}}`}::text[])
               or exists (select 1 from app.users u where u.id = n.user_id and (not u.is_active or not u.email_notifications)))
      `);
      if (!(await mailer.enabled())) return 0;
      const groups = await db.execute<Claimed>(sql`
        with claimed as (
          update app.notifications n set emailed_at = now()
          where n.id in (select id from app.notifications where emailed_at is null order by created_at limit 200 for update skip locked)
          returning n.id, n.user_id, n.organization_id, n.message, n.created_at
        )
        select c.user_id, c.organization_id, u.email, u.name, o.name as org_name,
               array_agg(c.id order by c.created_at) as ids, array_agg(c.message order by c.created_at) as messages
        from claimed c
        join app.users u on u.id = c.user_id
        join app.organizations o on o.id = c.organization_id
        group by c.user_id, c.organization_id, u.email, u.name, o.name
      `);
      const base = this.deps.webAppUrl.replace(/\/$/, '');
      for (const g of groups) {
        const count = g.messages.length;
        const { html, text } = renderEmail({
          heading: count === 1 ? 'You have a new update' : `You have ${count} new updates`,
          intro: `Hello ${g.name.split(' ')[0]}, here is what happened in ${g.org_name}.`,
          items: g.messages.slice(0, 20),
          action: { label: 'Open Grantly', url: `${base}/notifications` },
          footer: 'You get these emails because email updates are switched on in your Grantly profile. You can switch them off there at any time.',
        });
        const result = await mailer.send({
          to: g.email,
          subject: count === 1 ? `Grantly: ${g.messages[0]!.slice(0, 80)}` : `Grantly: ${count} new updates`,
          html,
          text,
          kind: 'digest',
          organizationId: g.organization_id,
        });
        await db.execute(sql`update app.notifications set email_status = ${result.status} where id = any(${`{${g.ids.join(',')}}`}::uuid[])`);
      }
      return groups.length;
    } catch (err) {
      this.deps.log.error({ err }, 'Email digest failed');
      return 0;
    } finally {
      this.running = false;
    }
  }
}
