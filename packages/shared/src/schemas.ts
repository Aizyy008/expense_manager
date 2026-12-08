import { z } from 'zod';
import { GRANT_STATUSES, GRANT_VISIBILITIES, RECEIPT_FILTERS, RECURRING_FREQUENCIES, REPORT_FORMATS, TRANSACTION_TYPES } from './enums';
import { PERMISSION_KEYS } from './permissions';

const trimmed = (max: number) => z.string().trim().max(max, `Please keep this under ${max} characters`);

const optionalText = (max: number) =>
  z
    .union([trimmed(max), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v === '' ? null : v));

export const moneySchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(/,/g, ''))
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Please enter a valid amount with at most two decimals')
  .refine((v) => Number(v) > 0, 'Please enter an amount greater than zero');

export const nonNegativeMoneySchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(/,/g, ''))
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Please enter a valid amount with at most two decimals');

export const rateSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(/,/g, ''))
  .refine((v) => /^\d{1,10}(\.\d{1,8})?$/.test(v), 'Please enter a valid exchange rate')
  .refine((v) => Number(v) > 0, 'Exchange rate must be greater than zero');

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Please enter a valid date')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Please enter a valid date');

export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Please choose a currency');
export const uuidSchema = z.string().uuid('Invalid identifier');

export const grantCreateSchema = z
  .object({
    name: trimmed(120).min(2, 'Please enter a grant name'),
    provider: trimmed(120).min(2, 'Please enter the funding organization'),
    reference: optionalText(120),
    description: optionalText(2000),
    approvedAmount: nonNegativeMoneySchema,
    currency: currencySchema,
    spendingCurrency: currencySchema,
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    status: z.enum(GRANT_STATUSES),
    visibility: z.enum(GRANT_VISIBILITIES).default('all'),
    approvalEnabled: z.boolean().default(false),
    notes: optionalText(4000),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'End date must be on or after the start date', path: ['endDate'] });
export type GrantCreateInput = z.input<typeof grantCreateSchema>;

export const grantUpdateSchema = z
  .object({
    name: trimmed(120).min(2, 'Please enter a grant name'),
    provider: trimmed(120).min(2, 'Please enter the funding organization'),
    reference: optionalText(120),
    description: optionalText(2000),
    approvedAmount: nonNegativeMoneySchema,
    spendingCurrency: currencySchema,
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    status: z.enum(GRANT_STATUSES),
    visibility: z.enum(GRANT_VISIBILITIES),
    approvalEnabled: z.boolean(),
    notes: optionalText(4000),
  })
  .partial()
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, {
    message: 'End date must be on or after the start date',
    path: ['endDate'],
  });
export type GrantUpdateInput = z.input<typeof grantUpdateSchema>;

export const grantMembersSchema = z.object({ userIds: z.array(uuidSchema).max(200) });

export const fundingCreateSchema = z.object({
  amount: moneySchema,
  currency: currencySchema,
  exchangeRate: rateSchema.optional(),
  receivedOn: isoDateSchema,
  reference: optionalText(120),
  receivingAccount: optionalText(120),
  notes: optionalText(1000),
});
export type FundingCreateInput = z.input<typeof fundingCreateSchema>;

export const expenseCreateSchema = z.object({
  grantId: uuidSchema,
  title: trimmed(160).min(2, 'Please enter a title'),
  amount: moneySchema,
  currency: currencySchema,
  exchangeRate: rateSchema.optional(),
  categoryId: uuidSchema,
  spentOn: isoDateSchema,
  paidBy: uuidSchema.optional(),
  paymentMethodId: uuidSchema.optional().nullable(),
  description: optionalText(2000),
  idempotencyKey: uuidSchema,
  overrideReason: optionalText(500),
  asDraft: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => v === true || v === 'true'),
  recurringId: uuidSchema.optional(),
});
export type ExpenseCreateInput = z.input<typeof expenseCreateSchema>;

export const expenseUpdateSchema = z
  .object({
    title: trimmed(160).min(2, 'Please enter a title'),
    amount: moneySchema,
    currency: currencySchema,
    exchangeRate: rateSchema,
    categoryId: uuidSchema,
    spentOn: isoDateSchema,
    paidBy: uuidSchema,
    paymentMethodId: uuidSchema.nullable(),
    description: optionalText(2000),
    overrideReason: optionalText(500),
  })
  .partial();
export type ExpenseUpdateInput = z.input<typeof expenseUpdateSchema>;

export const transferCreateSchema = z
  .object({
    grantId: uuidSchema,
    recipientUserId: uuidSchema.optional().nullable(),
    recipientName: optionalText(120),
    amount: moneySchema,
    currency: currencySchema,
    exchangeRate: rateSchema.optional(),
    sentOn: isoDateSchema,
    purpose: trimmed(300).min(2, 'Please enter the purpose'),
    paymentMethodId: uuidSchema.optional().nullable(),
    reference: optionalText(120),
  })
  .refine((v) => Boolean(v.recipientUserId) !== Boolean(v.recipientName), {
    message: 'Choose a team member or enter a recipient name',
    path: ['recipientName'],
  });
export type TransferCreateInput = z.input<typeof transferCreateSchema>;

export const categoryCreateSchema = z.object({ name: trimmed(60).min(2, 'Please enter a category name') });
export const categoryUpdateSchema = z
  .object({
    name: trimmed(60).min(2, 'Please enter a category name'),
    isActive: z.boolean(),
    sortOrder: z.number().int().min(0).max(1000),
  })
  .partial();

export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('Please enter a valid email address'),
  name: trimmed(120).min(2, 'Please enter a name'),
  roleId: uuidSchema,
});
export type InviteInput = z.input<typeof inviteSchema>;

export const memberUpdateSchema = z
  .object({
    name: trimmed(120).min(2, 'Please enter a name'),
    roleId: uuidSchema,
    isActive: z.boolean(),
  })
  .partial();

export const emailPreferenceSchema = z.object({ emailNotifications: z.boolean() });
export const profileUpdateSchema = z.object({ name: trimmed(120).min(2, 'Please enter a name') });

const optionalUuidQuery = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(uuidSchema.optional());

const optionalDateQuery = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(isoDateSchema.optional());

const optionalMoneyQuery = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(nonNegativeMoneySchema.optional());

export const transactionQuerySchema = z.object({
  grantId: optionalUuidQuery,
  categoryId: optionalUuidQuery,
  memberId: optionalUuidQuery,
  type: z.enum(TRANSACTION_TYPES).optional().or(z.literal('').transform(() => undefined)),
  from: optionalDateQuery,
  to: optionalDateQuery,
  minAmount: optionalMoneyQuery,
  maxAmount: optionalMoneyQuery,
  receipt: z.enum(RECEIPT_FILTERS).default('any'),
  q: z.string().trim().max(100).optional(),
  deleted: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type TransactionQuery = z.infer<typeof transactionQuerySchema>;

export const reportExportSchema = z
  .object({
    grantId: uuidSchema.optional(),
    format: z.enum(REPORT_FORMATS),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    categoryId: uuidSchema.optional(),
    memberId: uuidSchema.optional(),
    receipt: z.enum(RECEIPT_FILTERS).default('any'),
  })
  .refine((v) => !v.from || !v.to || v.to >= v.from, { message: 'End date must be after start date', path: ['to'] })
  .refine((v) => v.grantId || v.format !== 'zip', { message: 'Choose a grant for a ZIP with receipts', path: ['grantId'] });
export type ReportExportInput = z.input<typeof reportExportSchema>;

export const roleUpsertSchema = z.object({
  name: trimmed(60).min(2, 'Please enter a role name'),
  description: optionalText(300),
  permissions: z
    .array(z.string())
    .max(100)
    .refine((list) => list.every((p) => (PERMISSION_KEYS as string[]).includes(p)), 'Unknown permission')
    .transform((list) => Array.from(new Set(list))),
});
export type RoleUpsertInput = z.input<typeof roleUpsertSchema>;

export const currencyCreateSchema = z.object({
  code: currencySchema,
  name: trimmed(60).min(2, 'Please enter the currency name'),
});
export const currencyUpdateSchema = z
  .object({ name: trimmed(60).min(2, 'Please enter the currency name'), isActive: z.boolean() })
  .partial();

export const paymentMethodCreateSchema = z.object({ name: trimmed(60).min(2, 'Please enter a name') });
export const paymentMethodUpdateSchema = z
  .object({
    name: trimmed(60).min(2, 'Please enter a name'),
    isActive: z.boolean(),
    sortOrder: z.number().int().min(0).max(1000),
  })
  .partial();

export const orgSettingsUpdateSchema = z
  .object({
    name: trimmed(120).min(2, 'Please enter the organization name'),
    baseCurrency: currencySchema,
    storageLimitMb: z.number().int().min(50).max(1_000_000),
    databaseLimitMb: z.number().int().min(50).max(1_000_000),
    warnPercent: z.number().int().min(10).max(99),
    criticalPercent: z.number().int().min(11).max(100),
    keepOriginalReceipts: z.boolean(),
    imageMaxEdge: z.number().int().min(800).max(4000),
    imageQuality: z.number().int().min(40).max(95),
  })
  .partial()
  .refine((v) => !v.warnPercent || !v.criticalPercent || v.criticalPercent > v.warnPercent, {
    message: 'Critical level must be above the warning level',
    path: ['criticalPercent'],
  });
export type OrgSettingsUpdateInput = z.input<typeof orgSettingsUpdateSchema>;

export const expenseSubmitSchema = z.object({ overrideReason: optionalText(500) });

export const approvalDecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  reason: optionalText(500),
  overrideReason: optionalText(500),
}).refine((v) => v.decision === 'approved' || Boolean(v.reason && v.reason.length >= 3), {
  message: 'Please tell the submitter why it was rejected',
  path: ['reason'],
});
export type ApprovalDecisionInput = z.input<typeof approvalDecisionSchema>;

export const budgetsUpsertSchema = z.object({
  items: z
    .array(z.object({ categoryId: uuidSchema, plannedAmount: nonNegativeMoneySchema }))
    .max(200)
    .refine((list) => new Set(list.map((i) => i.categoryId)).size === list.length, 'Each category can appear only once'),
});
export type BudgetsUpsertInput = z.input<typeof budgetsUpsertSchema>;

export const recurringCreateSchema = z.object({
  grantId: uuidSchema,
  title: trimmed(160).min(2, 'Please enter a title'),
  amount: moneySchema,
  currency: currencySchema,
  categoryId: uuidSchema,
  paymentMethodId: uuidSchema.optional().nullable(),
  description: optionalText(1000),
  frequency: z.enum(RECURRING_FREQUENCIES),
  nextDueOn: isoDateSchema,
});
export type RecurringCreateInput = z.input<typeof recurringCreateSchema>;

export const recurringUpdateSchema = z
  .object({
    title: trimmed(160).min(2, 'Please enter a title'),
    amount: moneySchema,
    currency: currencySchema,
    categoryId: uuidSchema,
    paymentMethodId: uuidSchema.nullable(),
    description: optionalText(1000),
    frequency: z.enum(RECURRING_FREQUENCIES),
    nextDueOn: isoDateSchema,
    isActive: z.boolean(),
  })
  .partial();
export type RecurringUpdateInput = z.input<typeof recurringUpdateSchema>;
