create table if not exists app.email_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references app.organizations(id) on delete set null,
  to_email text not null,
  kind text not null check (kind in ('invite', 'access_link', 'digest', 'test')),
  status text not null check (status in ('sent', 'failed', 'skipped')),
  reason text,
  provider_id text,
  created_at timestamptz not null default now()
);
create index if not exists email_log_created_idx on app.email_log (created_at desc);
revoke all on app.email_log from public;

alter table app.users add column if not exists email_notifications boolean not null default true;
alter table app.notifications add column if not exists emailed_at timestamptz;
alter table app.notifications add column if not exists email_status text check (email_status in ('sent', 'failed', 'skipped'));
create index if not exists notifications_email_pending_idx on app.notifications (created_at) where emailed_at is null;
