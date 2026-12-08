export const PERMISSION_CATALOG = [
  { key: 'grant.create', group: 'Grants', label: 'Create grants' },
  { key: 'grant.update', group: 'Grants', label: 'Edit grants and their visibility' },
  { key: 'grant.viewAll', group: 'Grants', label: 'See every grant, including restricted ones' },
  { key: 'funding.create', group: 'Funding', label: 'Record funds received' },
  { key: 'funding.delete', group: 'Funding', label: 'Delete funding entries' },
  { key: 'expense.create', group: 'Expenses', label: 'Add expenses' },
  { key: 'expense.setPaidBy', group: 'Expenses', label: 'Record expenses paid by other members' },
  { key: 'expense.editOwn', group: 'Expenses', label: 'Edit own expenses' },
  { key: 'expense.editAny', group: 'Expenses', label: 'Edit any expense' },
  { key: 'expense.deleteOwn', group: 'Expenses', label: 'Delete own expenses' },
  { key: 'expense.deleteAny', group: 'Expenses', label: 'Delete any expense' },
  { key: 'expense.restore', group: 'Expenses', label: 'Restore deleted records' },
  { key: 'expense.overrideFunds', group: 'Expenses', label: 'Override insufficient funds with a reason' },
  { key: 'expense.approve', group: 'Expenses', label: 'Approve or reject submitted expenses' },
  { key: 'budget.manage', group: 'Grants', label: 'Plan category budgets for grants' },
  { key: 'recurring.manage', group: 'Expenses', label: 'Manage recurring expense reminders' },
  { key: 'transfer.create', group: 'Transfers', label: 'Record money transfers' },
  { key: 'transfer.delete', group: 'Transfers', label: 'Delete transfers' },
  { key: 'report.export', group: 'Reports', label: 'Export reports' },
  { key: 'activity.view', group: 'Reports', label: 'View activity history' },
  { key: 'category.manage', group: 'Administration', label: 'Manage categories, currencies and payment methods' },
  { key: 'team.manage', group: 'Administration', label: 'Invite and manage team members' },
  { key: 'settings.manage', group: 'Administration', label: 'View usage and change organization settings' },
] as const;

export type Permission = (typeof PERMISSION_CATALOG)[number]['key'];

export const PERMISSION_KEYS = PERMISSION_CATALOG.map((p) => p.key) as Permission[];

export function isPermission(value: string): value is Permission {
  return (PERMISSION_KEYS as string[]).includes(value);
}

export function can(permissions: readonly string[] | undefined | null, permission: Permission): boolean {
  return Boolean(permissions?.includes(permission));
}
