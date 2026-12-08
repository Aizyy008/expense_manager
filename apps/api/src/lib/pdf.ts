import { createWriteStream } from 'node:fs';
import PDFDocument from 'pdfkit';
import { formatAmount, formatMoney } from '@grantly/shared';

export interface ReportExpense {
  id: string;
  title: string;
  categoryName: string;
  spentOn: string;
  amount: string;
  currency: string;
  amountReporting: string;
  exchangeRate: string;
  paidByName: string;
  paymentMethodName: string | null;
  description: string | null;
  status: string;
  attachments: { id: string; storagePath: string; fileName: string; mimeType: string; width: number | null; height: number | null }[];
}

export interface ReportData {
  organizationName: string;
  grant: {
    id: string;
    status: string;
    name: string;
    provider: string;
    reference: string | null;
    currency: string;
    approvedAmount: string;
    startDate: string;
    endDate: string;
  };
  period: { from: string; to: string };
  filtersLabel: string | null;
  totals: { received: string; spent: string; remaining: string; transferred: string; approved: string };
  funding: { receivedOn: string; reference: string | null; amount: string; currency: string; amountReporting: string }[];
  transfers: { sentOn: string; recipient: string; purpose: string; amount: string; currency: string; amountReporting: string }[];
  expenses: ReportExpense[];
  categories: { name: string; amount: string; count: number }[];
  generatedBy: string;
  generatedAt: Date;
}

export interface PdfResult {
  pages: number;
  warnings: string[];
}

const COLORS = { text: '#111827', muted: '#6B7280', accent: '#0F766E', line: '#E5E7EB', soft: '#F7F8FA', danger: '#B91C1C', warn: '#B45309' };
const MARGIN = 50;

export function expenseCode(id: string): string {
  return `EXP-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

function formatDate(value: string | Date): string {
  const d = typeof value === 'string' ? new Date(`${value.slice(0, 10)}T00:00:00Z`) : value;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

interface Column {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

function createPdf(outputPath: string, info: { title: string; author: string; subject: string }) {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, bottom: MARGIN + 10, left: MARGIN, right: MARGIN },
    bufferPages: true,
    info: { Title: info.title, Author: info.author, Subject: info.subject, Creator: 'Grantly' },
  });
  const out = createWriteStream(outputPath);
  const finished = new Promise<void>((resolve, reject) => {
    out.on('finish', resolve);
    out.on('error', reject);
    doc.on('error', reject);
  });
  doc.pipe(out);
  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN - 20;

  const ensure = (height: number) => {
    if (doc.y + height > bottom()) doc.addPage();
  };

  const heading = (text: string) => {
    ensure(40);
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').fontSize(14).fillColor(COLORS.text).text(text, MARGIN, doc.y, { width });
    doc.moveTo(MARGIN, doc.y + 4).lineTo(MARGIN + width, doc.y + 4).strokeColor(COLORS.line).lineWidth(1).stroke();
    doc.y += 12;
  };

  const keyValues = (rows: [string, string][]) => {
    for (const [k, v] of rows) {
      ensure(18);
      const y = doc.y;
      doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text(k, MARGIN, y, { width: 200 });
      doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.text).text(v, MARGIN + 200, y, { width: width - 200, align: 'right' });
      doc.y = Math.max(doc.y, y + 16);
    }
  };

  const table = (columns: Column[], rows: string[][], footer?: string[]) => {
    const drawHeader = () => {
      const y = doc.y;
      doc.rect(MARGIN, y, width, 20).fill(COLORS.soft);
      let x = MARGIN;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(COLORS.muted);
      for (const c of columns) {
        doc.text(c.label.toUpperCase(), x + 4, y + 6, { width: c.width - 8, align: c.align ?? 'left', lineBreak: false });
        x += c.width;
      }
      doc.y = y + 22;
    };
    ensure(44);
    drawHeader();
    const drawRow = (cells: string[], bold = false) => {
      if (doc.y + 18 > bottom()) {
        doc.addPage();
        drawHeader();
      }
      const y = doc.y;
      let x = MARGIN;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(COLORS.text);
      columns.forEach((c, i) => {
        doc.text(cells[i] ?? '', x + 4, y + 4, { width: c.width - 8, height: 11, align: c.align ?? 'left', ellipsis: true, lineBreak: false });
        x += c.width;
      });
      doc.moveTo(MARGIN, y + 18).lineTo(MARGIN + width, y + 18).strokeColor(COLORS.line).lineWidth(0.5).stroke();
      doc.y = y + 18;
    };
    for (const r of rows) drawRow(r);
    if (footer) drawRow(footer, true);
    doc.y += 6;
  };

  const muted = (text: string) => {
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text(text, MARGIN, doc.y, { width });
  };

  const title = (overline: string, main: string, sub: string) => {
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.accent).text(overline.toUpperCase(), MARGIN, MARGIN, { characterSpacing: 1 });
    doc.moveDown(0.4);
    doc.font('Helvetica-Bold').fontSize(22).fillColor(COLORS.text).text(main, { width });
    doc.font('Helvetica').fontSize(11).fillColor(COLORS.muted).text(sub, { width });
    doc.moveDown(1);
  };

  const finish = async (footerTitle: string): Promise<number> => {
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const y = doc.page.height - MARGIN + 6;
      doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted);
      doc.text(footerTitle, MARGIN, y, { width: width / 2, lineBreak: false, height: 10, ellipsis: true });
      doc.text(`Page ${i + 1} of ${range.count}`, MARGIN + width / 2, y, { width: width / 2, align: 'right', lineBreak: false, height: 10 });
      doc.page.margins.bottom = savedBottom;
    }
    doc.end();
    await finished;
    return range.count;
  };

  return { doc, width, ensure, heading, keyValues, table, muted, title, finish };
}

export async function buildGrantPdf(
  data: ReportData,
  outputPath: string,
  loadReceipt: (storagePath: string) => Promise<Buffer>,
  onProgress?: (fraction: number) => void | Promise<void>,
): Promise<PdfResult> {
  const { doc, width, ensure, heading, keyValues, table, title, finish } = createPdf(outputPath, {
    title: `${data.grant.name} financial report`,
    author: data.organizationName,
    subject: 'Grant financial report',
  });
  const warnings: string[] = [];
  const cur = data.grant.currency;

  title(data.organizationName, data.grant.name, 'Grant financial report');

  heading('Grant summary');
  keyValues([
    ['Funding organization', data.grant.provider],
    ['Grant reference', data.grant.reference ?? 'Not set'],
    ['Grant period', `${formatDate(data.grant.startDate)} to ${formatDate(data.grant.endDate)}`],
    ['Reporting period', `${formatDate(data.period.from)} to ${formatDate(data.period.to)}`],
    ...(data.filtersLabel ? ([['Filters', data.filtersLabel]] as [string, string][]) : []),
    ['Reporting currency', cur],
  ]);
  doc.moveDown(0.5);

  const cardY = doc.y;
  const cards: [string, string][] = [
    ['Approved', data.totals.approved],
    ['Received', data.totals.received],
    ['Spent', data.totals.spent],
    ['Remaining', data.totals.remaining],
  ];
  const cardW = (width - 24) / 4;
  cards.forEach(([label, value], i) => {
    const x = MARGIN + i * (cardW + 8);
    doc.roundedRect(x, cardY, cardW, 58, 8).lineWidth(1).strokeColor(COLORS.line).stroke();
    doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.muted).text(label.toUpperCase(), x + 10, cardY + 10, { width: cardW - 20 });
    doc.font('Helvetica-Bold').fontSize(12).fillColor(label === 'Remaining' && Number(value) < 0 ? COLORS.danger : COLORS.text)
      .text(formatAmount(value), x + 10, cardY + 26, { width: cardW - 20, lineBreak: false, ellipsis: true, height: 16 });
    doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted).text(cur, x + 10, cardY + 42, { width: cardW - 20 });
  });
  doc.y = cardY + 70;
  keyValues([['Transferred to team members', formatMoney(data.totals.transferred, cur)]]);

  heading('Funds received');
  if (data.funding.length) {
    table(
      [
        { label: 'Date', width: 80 },
        { label: 'Reference', width: 175 },
        { label: 'Original amount', width: 120, align: 'right' },
        { label: `Amount (${cur})`, width: 120, align: 'right' },
      ],
      data.funding.map((f) => [formatDate(f.receivedOn), f.reference ?? '-', formatMoney(f.amount, f.currency), formatAmount(f.amountReporting)]),
      ['', 'Total received', '', formatAmount(data.totals.received)],
    );
  } else {
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text('No funds received in this period.');
  }

  doc.addPage();
  heading('Expenses');
  if (data.expenses.length) {
    table(
      [
        { label: 'Date', width: 62 },
        { label: 'ID', width: 80 },
        { label: 'Title', width: 110 },
        { label: 'Category', width: 78 },
        { label: 'Original', width: 92, align: 'right' },
        { label: cur, width: 73, align: 'right' },
      ],
      data.expenses.map((e) => [
        formatDate(e.spentOn),
        expenseCode(e.id),
        e.title,
        e.categoryName,
        `${formatAmount(e.amount)} ${e.currency}`,
        formatAmount(e.amountReporting),
      ]),
      ['', '', 'Total spent', '', '', formatAmount(data.totals.spent)],
    );
  } else {
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text('No expenses match this report.');
  }

  if (data.transfers.length) {
    heading('Money transferred to team members');
    doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted)
      .text('Transfers change who holds the money. They are not expenses and do not reduce the grant balance.', { width });
    doc.moveDown(0.5);
    table(
      [
        { label: 'Date', width: 70 },
        { label: 'Recipient', width: 120 },
        { label: 'Purpose', width: 125 },
        { label: 'Original', width: 100, align: 'right' },
        { label: cur, width: 80, align: 'right' },
      ],
      data.transfers.map((t) => [formatDate(t.sentOn), t.recipient, t.purpose, `${formatAmount(t.amount)} ${t.currency}`, formatAmount(t.amountReporting)]),
    );
  }

  doc.addPage();
  heading('Receipt documentation');
  for (const [index, e] of data.expenses.entries()) {
    if (onProgress && index % 5 === 0) await onProgress(index / Math.max(1, data.expenses.length));
    const caption = `${expenseCode(e.id)}  |  ${e.title}  |  ${formatDate(e.spentOn)}  |  ${formatMoney(e.amount, e.currency)}${e.currency !== cur ? ` (${formatMoney(e.amountReporting, cur)})` : ''}`;
    const writeCaption = () => {
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.text).text(caption, MARGIN, doc.y, { width });
      doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.muted).text(`${e.categoryName}  |  Paid by ${e.paidByName}`, MARGIN, doc.y, { width });
      doc.y += 4;
    };
    if (!e.attachments.length) {
      ensure(48);
      writeCaption();
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.warn).text('Receipt not attached', MARGIN, doc.y, { width });
      doc.y += 14;
      continue;
    }
    for (let i = 0; i < e.attachments.length; i++) {
      const a = e.attachments[i]!;
      const label = e.attachments.length > 1 ? ` (receipt ${i + 1} of ${e.attachments.length})` : '';
      if (a.mimeType === 'application/pdf') {
        ensure(48);
        writeCaption();
        doc.font('Helvetica').fontSize(9.5).fillColor(COLORS.text)
          .text(`PDF document attached${label}: ${a.fileName}. Included in the ZIP export and viewable in the app.`, MARGIN, doc.y, { width });
        doc.y += 14;
        continue;
      }
      const ratio = a.width && a.height ? a.height / a.width : 1.4;
      const maxH = 560;
      let imgW = width;
      let imgH = imgW * ratio;
      if (imgH > maxH) {
        imgH = maxH;
        imgW = imgH / ratio;
      }
      ensure(imgH + 46);
      writeCaption();
      if (label) doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.muted).text(label.trim(), MARGIN, doc.y, { width });
      let buffer: Buffer | null = null;
      try {
        buffer = await loadReceipt(a.storagePath);
        const y = doc.y + 4;
        doc.image(buffer, MARGIN + (width - imgW) / 2, y, { width: imgW, height: imgH });
        doc.rect(MARGIN + (width - imgW) / 2, y, imgW, imgH).lineWidth(0.5).strokeColor(COLORS.line).stroke();
        doc.y = y + imgH + 16;
      } catch {
        warnings.push(`${expenseCode(e.id)} ${e.title}: ${a.fileName}`);
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.danger)
          .text(`Receipt could not be loaded: ${a.fileName}`, MARGIN, doc.y + 4, { width });
        doc.y += 16;
      } finally {
        buffer = null;
      }
    }
  }
  if (!data.expenses.length) doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text('No expenses in this report.');

  doc.addPage();
  heading('Final totals');
  keyValues([
    ['Total received', formatMoney(data.totals.received, cur)],
    ['Total spent', formatMoney(data.totals.spent, cur)],
    ['Remaining balance', formatMoney(data.totals.remaining, cur)],
    ['Transferred to team members', formatMoney(data.totals.transferred, cur)],
  ]);
  heading('Spending by category');
  if (data.categories.length) {
    table(
      [
        { label: 'Category', width: 255 },
        { label: 'Expenses', width: 80, align: 'right' },
        { label: `Amount (${cur})`, width: 160, align: 'right' },
      ],
      data.categories.map((c) => [c.name, String(c.count), formatAmount(c.amount)]),
      ['Total', String(data.categories.reduce((n, c) => n + c.count, 0)), formatAmount(data.totals.spent)],
    );
  } else {
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text('No spending recorded.');
  }
  doc.moveDown(1);
  keyValues([
    ['Generated on', data.generatedAt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'],
    ['Generated by', data.generatedBy],
    ['Expenses included', String(data.expenses.length)],
    ['Receipts not attached', String(data.expenses.filter((e) => !e.attachments.length).length)],
  ]);
  if (warnings.length) {
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.danger)
      .text(`${warnings.length} receipt file(s) could not be loaded and are marked in the receipt section.`, MARGIN, doc.y, { width });
  }

  const pages = await finish(`${data.grant.name}  |  Financial report`);
  return { pages, warnings };
}

export interface ConsolidatedGrant {
  name: string;
  provider: string;
  reference: string | null;
  status: string;
  currency: string;
  startDate: string;
  endDate: string;
  totals: { approved: string; received: string; spent: string; remaining: string; transferred: string };
  expenseCount: number;
  missingReceipts: number;
  categories: { name: string; amount: string; count: number }[];
}

export interface ConsolidatedData {
  organizationName: string;
  period: { from: string | null; to: string | null };
  grants: ConsolidatedGrant[];
  currencyTotals: { currency: string; approved: string; received: string; spent: string; remaining: string }[];
  generatedBy: string;
  generatedAt: Date;
}

export async function buildConsolidatedPdf(data: ConsolidatedData, outputPath: string): Promise<PdfResult> {
  const { doc, heading, keyValues, table, muted, title, finish } = createPdf(outputPath, {
    title: 'All grants financial report',
    author: data.organizationName,
    subject: 'Consolidated grant financial report',
  });
  title(data.organizationName, 'All grants', 'Consolidated financial report');
  heading('Overview');
  keyValues([
    [
      'Reporting period',
      data.period.from || data.period.to
        ? `${data.period.from ? formatDate(data.period.from) : 'Start'} to ${data.period.to ? formatDate(data.period.to) : 'today'}`
        : 'Full grant periods',
    ],
    ['Grants included', String(data.grants.length)],
    ['Expenses included', String(data.grants.reduce((n, g) => n + g.expenseCount, 0))],
    ['Receipts not attached', String(data.grants.reduce((n, g) => n + g.missingReceipts, 0))],
  ]);
  heading('Totals by currency');
  if (data.currencyTotals.length) {
    table(
      [
        { label: 'Currency', width: 75 },
        { label: 'Approved', width: 105, align: 'right' },
        { label: 'Received', width: 105, align: 'right' },
        { label: 'Spent', width: 105, align: 'right' },
        { label: 'Remaining', width: 105, align: 'right' },
      ],
      data.currencyTotals.map((c) => [c.currency, formatAmount(c.approved), formatAmount(c.received), formatAmount(c.spent), formatAmount(c.remaining)]),
    );
    muted('Grants in different currencies are never added together.');
  } else {
    muted('No grants match this report.');
  }
  heading('Grants');
  if (data.grants.length) {
    table(
      [
        { label: 'Grant', width: 140 },
        { label: 'Cur.', width: 40 },
        { label: 'Received', width: 90, align: 'right' },
        { label: 'Spent', width: 90, align: 'right' },
        { label: 'Remaining', width: 90, align: 'right' },
        { label: 'No receipt', width: 45, align: 'right' },
      ],
      data.grants.map((g) => [g.name, g.currency, formatAmount(g.totals.received), formatAmount(g.totals.spent), formatAmount(g.totals.remaining), String(g.missingReceipts)]),
    );
  }
  for (const g of data.grants) {
    doc.addPage();
    heading(g.name);
    keyValues([
      ['Funding organization', g.provider],
      ['Grant reference', g.reference ?? 'Not set'],
      ['Grant period', `${formatDate(g.startDate)} to ${formatDate(g.endDate)}`],
      ['Status', g.status.charAt(0).toUpperCase() + g.status.slice(1)],
      ['Approved', formatMoney(g.totals.approved, g.currency)],
      ['Received', formatMoney(g.totals.received, g.currency)],
      ['Spent', formatMoney(g.totals.spent, g.currency)],
      ['Remaining', formatMoney(g.totals.remaining, g.currency)],
      ['Transferred to team members', formatMoney(g.totals.transferred, g.currency)],
      ['Expenses / without receipt', `${g.expenseCount} / ${g.missingReceipts}`],
    ]);
    if (g.categories.length) {
      doc.moveDown(0.5);
      table(
        [
          { label: 'Category', width: 255 },
          { label: 'Expenses', width: 80, align: 'right' },
          { label: `Amount (${g.currency})`, width: 160, align: 'right' },
        ],
        g.categories.map((c) => [c.name, String(c.count), formatAmount(c.amount)]),
        ['Total', String(g.expenseCount), formatAmount(g.totals.spent)],
      );
    } else {
      muted('No spending recorded in this period.');
    }
  }
  doc.moveDown(1);
  keyValues([
    ['Generated on', data.generatedAt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'],
    ['Generated by', data.generatedBy],
  ]);
  const pages = await finish(`${data.organizationName}  |  All grants report`);
  return { pages, warnings: [] };
}
