import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import ExcelJS from 'exceljs';
import { ZipArchive } from 'archiver';
import { expenseCode, type ConsolidatedData, type ReportData } from './pdf';

const STATUS_LABELS: Record<string, string> = { recorded: 'Recorded', approved: 'Approved' };

function safeText(value: string | null | undefined): string {
  const v = value ?? '';
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

function csvCell(value: string | number | null | undefined): string {
  const v = typeof value === 'number' ? String(value) : safeText(value);
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const EXPENSE_HEADERS = [
  'Expense ID',
  'Date',
  'Title',
  'Category',
  'Paid by',
  'Payment method',
  'Original amount',
  'Original currency',
  'Exchange rate',
  'Reporting amount',
  'Reporting currency',
  'Status',
  'Receipts',
  'Description',
];

function expenseRow(g: ReportData, e: ReportData['expenses'][number]): (string | number)[] {
  return [
    expenseCode(e.id),
    e.spentOn,
    e.title,
    e.categoryName,
    e.paidByName,
    e.paymentMethodName ?? '',
    Number(e.amount),
    e.currency,
    Number(e.exchangeRate),
    Number(e.amountReporting),
    g.grant.currency,
    STATUS_LABELS[e.status] ?? e.status,
    e.attachments.length,
    e.description ?? '',
  ];
}

export async function writeCsv(grants: ReportData[], outputPath: string, withGrantColumn: boolean): Promise<void> {
  const out = createWriteStream(outputPath, { encoding: 'utf8' });
  const write = async (line: string) => {
    if (!out.write(line)) await once(out, 'drain');
  };
  await write('﻿');
  await write([...(withGrantColumn ? ['Grant'] : []), ...EXPENSE_HEADERS].map(csvCell).join(',') + '\r\n');
  for (const g of grants) {
    for (const e of g.expenses) {
      const row = expenseRow(g, e);
      await write([...(withGrantColumn ? [g.grant.name] : []), ...row].map((v) => csvCell(v as string | number)).join(',') + '\r\n');
    }
  }
  out.end();
  await once(out, 'finish');
}

const MONEY_FMT = '#,##0.00';

function styleHeader(sheet: ExcelJS.Worksheet) {
  const row = sheet.getRow(1);
  row.font = { bold: true, color: { argb: 'FF111827' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  row.alignment = { vertical: 'middle' };
  row.height = 20;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

function addTable(
  sheet: ExcelJS.Worksheet,
  columns: { header: string; key: string; width: number; money?: boolean; rate?: boolean }[],
  rows: Record<string, string | number | null>[],
) {
  sheet.columns = columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width,
    style: c.money ? { numFmt: MONEY_FMT } : c.rate ? { numFmt: '0.########' } : {},
  }));
  for (const r of rows) {
    const clean: Record<string, string | number | null> = {};
    for (const [k, v] of Object.entries(r)) clean[k] = typeof v === 'string' ? safeText(v) : v;
    sheet.addRow(clean);
  }
  styleHeader(sheet);
  if (rows.length) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
}

const EXPENSE_COLUMNS = [
  { header: 'Expense ID', key: 'code', width: 14 },
  { header: 'Date', key: 'date', width: 12 },
  { header: 'Title', key: 'title', width: 32 },
  { header: 'Category', key: 'category', width: 20 },
  { header: 'Paid by', key: 'paidBy', width: 20 },
  { header: 'Payment method', key: 'method', width: 18 },
  { header: 'Original amount', key: 'amount', width: 16, money: true },
  { header: 'Original currency', key: 'currency', width: 10 },
  { header: 'Exchange rate', key: 'rate', width: 14, rate: true },
  { header: 'Reporting amount', key: 'reporting', width: 17, money: true },
  { header: 'Reporting currency', key: 'reportingCurrency', width: 10 },
  { header: 'Status', key: 'status', width: 12 },
  { header: 'Receipts', key: 'receipts', width: 10 },
  { header: 'Description', key: 'description', width: 40 },
];

function expenseRecords(g: ReportData, withGrant: boolean): Record<string, string | number | null>[] {
  return g.expenses.map((e) => ({
    ...(withGrant ? { grant: g.grant.name } : {}),
    code: expenseCode(e.id),
    date: e.spentOn,
    title: e.title,
    category: e.categoryName,
    paidBy: e.paidByName,
    method: e.paymentMethodName,
    amount: Number(e.amount),
    currency: e.currency,
    rate: Number(e.exchangeRate),
    reporting: Number(e.amountReporting),
    reportingCurrency: g.grant.currency,
    status: STATUS_LABELS[e.status] ?? e.status,
    receipts: e.attachments.length,
    description: e.description,
  }));
}

function newWorkbook(organizationName: string): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Grantly';
  wb.company = organizationName;
  wb.created = new Date();
  return wb;
}

export async function writeGrantXlsx(data: ReportData, outputPath: string): Promise<void> {
  const wb = newWorkbook(data.organizationName);
  const cur = data.grant.currency;
  const summary = wb.addWorksheet('Summary');
  summary.columns = [
    { key: 'k', width: 32 },
    { key: 'v', width: 40 },
  ];
  const lines: [string, string | number][] = [
    ['Organization', data.organizationName],
    ['Grant', data.grant.name],
    ['Funding organization', data.grant.provider],
    ['Grant reference', data.grant.reference ?? 'Not set'],
    ['Grant period', `${data.grant.startDate} to ${data.grant.endDate}`],
    ['Reporting period', `${data.period.from} to ${data.period.to}`],
    ['Filters', data.filtersLabel ?? 'None'],
    ['Reporting currency', cur],
    [`Approved (${cur})`, Number(data.totals.approved)],
    [`Received (${cur})`, Number(data.totals.received)],
    [`Spent (${cur})`, Number(data.totals.spent)],
    [`Remaining (${cur})`, Number(data.totals.remaining)],
    [`Transferred to team members (${cur})`, Number(data.totals.transferred)],
    ['Expenses included', data.expenses.length],
    ['Receipts not attached', data.expenses.filter((e) => !e.attachments.length).length],
    ['Generated by', data.generatedBy],
    ['Generated on (UTC)', data.generatedAt.toISOString().replace('T', ' ').slice(0, 16)],
  ];
  for (const [k, v] of lines) {
    const row = summary.addRow({ k, v: typeof v === 'string' ? safeText(v) : v });
    row.getCell(1).font = { color: { argb: 'FF6B7280' } };
    row.getCell(2).font = { bold: true };
    if (typeof v === 'number' && k.includes('(')) row.getCell(2).numFmt = MONEY_FMT;
    row.getCell(2).alignment = { horizontal: 'left' };
  }

  addTable(wb.addWorksheet('Expenses'), EXPENSE_COLUMNS, expenseRecords(data, false));
  addTable(
    wb.addWorksheet('Funds received'),
    [
      { header: 'Date', key: 'date', width: 12 },
      { header: 'Reference', key: 'reference', width: 28 },
      { header: 'Original amount', key: 'amount', width: 16, money: true },
      { header: 'Original currency', key: 'currency', width: 10 },
      { header: `Amount (${cur})`, key: 'reporting', width: 16, money: true },
    ],
    data.funding.map((f) => ({ date: f.receivedOn, reference: f.reference, amount: Number(f.amount), currency: f.currency, reporting: Number(f.amountReporting) })),
  );
  addTable(
    wb.addWorksheet('Transfers'),
    [
      { header: 'Date', key: 'date', width: 12 },
      { header: 'Recipient', key: 'recipient', width: 24 },
      { header: 'Purpose', key: 'purpose', width: 36 },
      { header: 'Original amount', key: 'amount', width: 16, money: true },
      { header: 'Original currency', key: 'currency', width: 10 },
      { header: `Amount (${cur})`, key: 'reporting', width: 16, money: true },
    ],
    data.transfers.map((t) => ({ date: t.sentOn, recipient: t.recipient, purpose: t.purpose, amount: Number(t.amount), currency: t.currency, reporting: Number(t.amountReporting) })),
  );
  addTable(
    wb.addWorksheet('By category'),
    [
      { header: 'Category', key: 'name', width: 28 },
      { header: 'Expenses', key: 'count', width: 10 },
      { header: `Amount (${cur})`, key: 'amount', width: 18, money: true },
    ],
    data.categories.map((c) => ({ name: c.name, count: c.count, amount: Number(c.amount) })),
  );
  await wb.xlsx.writeFile(outputPath);
}

export async function writeConsolidatedXlsx(consolidated: ConsolidatedData, grants: ReportData[], outputPath: string): Promise<void> {
  const wb = newWorkbook(consolidated.organizationName);
  addTable(
    wb.addWorksheet('Grants'),
    [
      { header: 'Grant', key: 'name', width: 30 },
      { header: 'Funding organization', key: 'provider', width: 26 },
      { header: 'Reference', key: 'reference', width: 16 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'Approved', key: 'approved', width: 16, money: true },
      { header: 'Received', key: 'received', width: 16, money: true },
      { header: 'Spent', key: 'spent', width: 16, money: true },
      { header: 'Remaining', key: 'remaining', width: 16, money: true },
      { header: 'Transferred', key: 'transferred', width: 16, money: true },
      { header: 'Expenses', key: 'count', width: 10 },
      { header: 'Without receipt', key: 'missing', width: 14 },
    ],
    consolidated.grants.map((g) => ({
      name: g.name,
      provider: g.provider,
      reference: g.reference,
      status: g.status,
      currency: g.currency,
      approved: Number(g.totals.approved),
      received: Number(g.totals.received),
      spent: Number(g.totals.spent),
      remaining: Number(g.totals.remaining),
      transferred: Number(g.totals.transferred),
      count: g.expenseCount,
      missing: g.missingReceipts,
    })),
  );
  addTable(
    wb.addWorksheet('Totals by currency'),
    [
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'Approved', key: 'approved', width: 16, money: true },
      { header: 'Received', key: 'received', width: 16, money: true },
      { header: 'Spent', key: 'spent', width: 16, money: true },
      { header: 'Remaining', key: 'remaining', width: 16, money: true },
    ],
    consolidated.currencyTotals.map((c) => ({
      currency: c.currency,
      approved: Number(c.approved),
      received: Number(c.received),
      spent: Number(c.spent),
      remaining: Number(c.remaining),
    })),
  );
  addTable(
    wb.addWorksheet('Expenses'),
    [{ header: 'Grant', key: 'grant', width: 26 }, ...EXPENSE_COLUMNS],
    grants.flatMap((g) => expenseRecords(g, true)),
  );
  addTable(
    wb.addWorksheet('By category'),
    [
      { header: 'Grant', key: 'grant', width: 26 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'Category', key: 'name', width: 24 },
      { header: 'Expenses', key: 'count', width: 10 },
      { header: 'Amount', key: 'amount', width: 16, money: true },
    ],
    grants.flatMap((g) => g.categories.map((c) => ({ grant: g.grant.name, currency: g.grant.currency, name: c.name, count: c.count, amount: Number(c.amount) }))),
  );
  await wb.xlsx.writeFile(outputPath);
}

function zipName(value: string): string {
  return value.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'file';
}

export async function writeZip(
  data: ReportData,
  entries: { pdfPath: string; csvPath: string; xlsxPath: string },
  outputPath: string,
  loadReceipt: (storagePath: string) => Promise<Buffer>,
  onProgress: (fraction: number) => Promise<void>,
): Promise<string[]> {
  const out = createWriteStream(outputPath);
  const zip = new ZipArchive({ zlib: { level: 6 } });
  const done = new Promise<void>((resolve, reject) => {
    out.on('close', resolve);
    out.on('error', reject);
    zip.on('error', reject);
  });
  zip.pipe(out);
  zip.file(entries.pdfPath, { name: 'report.pdf' });
  zip.file(entries.xlsxPath, { name: 'report.xlsx' });
  zip.file(entries.csvPath, { name: 'expenses.csv' });
  const warnings: string[] = [];
  const missing: string[] = [];
  for (const [index, e] of data.expenses.entries()) {
    if (index % 5 === 0) await onProgress(index / Math.max(1, data.expenses.length));
    if (!e.attachments.length) {
      missing.push(`${expenseCode(e.id)}\t${e.spentOn}\t${e.title}`);
      continue;
    }
    const folder = `receipts/${expenseCode(e.id)}_${zipName(e.title)}`;
    for (const [i, a] of e.attachments.entries()) {
      try {
        const buffer = await loadReceipt(a.storagePath);
        zip.append(buffer, { name: `${folder}/${i + 1}_${zipName(a.fileName)}` });
      } catch {
        warnings.push(`${expenseCode(e.id)} ${e.title}: ${a.fileName}`);
      }
    }
  }
  const notes = [
    `${data.grant.name} - receipts export`,
    `Period: ${data.period.from} to ${data.period.to}`,
    `Expenses: ${data.expenses.length}`,
    '',
    missing.length ? `Expenses without a receipt (${missing.length}):\n${missing.join('\n')}` : 'Every expense has a receipt.',
    warnings.length ? `\nFiles that could not be loaded (${warnings.length}):\n${warnings.join('\n')}` : '',
  ].join('\n');
  zip.append(notes, { name: 'README.txt' });
  await zip.finalize();
  await done;
  return warnings;
}
