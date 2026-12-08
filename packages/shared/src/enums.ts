export const GRANT_STATUSES = ['upcoming', 'active', 'completed', 'archived'] as const;
export type GrantStatus = (typeof GRANT_STATUSES)[number];

export const GRANT_STATUS_LABELS: Record<GrantStatus, string> = {
  upcoming: 'Upcoming',
  active: 'Active',
  completed: 'Completed',
  archived: 'Archived',
};

export const GRANT_VISIBILITIES = ['all', 'assigned'] as const;
export type GrantVisibility = (typeof GRANT_VISIBILITIES)[number];

export const EXPENSE_STATUSES = ['recorded', 'draft', 'submitted', 'approved', 'rejected'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const TRANSACTION_TYPES = ['expense', 'funding', 'transfer'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const RECEIPT_FILTERS = ['any', 'attached', 'missing'] as const;
export type ReceiptFilter = (typeof RECEIPT_FILTERS)[number];

export const RECEIPT_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ATTACHMENT_MIME = [...RECEIPT_IMAGE_MIME, 'application/pdf'] as const;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_FILES_PER_EXPENSE = 10;

export const EXPENSE_STATUS_LABELS: Record<ExpenseStatus, string> = {
  recorded: 'Recorded',
  draft: 'Draft',
  submitted: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const REPORT_FORMATS = ['pdf', 'xlsx', 'csv', 'zip'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export const REPORT_FORMAT_LABELS: Record<ReportFormat, string> = {
  pdf: 'PDF with receipts',
  xlsx: 'Excel workbook',
  csv: 'CSV spreadsheet',
  zip: 'ZIP (PDF, CSV and original receipts)',
};

export const RECURRING_FREQUENCIES = ['weekly', 'monthly', 'quarterly', 'yearly'] as const;
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];

export const RECURRING_FREQUENCY_LABELS: Record<RecurringFrequency, string> = {
  weekly: 'Every week',
  monthly: 'Every month',
  quarterly: 'Every 3 months',
  yearly: 'Every year',
};

export const NOTIFICATION_TYPES = [
  'expense.submitted',
  'expense.approved',
  'expense.rejected',
  'budget.warning',
  'budget.exceeded',
  'recurring.due',
  'report.ready',
  'report.failed',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
