create extension if not exists pgcrypto;

create schema if not exists app;
revoke all on schema app from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema app from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on schema app from authenticated';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'app_rls') then
    create role app_rls nologin noinherit;
  end if;
end $$;

grant app_rls to current_user;
grant usage on schema app to app_rls;

create or replace function app.current_org() returns uuid
language sql stable
as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;

create or replace function app.touch_updated_at() returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end $$;

create table app.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 120),
  base_currency char(3) not null,
  storage_limit_mb integer not null default 1024 check (storage_limit_mb > 0),
  database_limit_mb integer not null default 500 check (database_limit_mb > 0),
  warn_percent integer not null default 70 check (warn_percent between 10 and 99),
  critical_percent integer not null default 90 check (critical_percent between 11 and 100),
  keep_original_receipts boolean not null default false,
  image_max_edge integer not null default 1600 check (image_max_edge between 800 and 4000),
  image_quality integer not null default 75 check (image_quality between 40 and 95),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  check (critical_percent > warn_percent)
);

create table app.roles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references app.organizations(id),
  name text not null check (length(name) between 2 and 60),
  description text,
  is_system boolean not null default false,
  permissions text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (id, organization_id)
);
create unique index roles_org_name_uq on app.roles (organization_id, lower(name));
create unique index roles_org_system_uq on app.roles (organization_id) where is_system;

create table app.users (
  id uuid primary key,
  organization_id uuid not null references app.organizations(id),
  name text not null check (length(name) between 2 and 120),
  email text not null,
  role_id uuid not null,
  is_active boolean not null default true,
  invited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (id, organization_id),
  foreign key (role_id, organization_id) references app.roles(id, organization_id)
);
create unique index users_email_uq on app.users (lower(email));

create table app.currencies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references app.organizations(id),
  code char(3) not null check (code ~ '^[A-Z]{3}$'),
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (organization_id, code)
);

create table app.payment_methods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references app.organizations(id),
  name text not null check (length(name) between 2 and 60),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (id, organization_id)
);
create unique index payment_methods_org_name_uq on app.payment_methods (organization_id, lower(name));

create table app.categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references app.organizations(id),
  name text not null check (length(name) between 2 and 60),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (id, organization_id)
);
create unique index categories_org_name_uq on app.categories (organization_id, lower(name));

create table app.grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references app.organizations(id),
  name text not null check (length(name) between 2 and 120),
  provider text not null,
  reference text,
  description text,
  approved_amount numeric(14,2) not null check (approved_amount >= 0),
  currency char(3) not null,
  spending_currency char(3) not null,
  start_date date not null,
  end_date date not null,
  status text not null check (status in ('upcoming','active','completed','archived')),
  visibility text not null default 'all' check (visibility in ('all','assigned')),
  approval_enabled boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid,
  unique (id, organization_id),
  check (end_date >= start_date),
  foreign key (organization_id, currency) references app.currencies(organization_id, code),
  foreign key (organization_id, spending_currency) references app.currencies(organization_id, code)
);
create unique index grants_org_name_uq on app.grants (organization_id, lower(name));

create table app.grant_members (
  grant_id uuid not null,
  user_id uuid not null,
  organization_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  primary key (grant_id, user_id),
  foreign key (grant_id, organization_id) references app.grants(id, organization_id),
  foreign key (user_id, organization_id) references app.users(id, organization_id)
);

create table app.files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references app.organizations(id),
  grant_id uuid not null,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  width integer,
  height integer,
  uploaded_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz,
  unique (id, organization_id),
  foreign key (grant_id, organization_id) references app.grants(id, organization_id)
);

create table app.grant_funding (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  grant_id uuid not null,
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null,
  exchange_rate numeric(18,8) not null check (exchange_rate > 0),
  amount_reporting numeric(14,2) not null check (amount_reporting >= 0),
  received_on date not null,
  reference text,
  receiving_account text,
  notes text,
  proof_file_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid,
  deleted_at timestamptz,
  deleted_by uuid,
  foreign key (grant_id, organization_id) references app.grants(id, organization_id),
  foreign key (proof_file_id, organization_id) references app.files(id, organization_id)
);
create index grant_funding_grant_idx on app.grant_funding (grant_id) where deleted_at is null;

create table app.expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  grant_id uuid not null,
  category_id uuid not null,
  title text not null check (length(title) between 2 and 160),
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null,
  exchange_rate numeric(18,8) not null check (exchange_rate > 0),
  amount_reporting numeric(14,2) not null check (amount_reporting >= 0),
  spent_on date not null,
  paid_by uuid not null,
  payment_method_id uuid,
  description text,
  status text not null default 'recorded' check (status in ('recorded','draft','submitted','approved','rejected')),
  override_reason text,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid,
  deleted_at timestamptz,
  deleted_by uuid,
  unique (id, organization_id),
  unique (id, grant_id),
  foreign key (grant_id, organization_id) references app.grants(id, organization_id),
  foreign key (category_id, organization_id) references app.categories(id, organization_id),
  foreign key (paid_by, organization_id) references app.users(id, organization_id),
  foreign key (payment_method_id, organization_id) references app.payment_methods(id, organization_id)
);
create unique index expenses_idempotency_uq on app.expenses (created_by, idempotency_key);
create index expenses_grant_idx on app.expenses (grant_id, spent_on desc) where deleted_at is null;
create index expenses_paid_by_idx on app.expenses (paid_by) where deleted_at is null;
create index expenses_title_idx on app.expenses (organization_id, lower(title));

create table app.expense_attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  grant_id uuid not null,
  expense_id uuid not null,
  storage_path text not null unique,
  original_path text,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  width integer,
  height integer,
  uploaded_by uuid not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz,
  foreign key (expense_id, grant_id) references app.expenses(id, grant_id),
  foreign key (expense_id, organization_id) references app.expenses(id, organization_id)
);
create index expense_attachments_expense_idx on app.expense_attachments (expense_id) where deleted_at is null;

create table app.transfers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  grant_id uuid not null,
  recipient_user_id uuid,
  recipient_name text,
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null,
  exchange_rate numeric(18,8) not null check (exchange_rate > 0),
  amount_reporting numeric(14,2) not null check (amount_reporting >= 0),
  sent_on date not null,
  purpose text not null,
  payment_method_id uuid,
  reference text,
  proof_file_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid,
  deleted_at timestamptz,
  deleted_by uuid,
  check ((recipient_user_id is null) <> (recipient_name is null)),
  foreign key (grant_id, organization_id) references app.grants(id, organization_id),
  foreign key (recipient_user_id, organization_id) references app.users(id, organization_id),
  foreign key (payment_method_id, organization_id) references app.payment_methods(id, organization_id),
  foreign key (proof_file_id, organization_id) references app.files(id, organization_id)
);
create index transfers_grant_idx on app.transfers (grant_id) where deleted_at is null;

create table app.budgets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  grant_id uuid not null,
  category_id uuid not null,
  planned_amount numeric(14,2) not null check (planned_amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (grant_id, category_id),
  foreign key (grant_id, organization_id) references app.grants(id, organization_id),
  foreign key (category_id, organization_id) references app.categories(id, organization_id)
);

create table app.approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  expense_id uuid not null,
  reviewer_id uuid not null,
  decision text not null check (decision in ('approved','rejected')),
  reason text,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  foreign key (expense_id, organization_id) references app.expenses(id, organization_id),
  foreign key (reviewer_id, organization_id) references app.users(id, organization_id)
);

create table app.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  grant_id uuid not null,
  category_id uuid,
  title text not null,
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null,
  frequency text not null check (frequency in ('weekly','monthly','quarterly','yearly')),
  next_due_on date not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  foreign key (grant_id, organization_id) references app.grants(id, organization_id)
);

create table app.activity_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references app.organizations(id),
  grant_id uuid,
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  summary text not null,
  before_json jsonb,
  after_json jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index activity_logs_org_idx on app.activity_logs (organization_id, created_at desc);
create index activity_logs_entity_idx on app.activity_logs (entity_id);

create table app.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  type text not null,
  message text not null,
  entity_id uuid,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  foreign key (user_id, organization_id) references app.users(id, organization_id)
);

create table app.report_exports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  grant_id uuid not null,
  requested_by uuid not null,
  format text not null,
  filters_json jsonb not null default '{}',
  status text not null check (status in ('pending','completed','failed')),
  file_path text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  foreign key (grant_id, organization_id) references app.grants(id, organization_id)
);

do $$
declare
  t text;
begin
  foreach t in array array[
    'organizations','roles','users','currencies','payment_methods','categories','grants','grant_members','files',
    'grant_funding','expenses','expense_attachments','transfers','budgets','approvals','recurring_expenses',
    'activity_logs','notifications','report_exports'
  ] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create trigger %I before update on app.%I for each row execute function app.touch_updated_at()', t || '_touch', t);
    if t = 'organizations' then
      execute format('create policy org_isolation on app.%I to app_rls using (id = app.current_org()) with check (id = app.current_org())', t);
    else
      execute format('create policy org_isolation on app.%I to app_rls using (organization_id = app.current_org()) with check (organization_id = app.current_org())', t);
    end if;
  end loop;
end $$;

grant select, update on app.organizations to app_rls;
grant select, insert, update on app.roles, app.users, app.currencies, app.payment_methods, app.categories,
  app.grants, app.files, app.grant_funding, app.expenses, app.expense_attachments, app.transfers,
  app.budgets, app.approvals, app.recurring_expenses, app.notifications, app.report_exports to app_rls;
grant delete on app.roles, app.grant_members, app.budgets to app_rls;
grant select, insert on app.grant_members to app_rls;
grant select, insert on app.activity_logs to app_rls;
grant execute on function app.current_org() to app_rls;

