import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Download, FileText, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { GrantPicker, useDefaultGrant } from '@/features/GrantPicker';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, LoadingBlock, PageHeader, Select } from '@/components/ui';
import { useCategories, useExports, useGrants, useTeam } from '@/hooks/queries';
import { api, ApiError, errorMessage, request } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime, formatMoney } from '@/lib/format';

interface Preview {
  period: { from: string; to: string };
  currency: string;
  totals: { received: string; spent: string; remaining: string; transferred: string; approved: string };
  expenseCount: number;
  receiptCount: number;
  missingReceipts: number;
  fundingCount: number;
  transferCount: number;
}

export function ReportsPage() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const grants = useGrants();
  const categories = useCategories();
  const team = useTeam();
  const history = useExports(can('report.export'));
  const list = useMemo(() => grants.data ?? [], [grants.data]);
  const [grantId, setGrantId] = useState('');
  useDefaultGrant(list, params.get('grantId'), grantId, setGrantId);
  const grant = list.find((g) => g.id === grantId);
  const [f, setF] = useState({ from: '', to: '', categoryId: '', memberId: '', receipt: 'any' });
  useEffect(() => {
    if (grant) setF((s) => ({ ...s, from: grant.startDate, to: grant.endDate }));
  }, [grant?.id]);
  const body = { grantId, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) };
  const valid = Boolean(grantId) && (!f.from || !f.to || f.to >= f.from);

  const preview = useQuery({
    queryKey: ['report-preview', body],
    queryFn: () => api.post<Preview>('/reports/preview', body),
    enabled: valid && can('report.export'),
  });

  const exportPdf = useMutation({
    mutationFn: async () => {
      const res = await request<Response>('/reports/export', { method: 'POST', body: { ...body, format: 'pdf' }, raw: true });
      const warnings = Number(res.headers.get('X-Report-Warnings') ?? 0);
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'grant-report.pdf';
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      return warnings;
    },
    onSuccess: (warnings) => {
      void history.refetch();
      if (warnings > 0) toast.warning(`Report downloaded, but ${warnings} receipt file${warnings > 1 ? 's' : ''} could not be loaded. They are clearly marked in the PDF.`, { duration: 10000 });
      else toast.success('Report downloaded with all receipts');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : errorMessage(e)),
  });

  if (!can('report.export')) return <Card><EmptyState title="You cannot export reports" body="Ask the owner for permission." /></Card>;
  if (grants.isLoading) return <Card><LoadingBlock rows={5} /></Card>;
  if (!list.length) return <Card><EmptyState title="No grants to report on yet" /></Card>;
  const p = preview.data;

  return (
    <>
      <PageHeader title="Reports" subtitle="A complete PDF with every transaction and its receipt images, ready for the funder." />
      <div className="grid gap-4 lg:grid-cols-5 lg:gap-6 [&>*]:min-w-0">
        <Card className="flex flex-col gap-4 p-4 sm:p-6 lg:col-span-2">
          <GrantPicker grants={list} value={grantId} onChange={setGrantId} />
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
            <CardHeader title="Preview" subtitle={grant ? `${grant.name} · in ${grant.currency}` : undefined} />
            <div className="p-4 sm:p-5">
              {!valid ? (
                <p className="text-sm text-muted">Choose a grant and a valid period.</p>
              ) : preview.isLoading ? (
                <LoadingBlock rows={3} />
              ) : preview.isError ? (
                <ErrorState error={preview.error} onRetry={() => preview.refetch()} />
              ) : p ? (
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
                    <Badge>{p.expenseCount} expenses</Badge>
                    <Badge>{p.receiptCount} receipt files</Badge>
                    <Badge>{p.fundingCount} funding entries</Badge>
                    <Badge>{p.transferCount} transfers</Badge>
                    {p.missingReceipts > 0 && <Badge tone="warn">{p.missingReceipts} without receipt</Badge>}
                  </ul>
                  {p.missingReceipts > 0 && f.receipt !== 'missing' && (
                    <div className="mt-4">
                      <Alert tone="warn" title="Some expenses have no receipt">They will appear in the PDF marked Receipt not attached.</Alert>
                    </div>
                  )}
                </>
              ) : null}
            </div>
            <div className="flex flex-col gap-2 border-t border-line p-4 sm:flex-row sm:items-center sm:p-5">
              <Button size="lg" className="sm:flex-1" disabled={!valid || !p} loading={exportPdf.isPending} icon={<Download className="h-5 w-5" aria-hidden />} onClick={() => exportPdf.mutate()}>
                {exportPdf.isPending ? 'Building PDF with receipts…' : 'Download PDF report'}
              </Button>
            </div>
            {exportPdf.isPending && (
              <p className="flex items-center gap-2 px-5 pb-5 text-sm text-muted" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Adding each receipt one at a time. Large reports can take a minute.
              </p>
            )}
          </Card>
          <Card>
            <CardHeader title="Recent exports" />
            {history.isLoading ? (
              <LoadingBlock rows={2} />
            ) : history.isError ? (
              <ErrorState error={history.error} />
            ) : history.data?.length ? (
              <ul className="divide-y divide-line pb-2">
                {history.data.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                    <FileText className="h-5 w-5 shrink-0 text-muted" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{r.grantName}</span>
                      <span className="block truncate text-xs text-muted">{r.requestedByName} · {formatDateTime(r.createdAt)}</span>
                    </span>
                    {r.status === 'completed' && !r.errorMessage ? (
                      <Badge tone="success"><CheckCircle2 className="h-3 w-3" aria-hidden /> Complete</Badge>
                    ) : r.status === 'completed' ? (
                      <Badge tone="warn">With warnings</Badge>
                    ) : r.status === 'failed' ? (
                      <Badge tone="danger">Failed</Badge>
                    ) : (
                      <Badge>Pending</Badge>
                    )}
                  </li>
                ))}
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
