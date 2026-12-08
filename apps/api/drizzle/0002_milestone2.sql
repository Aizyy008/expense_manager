alter table app.report_exports alter column grant_id drop not null;
alter table app.report_exports drop constraint if exists report_exports_status_check;
alter table app.report_exports add constraint report_exports_status_check check (status in ('pending','running','completed','failed','expired'));
alter table app.report_exports add constraint report_exports_format_check check (format in ('pdf','xlsx','csv','zip'));
alter table app.report_exports
  add column scope text not null default 'grant' check (scope in ('grant','all')),
  add column progress integer not null default 0 check (progress between 0 and 100),
  add column file_name text,
  add column size_bytes bigint,
  add column warnings integer not null default 0,
  add column completed_at timestamptz;
alter table app.report_exports add constraint report_exports_scope_grant check ((scope = 'grant') = (grant_id is not null));
create index report_exports_org_created_idx on app.report_exports (organization_id, created_at desc);

alter table app.recurring_expenses
  add column payment_method_id uuid,
  add column description text,
  add column last_notified_on date,
  add column updated_by uuid,
  add constraint recurring_title_len check (length(title) between 2 and 160),
  add constraint recurring_category_fk foreign key (category_id, organization_id) references app.categories(id, organization_id),
  add constraint recurring_currency_fk foreign key (organization_id, currency) references app.currencies(organization_id, code),
  add constraint recurring_payment_fk foreign key (payment_method_id, organization_id) references app.payment_methods(id, organization_id),
  add constraint recurring_creator_fk foreign key (created_by, organization_id) references app.users(id, organization_id);
alter table app.recurring_expenses alter column category_id set not null;
alter table app.recurring_expenses alter column created_by set not null;
create index recurring_due_idx on app.recurring_expenses (organization_id, next_due_on) where is_active;

alter table app.notifications
  add column grant_id uuid,
  add column entity_type text,
  add column dedupe_key text;
create index notifications_user_idx on app.notifications (user_id, created_at desc);
create unique index notifications_dedupe_uq on app.notifications (user_id, dedupe_key) where dedupe_key is not null;

alter table app.budgets add column updated_by uuid;

create index approvals_expense_idx on app.approvals (expense_id, decided_at desc);
create index expenses_status_idx on app.expenses (organization_id, grant_id, status) where deleted_at is null;


update app.roles
set permissions = array(select distinct unnest(permissions || array['expense.approve','budget.manage','recurring.manage']))
where not is_system and name in ('Admin','Manager');
