import {
  bigint,
  boolean,
  char,
  date,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const app = pgSchema('app');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const money = (name: string) => numeric(name, { precision: 14, scale: 2 });
const rate = (name: string) => numeric(name, { precision: 18, scale: 8 });

const base = {
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
};

export const organizations = app.table('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  baseCurrency: char('base_currency', { length: 3 }).notNull(),
  storageLimitMb: integer('storage_limit_mb').notNull(),
  databaseLimitMb: integer('database_limit_mb').notNull(),
  warnPercent: integer('warn_percent').notNull(),
  criticalPercent: integer('critical_percent').notNull(),
  keepOriginalReceipts: boolean('keep_original_receipts').notNull(),
  imageMaxEdge: integer('image_max_edge').notNull(),
  imageQuality: integer('image_quality').notNull(),
  createdBy: uuid('created_by'),
  ...base,
});

export const roles = app.table('roles', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  isSystem: boolean('is_system').notNull().default(false),
  permissions: text('permissions').array().notNull(),
  createdBy: uuid('created_by'),
  ...base,
});

export const users = app.table('users', {
  id: uuid('id').primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  roleId: uuid('role_id').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  invitedAt: ts('invited_at'),
  acceptedAt: ts('accepted_at'),
  createdBy: uuid('created_by'),
  ...base,
});

export const currencies = app.table('currencies', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  code: char('code', { length: 3 }).notNull(),
  name: text('name').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by'),
  ...base,
});

export const paymentMethods = app.table('payment_methods', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  name: text('name').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdBy: uuid('created_by'),
  ...base,
});

export const categories = app.table('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  name: text('name').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdBy: uuid('created_by'),
  ...base,
});

export const grants = app.table('grants', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  name: text('name').notNull(),
  provider: text('provider').notNull(),
  reference: text('reference'),
  description: text('description'),
  approvedAmount: money('approved_amount').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  spendingCurrency: char('spending_currency', { length: 3 }).notNull(),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  endDate: date('end_date', { mode: 'string' }).notNull(),
  status: text('status').notNull(),
  visibility: text('visibility').notNull().default('all'),
  approvalEnabled: boolean('approval_enabled').notNull().default(false),
  notes: text('notes'),
  createdBy: uuid('created_by').notNull(),
  updatedBy: uuid('updated_by'),
  ...base,
});

export const grantMembers = app.table(
  'grant_members',
  {
    grantId: uuid('grant_id').notNull(),
    userId: uuid('user_id').notNull(),
    organizationId: uuid('organization_id').notNull(),
    createdBy: uuid('created_by'),
    ...base,
  },
  (t) => [primaryKey({ columns: [t.grantId, t.userId] })],
);

export const files = app.table('files', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  storagePath: text('storage_path').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  width: integer('width'),
  height: integer('height'),
  uploadedBy: uuid('uploaded_by').notNull(),
  createdBy: uuid('created_by'),
  deletedAt: ts('deleted_at'),
  ...base,
});

export const grantFunding = app.table('grant_funding', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  amount: money('amount').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  exchangeRate: rate('exchange_rate').notNull(),
  amountReporting: money('amount_reporting').notNull(),
  receivedOn: date('received_on', { mode: 'string' }).notNull(),
  reference: text('reference'),
  receivingAccount: text('receiving_account'),
  notes: text('notes'),
  proofFileId: uuid('proof_file_id'),
  createdBy: uuid('created_by').notNull(),
  updatedBy: uuid('updated_by'),
  deletedAt: ts('deleted_at'),
  deletedBy: uuid('deleted_by'),
  ...base,
});

export const expenses = app.table('expenses', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  categoryId: uuid('category_id').notNull(),
  title: text('title').notNull(),
  amount: money('amount').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  exchangeRate: rate('exchange_rate').notNull(),
  amountReporting: money('amount_reporting').notNull(),
  spentOn: date('spent_on', { mode: 'string' }).notNull(),
  paidBy: uuid('paid_by').notNull(),
  paymentMethodId: uuid('payment_method_id'),
  description: text('description'),
  status: text('status').notNull().default('recorded'),
  overrideReason: text('override_reason'),
  idempotencyKey: uuid('idempotency_key').notNull(),
  createdBy: uuid('created_by').notNull(),
  updatedBy: uuid('updated_by'),
  deletedAt: ts('deleted_at'),
  deletedBy: uuid('deleted_by'),
  ...base,
});

export const expenseAttachments = app.table('expense_attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  expenseId: uuid('expense_id').notNull(),
  storagePath: text('storage_path').notNull(),
  originalPath: text('original_path'),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  width: integer('width'),
  height: integer('height'),
  uploadedBy: uuid('uploaded_by').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdBy: uuid('created_by'),
  deletedAt: ts('deleted_at'),
  ...base,
});

export const transfers = app.table('transfers', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  recipientUserId: uuid('recipient_user_id'),
  recipientName: text('recipient_name'),
  amount: money('amount').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  exchangeRate: rate('exchange_rate').notNull(),
  amountReporting: money('amount_reporting').notNull(),
  sentOn: date('sent_on', { mode: 'string' }).notNull(),
  purpose: text('purpose').notNull(),
  paymentMethodId: uuid('payment_method_id'),
  reference: text('reference'),
  proofFileId: uuid('proof_file_id'),
  createdBy: uuid('created_by').notNull(),
  updatedBy: uuid('updated_by'),
  deletedAt: ts('deleted_at'),
  deletedBy: uuid('deleted_by'),
  ...base,
});

export const activityLogs = app.table('activity_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id'),
  actorId: uuid('actor_id'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: uuid('entity_id'),
  summary: text('summary').notNull(),
  beforeJson: jsonb('before_json'),
  afterJson: jsonb('after_json'),
  createdBy: uuid('created_by'),
  ...base,
});

export const reportExports = app.table('report_exports', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id'),
  scope: text('scope').notNull(),
  requestedBy: uuid('requested_by').notNull(),
  format: text('format').notNull(),
  filtersJson: jsonb('filters_json').notNull(),
  status: text('status').notNull(),
  progress: integer('progress').notNull().default(0),
  filePath: text('file_path'),
  fileName: text('file_name'),
  sizeBytes: bigint('size_bytes', { mode: 'number' }),
  warnings: integer('warnings').notNull().default(0),
  errorMessage: text('error_message'),
  completedAt: ts('completed_at'),
  createdBy: uuid('created_by'),
  ...base,
});

export const budgets = app.table('budgets', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  categoryId: uuid('category_id').notNull(),
  plannedAmount: money('planned_amount').notNull(),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
  ...base,
});

export const approvals = app.table('approvals', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  expenseId: uuid('expense_id').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  decision: text('decision').notNull(),
  reason: text('reason'),
  decidedAt: ts('decided_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
  ...base,
});

export const recurringExpenses = app.table('recurring_expenses', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  categoryId: uuid('category_id').notNull(),
  title: text('title').notNull(),
  amount: money('amount').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  paymentMethodId: uuid('payment_method_id'),
  description: text('description'),
  frequency: text('frequency').notNull(),
  nextDueOn: date('next_due_on', { mode: 'string' }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  lastNotifiedOn: date('last_notified_on', { mode: 'string' }),
  createdBy: uuid('created_by').notNull(),
  updatedBy: uuid('updated_by'),
  ...base,
});

export const notifications = app.table('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  userId: uuid('user_id').notNull(),
  type: text('type').notNull(),
  message: text('message').notNull(),
  entityType: text('entity_type'),
  entityId: uuid('entity_id'),
  grantId: uuid('grant_id'),
  dedupeKey: text('dedupe_key'),
  readAt: ts('read_at'),
  createdBy: uuid('created_by'),
  ...base,
});
