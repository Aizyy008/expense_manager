import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Database, HardDrive, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { orgSettingsUpdateSchema, type OrgSettings } from '@grantly/shared';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, LoadingBlock, PageHeader, ProgressBar, Segmented, Select, Toggle } from '@/components/ui';
import { useCategories, useCurrencies, useOrg, usePaymentMethods, useUsage } from '@/hooks/queries';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatBytes } from '@/lib/format';

type Tab = 'organization' | 'usage' | 'categories' | 'currencies' | 'payment';

function UsageMeter({ icon, label, used, limit, ratio, warn, critical, extra }: { icon: React.ReactNode; label: string; used: number; limit: number; ratio: number; warn: number; critical: number; extra?: string }) {
  const pct = Math.round(ratio * 1000) / 10;
  const tone = pct >= critical ? 'danger' : pct >= warn ? 'warn' : 'accent';
  return (
    <div className="rounded-card border border-line p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-soft text-accent">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{label}</p>
          <p className="num text-sm text-muted">
            {formatBytes(used)} of {formatBytes(limit)}
            {extra ? ` · ${extra}` : ''}
          </p>
        </div>
        <span className="num text-lg font-semibold">{pct}%</span>
      </div>
      <div className="mt-3">
        <ProgressBar value={pct} tone={tone} />
      </div>
    </div>
  );
}

function UsageTab() {
  const usage = useUsage();
  const { me } = useAuth();
  if (usage.isLoading) return <LoadingBlock rows={3} />;
  if (usage.isError || !usage.data) return <ErrorState error={usage.error} onRetry={() => usage.refetch()} />;
  const u = usage.data;
  const warn = me?.organization.warnPercent ?? 70;
  const critical = me?.organization.criticalPercent ?? 90;
  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5">
      {u.level !== 'ok' && (
        <Alert tone={u.level === 'warning' ? 'warn' : 'danger'} title={u.level === 'full' ? 'A free limit has been reached' : `Usage is above ${u.level === 'warning' ? warn : critical}%`}>
          {u.level === 'full' ? 'New uploads are paused. All records stay readable and nothing is deleted.' : 'Plan the next step: move older receipts to overflow storage or compress them further. Records are never deleted.'}
        </Alert>
      )}
      <UsageMeter icon={<HardDrive className="h-5 w-5" aria-hidden />} label="Receipt storage" used={u.storage.usedBytes} limit={u.storage.limitBytes} ratio={u.storage.ratio} warn={warn} critical={critical} extra={`${u.storage.files} files`} />
      <UsageMeter icon={<Database className="h-5 w-5" aria-hidden />} label="Database" used={u.database.usedBytes} limit={u.database.limitBytes} ratio={u.database.ratio} warn={warn} critical={critical} />
      <p className="text-sm text-muted">Warnings appear at {warn}% and {critical}% of the free limits. Limits and warning levels can be changed in Organization settings.</p>
    </div>
  );
}

function OrgTab() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const org = useOrg();
  const currencies = useCurrencies();
  const [v, setV] = useState<OrgSettings | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (org.data) setV(org.data);
  }, [org.data]);
  const save = useMutation({
    mutationFn: (body: Partial<OrgSettings>) => api.patch<OrgSettings>('/settings/organization', body),
    onSuccess: (d) => {
      qc.setQueryData(['org'], d);
      void qc.invalidateQueries({ queryKey: ['me'] });
      void qc.invalidateQueries({ queryKey: ['usage'] });
      toast.success('Settings saved');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (org.isLoading || !v) return <LoadingBlock rows={4} />;
  if (org.isError) return <ErrorState error={org.error} />;
  const editable = can('settings.manage');
  const num = (k: keyof OrgSettings) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => (s ? { ...s, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 } : s));
  const submit = () => {
    const { id: _id, ...body } = v;
    const parsed = orgSettingsUpdateSchema.safeParse(body);
    const next: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
    setErrors(next);
    if (!Object.keys(next).length) save.mutate(body);
  };
  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Organization name" error={errors.name}>{(id) => <Input id={id} value={v.name} disabled={!editable} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
        <Field label="Base currency" hint="Default currency for new grants">
          {(id) => (
            <Select id={id} value={v.baseCurrency} disabled={!editable} onChange={(e) => setV({ ...v, baseCurrency: e.target.value })}>
              {(currencies.data ?? []).filter((c) => c.isActive).map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
            </Select>
          )}
        </Field>
      </div>
      <h3 className="mt-2 text-sm font-semibold">Free plan limits</h3>
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Storage limit (MB)" error={errors.storageLimitMb}>{(id) => <Input id={id} inputMode="numeric" className="num" value={v.storageLimitMb} disabled={!editable} onChange={num('storageLimitMb')} />}</Field>
        <Field label="Database limit (MB)" error={errors.databaseLimitMb}>{(id) => <Input id={id} inputMode="numeric" className="num" value={v.databaseLimitMb} disabled={!editable} onChange={num('databaseLimitMb')} />}</Field>
        <Field label="Warning at (%)" error={errors.warnPercent}>{(id) => <Input id={id} inputMode="numeric" className="num" value={v.warnPercent} disabled={!editable} onChange={num('warnPercent')} />}</Field>
        <Field label="Critical at (%)" error={errors.criticalPercent}>{(id) => <Input id={id} inputMode="numeric" className="num" value={v.criticalPercent} disabled={!editable} onChange={num('criticalPercent')} />}</Field>
      </div>
      <h3 className="mt-2 text-sm font-semibold">Receipt images</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Longest edge (pixels)" error={errors.imageMaxEdge} hint="1600 keeps small print readable">{(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" className="num" value={v.imageMaxEdge} disabled={!editable} onChange={num('imageMaxEdge')} />}</Field>
        <Field label="JPEG quality" error={errors.imageQuality} hint="75 gives roughly 200 to 400 KB per receipt">{(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" className="num" value={v.imageQuality} disabled={!editable} onChange={num('imageQuality')} />}</Field>
      </div>
      <Toggle label="Keep original files" description="Stores an uncompressed copy too. Uses much more of the free storage." checked={v.keepOriginalReceipts} disabled={!editable} onChange={(c) => setV({ ...v, keepOriginalReceipts: c })} />
      {editable && (
        <div className="flex justify-end">
          <Button onClick={submit} loading={save.isPending}>Save settings</Button>
        </div>
      )}
    </div>
  );
}

function ListManager<T extends { isActive: boolean }>({
  items,
  loading,
  error,
  getKey,
  getLabel,
  getMeta,
  onAdd,
  onRename,
  onToggle,
  addFields,
  canManage,
  emptyTitle,
}: {
  items: T[] | undefined;
  loading: boolean;
  error: unknown;
  getKey: (t: T) => string;
  getLabel: (t: T) => string;
  getMeta?: (t: T) => string | null;
  onAdd: (values: Record<string, string>) => Promise<unknown>;
  onRename?: (t: T, name: string) => Promise<unknown>;
  onToggle: (t: T) => Promise<unknown>;
  addFields: { key: string; label: string; placeholder?: string; className?: string }[];
  canManage: boolean;
  emptyTitle: string;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const run = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(success);
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (loading) return <LoadingBlock rows={4} />;
  if (error) return <ErrorState error={error} />;
  return (
    <div>
      {canManage && (
        <form
          className="flex flex-col gap-2 border-b border-line p-4 sm:flex-row sm:items-end sm:p-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => onAdd(values), 'Added')) setValues({});
          }}
        >
          {addFields.map((f) => (
            <Field key={f.key} label={f.label} className={f.className ?? 'flex-1'}>
              {(id) => <Input id={id} value={values[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))} />}
            </Field>
          ))}
          <Button type="submit" icon={<Plus className="h-4 w-4" aria-hidden />} loading={busy} disabled={addFields.some((f) => !(values[f.key] ?? '').trim())}>Add</Button>
        </form>
      )}
      {!items?.length ? (
        <EmptyState title={emptyTitle} />
      ) : (
        <ul className="divide-y divide-line">
          {items.map((t) => (
            <li key={getKey(t)} className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-2 sm:px-5">
              {editing === getKey(t) ? (
                <form
                  className="flex flex-1 gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (onRename && (await run(() => onRename(t, editValue), 'Renamed'))) setEditing(null);
                  }}
                >
                  <Input aria-label="New name" value={editValue} onChange={(e) => setEditValue(e.target.value)} autoFocus />
                  <Button type="submit" loading={busy}>Save</Button>
                  <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate font-medium ${t.isActive ? '' : 'text-muted'}`}>{getLabel(t)}</span>
                    {getMeta?.(t) && <span className="block text-sm text-muted">{getMeta(t)}</span>}
                  </span>
                  {!t.isActive && <Badge>Switched off</Badge>}
                  {canManage && onRename && (
                    <Button variant="ghost" size="sm" onClick={() => { setEditing(getKey(t)); setEditValue(getLabel(t)); }}>Rename</Button>
                  )}
                  {canManage && (
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => onToggle(t), t.isActive ? 'Switched off' : 'Switched on')}>
                      {t.isActive ? 'Switch off' : 'Switch on'}
                    </Button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SettingsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'organization';
  const categories = useCategories();
  const currencies = useCurrencies();
  const methods = usePaymentMethods();
  const manage = can('category.manage');
  const refresh = (key: string) => () => qc.invalidateQueries({ queryKey: [key] });
  const tabs = [
    { value: 'organization', label: 'Organization' },
    ...(can('settings.manage') ? [{ value: 'usage', label: 'Usage' }] : []),
    { value: 'categories', label: 'Categories' },
    { value: 'currencies', label: 'Currencies' },
    { value: 'payment', label: 'Payment methods' },
  ] as { value: Tab; label: string }[];
  return (
    <>
      <PageHeader title="Settings" />
      <div className="mb-4 overflow-x-auto scrollbar-none">
        <Segmented label="Settings sections" value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} options={tabs} />
      </div>
      <Card>
        {tab === 'organization' && (<><CardHeader title="Organization" /><OrgTab /></>)}
        {tab === 'usage' && (<><CardHeader title="Free plan usage" subtitle="Storage and database use against the free limits" /><UsageTab /></>)}
        {tab === 'categories' && (
          <>
            <CardHeader title="Expense categories" subtitle="Switched off categories stay on old expenses." />
            <ListManager
              items={categories.data}
              loading={categories.isLoading}
              error={categories.error}
              getKey={(c) => c.id}
              getLabel={(c) => c.name}
              getMeta={(c) => `${c.usageCount} expense${c.usageCount === 1 ? '' : 's'}`}
              canManage={manage}
              emptyTitle="No categories yet"
              addFields={[{ key: 'name', label: 'New category', placeholder: 'For example, Research participants' }]}
              onAdd={(v) => api.post('/categories', { name: v.name }).then(refresh('categories'))}
              onRename={(c, name) => api.patch(`/categories/${c.id}`, { name }).then(refresh('categories'))}
              onToggle={(c) => api.patch(`/categories/${c.id}`, { isActive: !c.isActive }).then(refresh('categories'))}
            />
          </>
        )}
        {tab === 'currencies' && (
          <>
            <CardHeader title="Currencies" subtitle="Only active currencies can be chosen on new records." />
            <ListManager
              items={currencies.data}
              loading={currencies.isLoading}
              error={currencies.error}
              getKey={(c) => c.code}
              getLabel={(c) => `${c.code} · ${c.name}`}
              canManage={manage}
              emptyTitle="No currencies yet"
              addFields={[
                { key: 'code', label: 'Code', placeholder: 'AED', className: 'sm:w-28' },
                { key: 'name', label: 'Name', placeholder: 'UAE Dirham' },
              ]}
              onAdd={(v) => api.post('/currencies', { code: v.code, name: v.name }).then(refresh('currencies'))}
              onToggle={(c) => api.patch(`/currencies/${c.code}`, { isActive: !c.isActive }).then(refresh('currencies'))}
            />
          </>
        )}
        {tab === 'payment' && (
          <>
            <CardHeader title="Payment methods" />
            <ListManager
              items={methods.data}
              loading={methods.isLoading}
              error={methods.error}
              getKey={(m) => m.id}
              getLabel={(m) => m.name}
              canManage={manage}
              emptyTitle="No payment methods yet"
              addFields={[{ key: 'name', label: 'New payment method', placeholder: 'For example, JazzCash' }]}
              onAdd={(v) => api.post('/payment-methods', { name: v.name }).then(refresh('payment-methods'))}
              onRename={(m, name) => api.patch(`/payment-methods/${m.id}`, { name }).then(refresh('payment-methods'))}
              onToggle={(m) => api.patch(`/payment-methods/${m.id}`, { isActive: !m.isActive }).then(refresh('payment-methods'))}
            />
          </>
        )}
      </Card>
    </>
  );
}
