import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type {
  ActivityEntry,
  Category,
  CurrencyItem,
  Expense,
  FundingRow,
  GrantListItem,
  Member,
  OrgSettings,
  Paged,
  PaymentMethodItem,
  ReportExportRecord,
  Role,
  Summary,
  TransactionRow,
  Transfer,
  Usage,
} from '@grantly/shared';
import { api } from '@/lib/api';

export const keys = {
  grants: ['grants'] as const,
  grant: (id: string) => ['grants', id] as const,
  summary: (grantId: string | null) => ['summary', grantId ?? 'all'] as const,
  funding: (grantId: string) => ['funding', grantId] as const,
  rates: (grantId: string) => ['rates', grantId] as const,
  categories: ['categories'] as const,
  currencies: ['currencies'] as const,
  paymentMethods: ['payment-methods'] as const,
  team: ['team'] as const,
  roles: ['roles'] as const,
  transactions: (q: object) => ['transactions', q] as const,
  expense: (id: string) => ['expense', id] as const,
  transfer: (id: string) => ['transfer', id] as const,
  activity: (q: object) => ['activity', q] as const,
  usage: ['usage'] as const,
  org: ['org'] as const,
  exports: ['exports'] as const,
};

export const financialKeys = [['grants'], ['summary'], ['funding'], ['transactions'], ['activity'], ['expense'], ['transfer'], ['usage'], ['rates']];

export const useGrants = () => useQuery({ queryKey: keys.grants, queryFn: () => api.get<GrantListItem[]>('/grants') });
export const useGrant = (id: string | undefined) =>
  useQuery({ queryKey: keys.grant(id ?? ''), queryFn: () => api.get<GrantListItem>(`/grants/${id}`), enabled: Boolean(id) });
export const useSummary = (grantId: string | null) =>
  useQuery({
    queryKey: keys.summary(grantId),
    queryFn: () => api.get<Summary>('/summary', { grantId: grantId ?? undefined }),
    placeholderData: keepPreviousData,
  });
export const useFunding = (grantId: string | undefined) =>
  useQuery({ queryKey: keys.funding(grantId ?? ''), queryFn: () => api.get<FundingRow[]>(`/grants/${grantId}/funding`), enabled: Boolean(grantId) });
export const useRates = (grantId: string | undefined) =>
  useQuery({ queryKey: keys.rates(grantId ?? ''), queryFn: () => api.get<Record<string, string>>(`/grants/${grantId}/rates`), enabled: Boolean(grantId) });
export const useCategories = () => useQuery({ queryKey: keys.categories, queryFn: () => api.get<Category[]>('/categories'), staleTime: 60_000 });
export const useCurrencies = () => useQuery({ queryKey: keys.currencies, queryFn: () => api.get<CurrencyItem[]>('/currencies'), staleTime: 60_000 });
export const usePaymentMethods = () =>
  useQuery({ queryKey: keys.paymentMethods, queryFn: () => api.get<PaymentMethodItem[]>('/payment-methods'), staleTime: 60_000 });
export const useTeam = () => useQuery({ queryKey: keys.team, queryFn: () => api.get<Member[]>('/team'), staleTime: 30_000 });
export const useRoles = () => useQuery({ queryKey: keys.roles, queryFn: () => api.get<Role[]>('/roles') });
export const useTransactions = (q: Record<string, string | number | undefined>) =>
  useQuery({ queryKey: keys.transactions(q), queryFn: () => api.get<Paged<TransactionRow>>('/transactions', q), placeholderData: keepPreviousData });
export const useExpense = (id: string | undefined) =>
  useQuery({ queryKey: keys.expense(id ?? ''), queryFn: () => api.get<Expense>(`/expenses/${id}`), enabled: Boolean(id) });
export const useTransfer = (id: string | undefined) =>
  useQuery({ queryKey: keys.transfer(id ?? ''), queryFn: () => api.get<Transfer>(`/transfers/${id}`), enabled: Boolean(id) });
export const useActivity = (q: Record<string, string | number | undefined>, enabled = true) =>
  useQuery({ queryKey: keys.activity(q), queryFn: () => api.get<Paged<ActivityEntry>>('/activity', q), enabled, placeholderData: keepPreviousData });
export const useUsage = () => useQuery({ queryKey: keys.usage, queryFn: () => api.get<Usage>('/settings/usage'), staleTime: 60_000 });
export const useOrg = () => useQuery({ queryKey: keys.org, queryFn: () => api.get<OrgSettings>('/settings/organization') });
export const useExports = (enabled: boolean) =>
  useQuery({ queryKey: keys.exports, queryFn: () => api.get<ReportExportRecord[]>('/reports/exports'), enabled });
