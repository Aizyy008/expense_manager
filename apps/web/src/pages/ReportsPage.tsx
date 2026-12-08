import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, FileArchive, FileSpreadsheet, FileText, Loader2, Table } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { REPORT_FORMAT_LABELS, type ReportExportRecord, type ReportFormat } from '@grantly/shared';
import { useDefaultGrant } from '@/features/GrantPicker';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, LoadingBlock, PageHeader, ProgressBar, Select, cn } from '@/components/ui';
import { keys, useCategories, useExports, useGrants, useTeam } from '@/hooks/queries';
import { api, ApiError, errorMessage, request } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatBytes, formatDateTime, formatMoney } from '@/lib/format';

const ALL = 'all';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface GrantPreview {
  scope: 'grant';
  period: { from: string; to: string };
  currency: string;
  totals: { received: string; spent: string; remaining: string; transferred: string; approved: string };
  expenseCount: number;
  receiptCount: number;
  missingReceipts: number;
  fundingCount: number;
  transferCount: number;
}

interface AllPreview {
  scope: 'all';
  grantCount: number;
  currencyTotals: { currency: string; approved: string; received: string; spent: string; remaining: string }[];
  expenseCount: number;
  missingReceipts: number;
}

const FORMATS: { value: ReportFormat; title: string; body: string; icon: ReactNode }[] = [
  { value: 'pdf', title: 'PDF', body: 'For the funder, with every receipt image', icon: <FileText className="h-5 w-5" aria-hidden /> },
  { value: 'xlsx', title: 'Excel', body: 'Summary, expenses, funding and transfers sheets', icon: <FileSpreadsheet className="h-5 w-5" aria-hidden /> },
  { value: 'csv', title: 'CSV', body: 'One row per expense for any spreadsheet tool', icon: <Table className="h-5 w-5" aria-hidden /> },
  { value: 'zip', title: 'ZIP', body: 'PDF, Excel, CSV and every receipt file in folders', icon: <FileArchive className="h-5 w-5" aria-hidden /> },
];

async function downloadExport(r: ReportExportRecord): Promise<void> {
  const res = await request<Response>(`/reports/exports/${r.id}/download`, { raw: true });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = r.fileName ?? `report.${r.format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function StatusBadge({ r }: { r: ReportExportRecord }) {
  if (r.status === 'completed' && r.warnings === 0) return <Badge tone="success"><CheckCircle2 className="h-3 w-3" aria-hidden /> Ready</Badge>;
  if (r.status === 'completed') return <Badge tone="warn">{r.warnings} receipt{r.warnings === 1 ? '' : 's'} missing</Badge>;
  if (r.status === 'failed') return <Badge tone="danger">Failed</Badge>;
  if (r.status === 'expired') return <Badge>Expired</Badge>;
  return <Badge tone="accent"><Loader2 className="h-3 w-3 animate-spin" aria-hidden /> {r.status === 'pending' ? 'Queued' : `${r.progress}%`}</Badge>;
}

export function ReportsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const grants = useGrants();
  const categories = useCategories();
  const team = useTeam();
  const history = useExports(can('report.export'));
  const list = useMemo(() => grants.data ?? [], [grants.data]);
  const [grantId, setGrantId] = useState('');
  useDefaultGrant(list, params.get('grantId'), grantId, setGrantId);
  const all = grantId === ALL;
  const grant = list.find((g) => g.id === grantId);
  const [format, setFormat] = useState<ReportFormat>('pdf');
  const [f, setF] = useState({ from: '', to: '', categoryId: '', memberId: '', receipt: 'any' });
  const autoDownload = useRef<Set<string>>(new Set());
  const [downloading, setDownloading] = useState<string | null>(null);

  useEffect(() => {
    if (grant) setF((s) => ({ ...s, from: grant.startDate, to: grant.endDate }));
    else if (all) setF((s) => ({ ...s, from: '', to: '' }));
  }, [grant?.id, all]);
  useEffect(() => {
    if (all && format === 'zip') setFormat('pdf');
  }, [all, format]);

  const filters = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
  const body = { ...(all ? {} : { grantId }), ...filters };
  const valid = Boolean(grantId) && (!f.from || !f.to || f.to >= f.from);

  const preview = useQuery({
    queryKey: ['report-preview', body],
    queryFn: () => api.post<GrantPreview | AllPreview>('/reports/preview', body),
    enabled: valid && can('report.export'),
  });

  const fetchFile = async (r: ReportExportRecord) => {
    setDownloading(r.id);
    try {
      await downloadExport(r);
    } catch (e) {
      toast.error(errorMessage(e));
      void qc.invalidateQueries({ queryKey: keys.exports });
    } finally {
      setDownloading(null);
    }
  };

  useEffect(() => {
    for (const r of history.data ?? []) {
      if (!autoDownload.current.has(r.id)) continue;
      if (r.status === 'completed') {
        autoDownload.current.delete(r.id);
        if (r.warnings > 0) toast.warning(`Report ready, but ${r.warnings} receipt file${r.warnings > 1 ? 's' : ''} could not be loaded. They are clearly marked.`, { duration: 10000 });
        else toast.success('Report ready');
        void fetchFile(r);
      } else if (r.status === 'failed') {
        autoDownload.current.delete(r.id);
        toast.error(r.errorMessage ?? 'The report could not be generated.');
      }
    }
  }, [history.data]);

  const start = useMutation({
    mutationFn: () => api.post<ReportExportRecord>('/reports/export', { ...body, format }),
    onSuccess: (r) => {
      autoDownload.current.add(r.id);
      qc.setQueryData<ReportExportRecord[]>(keys.exports, (old) => [r, ...(old ?? []).filter((x) => x.id !== r.id)]);
      void qc.invalidateQueries({ queryKey: keys.exports });
      toast.info('Preparing your report. It downloads automatically when ready.');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : errorMessage(e)),
  });

  if (!can('report.export')) return <Card><EmptyState title="You cannot export reports" body="Ask the owner for permission." /></Card>;
  if (grants.isLoading) return <Card><LoadingBlock rows={5} /></Card>;
  if (!list.length) return <Card><EmptyState title="No grants to report on yet" /></Card>;
  const p = preview.data;
  const running = (history.data ?? []).filter((r) => r.status === 'pending' || r.status === 'running');

  return (
    <>
      <PageHeader title="Reports" subtitle="Funder-ready PDFs with receipts, spreadsheets for your accountant, or everything in one ZIP." />
      <div className="grid gap-4 lg:grid-cols-5 lg:gap-6 [&>*]:min-w-0">
        <Card className="flex flex-col gap-4 p-4 sm:p-6 lg:col-span-2">
          <Field label="Report on" required hint={grant ? `Reports in ${grant.currency}` : all ? 'Each grant keeps its own currency' : undefined}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={grantId} onChange={(e) => setGrantId(e.target.value)} className="font-medium">
                <option value="">Choose a grant</option>
                {list.length > 1 && <option value={ALL}>All grants (consolidated)</option>}
                {list.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="From">{(id) => <Input id={id} type="date" value={f.from} onChange={(e) => setF((s) => ({ ...s, from: e.target.value }))} />}</Field>
            <Field label="To" error={f.from && f.to && f.to < f.from ? 'End date must be after start date' : undefined}>
              {(id, d) => <Input id={id} aria-describedby={d} type="date" value={f.to} onChange={(e) => setF((s) => ({ ...s, to: e.target.value }))} />}
            </Field>
          </div>
          <Field label="Category">
            {(id) => (
              <Select id={id} value={f.categoryId} onChange={(e) => setF((s) => ({ ...s, categoryId: e.target.value }))}>
                <option value="">All categories</option>
                {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Team member">
            {(id) => (
              <Select id={id} value={f.memberId} onChange={(e) => setF((s) => ({ ...s, memberId: e.target.value }))}>
                <option value="">Everyone</option>
                {(team.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Expenses to include">
            {(id) => (
              <Select id={id} value={f.receipt} onChange={(e) => setF((s) => ({ ...s, receipt: e.target.value }))}>
                <option value="any">All expenses with their receipts</option>
                <option value="missing">Only expenses with missing receipts</option>
                <option value="attached">Only expenses with receipts</option>
              </Select>
            )}
          </Field>
        </Card>

        <div className="flex min-w-0 flex-col gap-4 lg:col-span-3 lg:gap-6">
          <Card>
            <CardHeader title="Format" />
            <div role="radiogroup" aria-label="Report format" className="grid gap-2 p-4 sm:grid-cols-2 sm:p-5">
              {FORMATS.map((o) => {
                const disabled = o.value === 'zip' && all;
                const selected = format === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={disabled}
                    onClick={() => setFormat(o.value)}
                    className={cn(
                      'flex min-h-[72px] items-start gap-3 rounded-control border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                      selected ? 'border-accent bg-accent-soft' : 'border-line hover:border-accent/50',
                    )}
                  >
                    <span className={cn('mt-0.5 shrink-0', selected ? 'text-accent' : 'text-muted')}>{o.icon}</span>
                    <span className="min-w-0">
                      <span className="block font-medium">{o.title}</span>
                      <span className="block text-sm text-muted">{disabled ? 'Choose a single grant for a ZIP' : o.body}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </Card>
          <Card>
            <CardHeader title="Preview" subtitle={grant ? `${grant.name} · in ${grant.currency}` : all ? 'All grants that are not archived' : undefined} />
            <div className="p-4 sm:p-5">
              {!valid ? (
                <p className="text-sm text-muted">Choose a grant and a valid period.</p>
              ) : preview.isLoading ? (
                <LoadingBlock rows={3} />
              ) : preview.isError ? (
                <ErrorState error={preview.error} onRetry={() => preview.refetch()} />
              ) : p?.scope === 'grant' ? (
                <>
                  <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                    {[
                      ['Received', p.totals.received],
                      ['Spent', p.totals.spent],
                      ['Remaining', p.totals.remaining],
                      ['Transferred', p.totals.transferred],
                    ].map(([label, value]) => (
                      <div key={label} className="min-w-0">
                        <dt className="text-xs font-medium tracking-wide text-muted uppercase">{label}</dt>
                        <dd className="num truncate font-semibold" title={formatMoney(value!, p.currency)}>{formatMoney(value!, p.currency)}</dd>
                      </div>
                    ))}
                  </dl>
                  <ul className="mt-4 flex flex-wrap gap-2">
                    <Badge>{plural(p.expenseCount, 'expense')}</Badge>
                    <Badge>{plural(p.receiptCount, 'receipt file')}</Badge>
                    <Badge>{plural(p.fundingCount, 'funding entry', 'funding entries')}</Badge>
                    <Badge>{plural(p.transferCount, 'transfer')}</Badge>
                    {p.missingReceipts > 0 && <Badge tone="warn">{p.missingReceipts} without receipt</Badge>}
                  </ul>
                  {p.missingReceipts > 0 && f.receipt !== 'missing' && (format === 'pdf' || format === 'zip') && (
                    <div className="mt-4">
                      <Alert tone="warn" title="Some expenses have no receipt">They are listed and clearly marked Receipt not attached.</Alert>
                    </div>
                  )}
                </>
              ) : p?.scope === 'all' ? (
                <>
                  {p.currencyTotals.length ? (
                    <ul className="divide-y divide-line rounded-control border border-line">
                      {p.currencyTotals.map((c) => (
                        <li key={c.currency} className="grid grid-cols-3 gap-2 px-3 py-2 text-sm [&>*]:min-w-0">
                          <span className="font-medium">{c.currency}</span>
                          <span className="num truncate text-right">Spent {formatMoney(c.spent, c.currency)}</span>
                          <span className="num truncate text-right">Left {formatMoney(c.remaining, c.currency)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted">No grants match this period.</p>
                  )}
                  <ul className="mt-4 flex flex-wrap gap-2">
                    <Badge>{plural(p.grantCount, 'grant')}</Badge>
                    <Badge>{plural(p.expenseCount, 'expense')}</Badge>
                    {p.missingReceipts > 0 && <Badge tone="warn">{p.missingReceipts} without receipt</Badge>}
                  </ul>
                </>
              ) : null}
            </div>
            <div className="border-t border-line p-4 sm:p-5">
              <Button size="lg" className="w-full" disabled={!valid || !p || running.length >= 3} loading={start.isPending} icon={<Download className="h-5 w-5" aria-hidden />} onClick={() => start.mutate()}>
                Generate {REPORT_FORMAT_LABELS[format]}
              </Button>
              {running.length > 0 && (
                <p className="mt-2 flex items-center gap-2 text-sm text-muted" role="status">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {running.length} report{running.length > 1 ? 's' : ''} being prepared. You can keep working; you will get a notification.
                </p>
              )}
            </div>
          </Card>
          <Card>
            <CardHeader title="Recent exports" subtitle="Files are kept for 24 hours" />
            {history.isLoading ? (
              <LoadingBlock rows={2} />
            ) : history.isError ? (
              <ErrorState error={history.error} />
            ) : history.data?.length ? (
              <ul className="divide-y divide-line pb-2">
                {history.data.map((r) => {
                  const active = r.status === 'pending' || r.status === 'running';
                  return (
                    <li key={r.id} className="px-4 py-3 sm:px-5">
                      <div className="flex items-center gap-3">
                        {r.status === 'failed' ? <AlertTriangle className="h-5 w-5 shrink-0 text-danger" aria-hidden /> : <FileText className="h-5 w-5 shrink-0 text-muted" aria-hidden />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {r.grantName ?? 'All grants'} · {r.format.toUpperCase()}
                          </span>
                          <span className="block truncate text-xs text-muted">
                            {r.requestedByName} · {formatDateTime(r.createdAt)}
                            {r.sizeBytes ? ` · ${formatBytes(r.sizeBytes)}` : ''}
                          </span>
                        </span>
                        <StatusBadge r={r} />
                        {r.status === 'completed' && (
                          <Button size="icon" variant="ghost" aria-label={`Download ${r.fileName ?? 'report'}`} loading={downloading === r.id} onClick={() => void fetchFile(r)}>
                            {downloading === r.id ? null : <Download className="h-4 w-4" aria-hidden />}
                          </Button>
                        )}
                      </div>
                      {active && (
                        <div className="mt-2 pl-8">
                          <ProgressBar value={r.progress} tone="accent" />
                        </div>
                      )}
                      {r.status === 'failed' && r.errorMessage && <p className="mt-1 pl-8 text-xs text-danger">{r.errorMessage}</p>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="px-5 pt-2 pb-5 text-sm text-muted">No reports generated yet.</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
