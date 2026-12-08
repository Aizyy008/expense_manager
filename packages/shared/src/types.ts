import type { ExpenseStatus, GrantStatus, GrantVisibility, NotificationType, RecurringFrequency, ReportFormat, TransactionType } from './enums';
import type { Permission } from './permissions';

export type Currency = string;

export interface RoleRef {
  id: string;
  name: string;
  isSystem: boolean;
}

export interface Role extends RoleRef {
  description: string | null;
  permissions: Permission[];
  memberCount: number;
}

export interface CurrencyItem {
  code: string;
  name: string;
  isActive: boolean;
}

export interface PaymentMethodItem {
  id: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
}

export interface OrgSettings {
  id: string;
  name: string;
  baseCurrency: Currency;
  storageLimitMb: number;
  databaseLimitMb: number;
  warnPercent: number;
  criticalPercent: number;
  keepOriginalReceipts: boolean;
  imageMaxEdge: number;
  imageQuality: number;
}

export interface Me {
  id: string;
  name: string;
  email: string;
  role: RoleRef;
  permissions: Permission[];
  organization: OrgSettings;
  emailNotifications: boolean;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  role: RoleRef;
  isActive: boolean;
  invitedAt: string | null;
  acceptedAt: string | null;
  invitationPending: boolean;
  lastSignInAt: string | null;
}

export interface Category {
  id: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
  usageCount: number;
}

export interface Grant {
  id: string;
  name: string;
  provider: string;
  reference: string | null;
  description: string | null;
  approvedAmount: string;
  currency: Currency;
  spendingCurrency: Currency;
  startDate: string;
  endDate: string;
  status: GrantStatus;
  visibility: GrantVisibility;
  approvalEnabled: boolean;
  notes: string | null;
  createdAt: string;
  memberIds: string[];
}

export interface GrantListItem extends Grant {
  totals: Totals;
}

export interface Totals {
  approved: string;
  received: string;
  spent: string;
  transferred: string;
  remaining: string;
  unreceived: string;
  utilization: number;
  /** Amounts actually received and spent in the grant's spending currency, when any funds arrived in it. */
  local?: LocalTotals | null;
}

export interface LocalTotals {
  currency: string;
  /** Amounts recorded in the spending currency, at face value. */
  received: string;
  spent: string;
  transferred: string;
  /** The reporting-currency value of the funds received in the spending currency. */
  receivedReporting: string;
  /** Reporting-currency value of everything recorded in other currencies; shown at the latest market rate. */
  receivedOther: string;
  spentOther: string;
  transferredOther: string;
}

export interface CategoryTotal {
  categoryId: string;
  name: string;
  amount: string;
  count: number;
}

export interface MemberHolding {
  userId: string | null;
  name: string;
  transferred: string;
  spent: string;
  held: string;
}

export interface Summary {
  scope: { grantId: string | null; currency: Currency | null; mixedCurrencies: boolean };
  totals: Totals;
  otherCurrencies: { currency: Currency; totals: Totals }[];
  activeGrants: number;
  missingReceipts: number;
  pendingApprovals: number;
  dueReminders: number;
  byCategory: CategoryTotal[];
  holdings: MemberHolding[];
  recent: TransactionRow[];
  latestFunding: FundingRow[];
}

export interface FundingRow {
  id: string;
  grantId: string;
  grantName: string;
  amount: string;
  currency: Currency;
  exchangeRate: string;
  amountReporting: string;
  receivedOn: string;
  reference: string | null;
  receivingAccount: string | null;
  notes: string | null;
  proofFileId: string | null;
  createdByName: string;
  createdAt: string;
}

export interface Attachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  createdAt: string;
}

export interface TransactionRow {
  id: string;
  type: TransactionType;
  grantId: string;
  grantName: string;
  title: string;
  categoryId: string | null;
  categoryName: string | null;
  amount: string;
  currency: Currency;
  amountReporting: string;
  reportingCurrency: Currency;
  date: string;
  personName: string | null;
  createdByName: string;
  receiptCount: number;
  status: ExpenseStatus | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface Expense {
  id: string;
  grantId: string;
  grantName: string;
  reportingCurrency: Currency;
  title: string;
  amount: string;
  currency: Currency;
  exchangeRate: string;
  amountReporting: string;
  categoryId: string;
  categoryName: string;
  spentOn: string;
  paidBy: string;
  paidByName: string;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  description: string | null;
  status: ExpenseStatus;
  overrideReason: string | null;
  createdBy: string;
  createdByName: string;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  deletedByName: string | null;
  attachments: Attachment[];
  approvalEnabled: boolean;
  approvals: ApprovalEntry[];
  canReview: boolean;
}

export interface Transfer {
  id: string;
  grantId: string;
  grantName: string;
  recipientUserId: string | null;
  recipientName: string;
  reportingCurrency: Currency;
  amount: string;
  currency: Currency;
  exchangeRate: string;
  amountReporting: string;
  sentOn: string;
  purpose: string;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  reference: string | null;
  proofFileId: string | null;
  createdByName: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface ActivityEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  grantId: string | null;
  grantName: string | null;
  actorName: string;
  summary: string;
  changes: { field: string; before: unknown; after: unknown }[];
  createdAt: string;
}

export interface Usage {
  storage: { usedBytes: number; limitBytes: number; ratio: number; files: number };
  database: { usedBytes: number; limitBytes: number; ratio: number };
  uploadsBlocked: boolean;
  level: 'ok' | 'warning' | 'critical' | 'full';
}

export interface ReportExportRecord {
  id: string;
  scope: 'grant' | 'all';
  grantId: string | null;
  grantName: string | null;
  format: ReportFormat;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'expired';
  progress: number;
  fileName: string | null;
  sizeBytes: number | null;
  warnings: number;
  requestedByName: string;
  filters: Record<string, unknown>;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ApprovalEntry {
  id: string;
  decision: 'approved' | 'rejected';
  reason: string | null;
  reviewerName: string;
  decidedAt: string;
}

export interface BudgetLine {
  categoryId: string;
  categoryName: string;
  isActive: boolean;
  planned: string | null;
  actual: string;
  pending: string;
  remaining: string | null;
  utilization: number | null;
  level: 'none' | 'ok' | 'warning' | 'critical' | 'over';
}

export interface GrantBudget {
  grantId: string;
  currency: Currency;
  warnPercent: number;
  criticalPercent: number;
  totalPlanned: string;
  totalActual: string;
  unbudgetedActual: string;
  lines: BudgetLine[];
}

export interface RecurringItem {
  id: string;
  grantId: string;
  grantName: string;
  title: string;
  amount: string;
  currency: Currency;
  categoryId: string;
  categoryName: string;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  description: string | null;
  frequency: RecurringFrequency;
  nextDueOn: string;
  isActive: boolean;
  isDue: boolean;
  createdByName: string;
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  message: string;
  entityType: string | null;
  entityId: string | null;
  grantId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  items: NotificationItem[];
  unread: number;
}

export interface PendingApproval {
  id: string;
  grantId: string;
  grantName: string;
  title: string;
  amount: string;
  currency: Currency;
  amountReporting: string;
  reportingCurrency: Currency;
  categoryName: string;
  spentOn: string;
  paidByName: string;
  createdBy: string;
  createdByName: string;
  receiptCount: number;
  submittedAt: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

export interface LiveRates {
  base: string;
  rates: Record<string, string>;
  updatedAt: string;
  nextUpdateAt: string;
  source: string;
}
