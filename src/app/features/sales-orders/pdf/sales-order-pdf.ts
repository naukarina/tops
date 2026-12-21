import type { jsPDF as JsPDF } from 'jspdf';
import type { UserOptions } from 'jspdf-autotable';
import { addOnsLabel, withChargedAddOnRows } from '../../add-ons/utils/add-on.util';

import type { Company } from '../../../core/models/company.model';
import type { Guest } from '../../guests/models/guest.model';
import type { Partner } from '../../partners/models/partner.model';
import { Reservation, ReservationStatus, ReservationType as RT } from '../../reservations/models/reservation.model';
import { SalesOrder, SalesOrderStatus } from '../models/sales-order.model';
import { VOUCHER_TEXTS } from './voucher-texts';

/**
 * Proforma and vouchers of a sales order, drawn as text PDFs with jsPDF
 * (layouts follow the old app's documents). Pure: the caller loads the data
 * and passes the libraries in, so jsPDF is only loaded when a PDF is made.
 */

export type SalesOrderPdfKind = 'proforma' | 'transfer' | 'accommodation' | 'service';

export interface SalesOrderPdfData {
  order: SalesOrder;
  reservations: Reservation[]; // the order's reservations, cancelled ones included
  company: Company | null;
  guest: Guest | null;
  partner: Partner | null;
  today: Date;
}

export interface PdfLibs {
  jsPDF: typeof JsPDF;
  autoTable: (doc: JsPDF, options: UserOptions) => void;
}

export const PDF_KIND_LABELS: Record<SalesOrderPdfKind, string> = {
  proforma: 'Proforma',
  transfer: 'Transfer vouchers',
  accommodation: 'Accommodation vouchers',
  service: 'Service vouchers',
};

const TRANSFER_TYPES = [RT.ARRIVAL, RT.DEPARTURE, RT.INTER, RT.SHUTTLE];
const SERVICE_TYPES = [RT.EXCURSION];

// --- Layout ---
const PAGE_W = 210;
const PAGE_H = 297;
const M = 14; // margin
const CONTENT_W = PAGE_W - 2 * M;
const ACCENT: [number, number, number] = [33, 33, 33];
const MUTED: [number, number, number] = [110, 110, 110];

// --- Small helpers ---
const round2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number | null | undefined) =>
  (n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function toDate(t: unknown): Date | null {
  const d = (t as { toDate?: () => Date } | null)?.toDate?.();
  return d instanceof Date ? d : null;
}

function fmtDate(t: unknown): string {
  const d = t instanceof Date ? t : toDate(t);
  if (!d) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function nights(r: Reservation): number | null {
  const a = toDate(r.startDate);
  const b = toDate(r.endDate);
  if (!a || !b) return null;
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 86_400_000));
}

function serviceDate(r: Reservation): number {
  return (toDate(r.date) ?? toDate(r.startDate))?.getTime() ?? 0;
}

function paxText(p: { adult: number | null; child: number | null; infant: number | null } | null | undefined): string {
  return `${p?.adult ?? 0} Adults, ${p?.child ?? 0} Children, ${p?.infant ?? 0} Infant`;
}

function pickup(r: Reservation): string {
  return r.fulfillment?.plannedPickupTime || r.pickupTime || '';
}

function isRodrigues(r: Reservation): boolean {
  return (r.productName ?? '').toLowerCase().includes('rodrigues');
}

export function orderCode(order: SalesOrder): string {
  return order.orderNumber > 0 ? String(order.orderNumber).padStart(7, '0') : 'DRAFT';
}

export function voucherNo(r: Reservation): string {
  return `V-${r.id.slice(0, 8).toUpperCase()}`;
}

/** VAT rate as a fraction: company.vat may be stored as 15 or 0.15. */
function vatFraction(company: Company | null): number {
  const v = company?.vat ?? 0;
  return v > 1 ? v / 100 : v;
}

function active(data: SalesOrderPdfData): Reservation[] {
  return data.reservations
    .filter((r) => r.status !== ReservationStatus.CANCELLED)
    .sort((a, b) => serviceDate(a) - serviceDate(b));
}

/** The reservations a document is about; empty means there is nothing to print. */
export function reservationsFor(kind: SalesOrderPdfKind, data: SalesOrderPdfData): Reservation[] {
  const list = active(data);
  switch (kind) {
    case 'proforma':
      return list;
    case 'transfer':
      return list.filter((r) => TRANSFER_TYPES.includes(r.type));
    case 'accommodation':
      return list.filter((r) => r.type === RT.ACCOMMODATION);
    case 'service':
      return list.filter((r) => SERVICE_TYPES.includes(r.type));
  }
}

export function pdfFileName(kind: SalesOrderPdfKind, order: SalesOrder): string {
  return `${PDF_KIND_LABELS[kind].replace(/\s+/g, '_')}_${orderCode(order)}.pdf`;
}

// --- Drawing ---

class Writer {
  y = M;
  constructor(
    readonly doc: JsPDF,
    readonly libs: PdfLibs,
    readonly company: Company | null,
  ) {}

  get companyName(): string {
    return this.company?.name ?? '';
  }

  text(s: string): string {
    return s.replace(/\{company\}/g, this.companyName);
  }

  font(size: number, style: 'normal' | 'bold' | 'italic' = 'normal', color = ACCENT): void {
    this.doc.setFont('helvetica', style);
    this.doc.setFontSize(size);
    this.doc.setTextColor(...color);
  }

  hr(): void {
    this.doc.setDrawColor(200, 200, 200);
    this.doc.setLineWidth(0.3);
    this.doc.line(M, this.y, PAGE_W - M, this.y);
    this.y += 5;
  }

  /** Room for `h` mm, else a new page. */
  ensure(h: number): void {
    if (this.y + h > PAGE_H - M) {
      this.doc.addPage();
      this.y = M;
    }
  }

  /** Wrapped paragraph lines at the current position. */
  para(lines: string[], size = 9, style: 'normal' | 'bold' | 'italic' = 'normal'): void {
    this.font(size, style);
    const lh = size * 0.45;
    for (const line of lines) {
      if (!line) {
        this.y += lh * 0.6;
        continue;
      }
      const wrapped = this.doc.splitTextToSize(this.text(line), CONTENT_W) as string[];
      this.ensure(wrapped.length * lh);
      this.doc.text(wrapped, M, this.y);
      this.y += wrapped.length * lh;
    }
  }

  /** Company letterhead: name left, contact lines right, between rules. */
  letterhead(): void {
    const lh = this.company?.letterhead ?? {};
    this.hr();
    const top = this.y;
    this.font(16, 'bold');
    this.doc.text(this.companyName, M, top + 6);
    const right = [
      lh.address ?? '',
      [lh.phone ? `T: ${lh.phone}` : '', lh.email ? `E: ${lh.email}` : ''].filter(Boolean).join(' | '),
      [lh.vatNumber ? `VAT No.: ${lh.vatNumber}` : '', lh.registrationNumber ? `BRN: ${lh.registrationNumber}` : '']
        .filter(Boolean)
        .join(' | '),
    ].filter(Boolean);
    this.font(8, 'normal', MUTED);
    let ry = top + 2;
    for (const line of right) {
      const wrapped = this.doc.splitTextToSize(line, CONTENT_W * 0.6) as string[];
      this.doc.text(wrapped, PAGE_W - M, ry, { align: 'right' });
      ry += wrapped.length * 3.6;
    }
    this.y = Math.max(top + 10, ry) + 1;
    this.hr();
  }

  table(options: UserOptions): void {
    this.libs.autoTable(this.doc, {
      startY: this.y,
      margin: { left: M, right: M },
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.8, textColor: ACCENT, lineColor: [210, 210, 210] },
      headStyles: { fillColor: [240, 240, 240], textColor: ACCENT, fontStyle: 'bold' },
      ...options,
    });
    this.y = ((this.doc as any).lastAutoTable?.finalY ?? this.y) + 6;
  }

  sectionTitle(title: string): void {
    this.ensure(14);
    this.font(10, 'bold');
    this.doc.text(title, M, this.y);
    this.y += 2;
  }

  /** Label/value rows without borders. */
  keyValues(rows: [string, string][]): void {
    this.table({
      theme: 'plain',
      body: rows,
      styles: { fontSize: 9, cellPadding: { top: 0.8, bottom: 0.8, left: 0, right: 2 } },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 42 } },
    });
  }
}

// --- Proforma ---

function drawProforma(w: Writer, data: SalesOrderPdfData): void {
  const { order, guest, partner } = data;
  const doc = w.doc;
  w.letterhead();

  // Left: title and the partner billed; right: date, guest and pax.
  const top = w.y;
  w.font(13, 'bold');
  doc.text(`PROFORMA INVOICE - ${orderCode(order)}`, M, top + 4);
  w.font(10, 'bold');
  doc.text(order.partnerName || '', M, top + 10);
  w.font(9);
  const c = partner?.contactInfo ?? {};
  const address = [c.address, [c.zip, c.town].filter(Boolean).join(' '), c.country].filter(Boolean) as string[];
  address.forEach((line, i) => doc.text(line, M, top + 15 + i * 4));

  const pax = guest?.pax;
  w.font(9);
  doc.text(`Date: ${fmtDate(data.today)}`, PAGE_W - M, top + 4, { align: 'right' });
  w.font(9, 'bold');
  doc.text([order.guestName, order.fileRef].filter(Boolean).join(' | '), PAGE_W - M, top + 10, { align: 'right' });
  w.font(9);
  doc.text(
    `No. of Pax: Adult: ${pax?.adult ?? 0} | Child: ${pax?.child ?? 0} | Infant: ${pax?.infant ?? 0}`,
    PAGE_W - M,
    top + 15,
    { align: 'right' },
  );
  w.y = top + Math.max(22, 17 + address.length * 4);

  // Charged add-ons get their own rows (same total).
  const lines = withChargedAddOnRows(active(data));
  const num = { halign: 'right' as const };
  const disc = (r: Reservation) => (r.discountPercent ? `${r.discountPercent} %` : '');
  /** Adds a discount column only when a line of the table has one. */
  const withDisc = (rows: Reservation[], head: string[], body: (r: Reservation) => string[]) => {
    const hasDisc = rows.some((r) => !!r.discountPercent);
    const h = hasDisc ? [...head.slice(0, -1), 'Disc.', head[head.length - 1]] : head;
    const b = rows.map((r) => {
      const cells = body(r);
      return hasDisc ? [...cells.slice(0, -1), disc(r), cells[cells.length - 1]] : cells;
    });
    const n = h.length;
    // Qty, prices, discount and total are the right-hand numeric columns.
    const numericFrom = n - (hasDisc ? 4 : 3);
    const columnStyles: Record<number, { halign: 'right' }> = {};
    for (let i = numericFrom; i < n; i++) columnStyles[i] = num;
    return { head: [h], body: b, columnStyles };
  };

  const airport = lines.filter((r) => r.type === RT.ARRIVAL || r.type === RT.DEPARTURE);
  if (airport.length) {
    w.sectionTitle('Service Transfer');
    w.table(
      withDisc(
        airport,
        ['Date', 'Details', 'Product', 'Flight', 'Flight time', 'Qty', 'Unit price', 'Total'],
        (r) => [
          fmtDate(r.date),
          r.type === RT.ARRIVAL ? 'Arrival Transfer' : 'Departure Transfer',
          r.productName ?? '',
          r.flightNumber ?? '',
          r.flightTime ?? '',
          String(r.qty ?? 1),
          money(r.unitPrice),
          money(r.totalPrice),
        ],
      ),
    );
  }

  const inter = lines.filter((r) => r.type === RT.INTER);
  if (inter.length) {
    w.sectionTitle('Service Inter hotel');
    w.table(
      withDisc(
        inter,
        ['Date', 'Details', 'Product', 'From', 'To', 'Qty', 'Unit price', 'Total'],
        (r) => [
          fmtDate(r.date),
          'Inter Hotel',
          r.productName ?? '',
          r.fromLocation ?? '',
          r.toLocation ?? '',
          String(r.qty ?? 1),
          money(r.unitPrice),
          money(r.totalPrice),
        ],
      ),
    );
  }

  const other = lines.filter((r) => r.type === RT.EXCURSION || r.type === RT.SHUTTLE);
  if (other.length) {
    w.sectionTitle('Service Excursion / other');
    w.table(
      withDisc(other, ['Date', 'Product', 'Qty', 'Unit price', 'Total'], (r) => [
        fmtDate(r.date),
        r.productName ?? '',
        String(r.qty ?? 1),
        money(r.unitPrice),
        money(r.totalPrice),
      ]),
    );
  }

  const stays = lines.filter((r) => r.type === RT.ACCOMMODATION);
  if (stays.length) {
    w.sectionTitle('Service Accommodation');
    w.table(
      withDisc(stays, ['Hotel', 'Check-in', 'Check-out', 'Nights', 'Qty', 'Unit price', 'Total'], (r) => [
        r.hotelName ?? '',
        fmtDate(r.startDate),
        fmtDate(r.endDate),
        String(nights(r) ?? ''),
        String(r.qty ?? 1),
        money(r.unitPrice),
        money(r.totalPrice),
      ]),
    );
  }

  // Totals: prices include VAT.
  const total = round2(lines.reduce((s, r) => s + (r.totalPrice || 0), 0));
  const vat = vatFraction(data.company);
  const sub = round2(total / (1 + vat));
  const cur = order.currencyName ?? '';
  w.ensure(24);
  w.table({
    theme: 'plain',
    margin: { left: PAGE_W - M - 80, right: M },
    tableWidth: 80,
    body: [
      ['SUB TOTAL', `${cur} ${money(sub)}`],
      [`VAT ${round2(vat * 100)} %`, `${cur} ${money(round2(total - sub))}`],
      ['TOTAL', `${cur} ${money(total)}`],
      // Semi-finalized: the down payment asked.
      ...(order.status === SalesOrderStatus.SEMI_FINALIZED && order.downPayment
        ? [[
            `DOWN PAYMENT${order.downPayment.dueDate ? ' by ' + fmtDate(order.downPayment.dueDate) : ''}`,
            `${cur} ${money(order.downPayment.amount)}`,
          ]]
        : []),
    ],
    styles: { fontSize: 9.5, cellPadding: 1.2 },
    columnStyles: { 0: { fontStyle: 'bold' }, 1: { halign: 'right' } },
    didParseCell: (h) => {
      if (h.row.index === 2) {
        h.cell.styles.fontStyle = 'bold';
        h.cell.styles.fontSize = 11;
      }
    },
  });

  // Conditions and bank details, from the company settings.
  const footer = data.company?.letterhead?.invoiceFooter;
  if (footer) {
    w.y += 2;
    w.para(footer.split(/\r?\n/), 8.5);
  }
}

// --- Vouchers ---

function voucherHeader(w: Writer, data: SalesOrderPdfData, r: Reservation, title: string): void {
  const { order } = data;
  w.letterhead();
  w.font(13, 'bold');
  w.doc.text(`${title} - ${orderCode(order)}`, M, w.y + 2);
  w.font(9, 'normal', MUTED);
  w.doc.text(`Voucher ${voucherNo(r)}`, PAGE_W - M, w.y + 2, { align: 'right' });
  w.y += 8;
  w.font(10, 'bold');
  w.doc.text([order.tourOperatorName, order.fileRef].filter(Boolean).join(' | '), M, w.y);
  w.y += 4;
  w.hr();
}

function clientBlock(w: Writer, data: SalesOrderPdfData, r: Reservation, hotel: string | null): void {
  w.keyValues([
    ['Client Name/s:', data.order.guestName ?? ''],
    ['Number of pax:', paxText(r.pax)],
    ['Hotel Name:', hotel ?? ''],
  ]);
}

function drawAirportVoucher(w: Writer, data: SalesOrderPdfData, r: Reservation): void {
  const isArrival = r.type === RT.ARRIVAL;
  voucherHeader(w, data, r, isArrival ? 'ARRIVAL VOUCHER' : 'DEPARTURE VOUCHER');
  clientBlock(w, data, r, isArrival ? r.toLocation : r.fromLocation);

  const p = r.pax;
  const details = [
    `Date: ${fmtDate(r.date)}`,
    `${isArrival ? 'Product' : 'Type of Transfer'}: ${r.productName ?? ''}`,
    `Flight: ${r.flightNumber ?? ''} | Time: ${r.flightTime ?? ''}`,
    isArrival ? `From: Airport | To: ${r.toLocation ?? ''}` : `From: ${r.fromLocation ?? ''} | To: Airport`,
    ...(pickup(r) && !isArrival ? [`Pickup time: ${pickup(r)}`] : []),
    `No. of Pax: ${p?.adult ?? 0} Adults | ${p?.child ?? 0} Children | ${p?.infant ?? 0} Infant`,
    ...(r.addons?.length ? [`Add-ons: ${addOnsLabel(r.addons)}`] : []),
    ...(r.remarks ? ['', `Remarks: ${r.remarks}`] : []),
  ];
  const t = VOUCHER_TEXTS;
  const instructions = isRodrigues(r)
    ? [t.rodrigues.provider, ...(isArrival ? [t.rodrigues.meetAndGreet] : t.rodrigues.returnTransfer), ...t.rodrigues.contacts]
    : isArrival
      ? t.arrival
      : t.departure;

  w.table({
    head: [
      [
        `${isArrival ? 'ARRIVAL' : 'DEPARTURE'} TRANSFER DETAILS`,
        'TRANSFER INSTRUCTION / INSTRUCTION DE TRANSFERT',
      ],
    ],
    body: [[details.join('\n'), instructions.map((s) => w.text(s)).join('\n')]],
    styles: { fontSize: 9, cellPadding: 3, valign: 'top' },
    columnStyles: { 0: { cellWidth: CONTENT_W * 0.45 } },
  });
}

function drawInterVoucher(w: Writer, data: SalesOrderPdfData, r: Reservation): void {
  voucherHeader(w, data, r, r.type === RT.SHUTTLE ? 'SHUTTLE VOUCHER' : 'INTER VOUCHER');
  clientBlock(w, data, r, r.fromLocation);
  w.table({
    head: [['Date', 'Product', 'Qty', 'From', 'To', 'Pickup time', 'Remarks']],
    body: [
      [fmtDate(r.date), r.productName ?? '', String(r.qty ?? 1), r.fromLocation ?? '', r.toLocation ?? '', pickup(r), r.remarks ?? ''],
    ],
  });
  w.sectionTitle('Instructions');
  w.y += 3;
  w.para(VOUCHER_TEXTS.inter);
}

function drawServiceVoucher(w: Writer, data: SalesOrderPdfData, r: Reservation): void {
  voucherHeader(w, data, r, 'SERVICE / EXCURSION VOUCHER');
  clientBlock(w, data, r, r.fromLocation);
  w.table({
    head: [['Date', 'Product', 'Qty', 'Pickup time', 'Remarks']],
    body: [[fmtDate(r.date), r.productName ?? '', String(r.qty ?? 1), pickup(r), r.remarks ?? '']],
  });
  const choices = (r.itemChoices ?? []).filter((c) => c.itemName);
  if (choices.length) {
    w.keyValues(choices.map((c) => [`${c.virtualItemName}:`, c.itemName ?? '']));
  }
  const t = VOUCHER_TEXTS;
  w.sectionTitle(isRodrigues(r) ? 'Information :' : 'Conditions :');
  w.y += 3;
  w.para(isRodrigues(r) ? [...t.rodrigues.excursion, ...t.rodrigues.contacts] : t.service);
}

function drawAccommodationVoucher(w: Writer, data: SalesOrderPdfData, r: Reservation): void {
  voucherHeader(w, data, r, 'ACCOMMODATION VOUCHER');
  const lines = active(data);
  const arrival = lines.find((x) => x.type === RT.ARRIVAL);
  const departure = lines.find((x) => x.type === RT.DEPARTURE);
  const flight = (x: Reservation | undefined, fallback: unknown) =>
    x
      ? `${fmtDate(x.date)} | Flight: ${x.flightNumber ?? ''} | Time: ${x.flightTime ?? ''}`
      : fmtDate(fallback);

  w.sectionTitle('Client Details');
  w.y += 2;
  w.keyValues([
    ['Hotel Name:', r.hotelName ?? ''],
    ['Client Name/s:', data.order.guestName ?? ''],
    ['Number of pax:', paxText(r.pax)],
    ['Arrival Date:', flight(arrival, data.order.guestArrivalDate)],
    ['Departure Date:', flight(departure, data.order.guestDepartureDate)],
  ]);
  w.sectionTitle('Booking Details');
  w.y += 2;
  w.keyValues([
    ['Check-in Date:', fmtDate(r.startDate)],
    ['Check-out Date:', fmtDate(r.endDate)],
    ['No. of Nights:', String(nights(r) ?? '')],
    ['Rooms:', String(r.qty ?? 1)],
    ['Special Offers / Remarks:', r.remarks ?? ''],
  ]);
  w.hr();
}

/** Builds the document; the caller checks reservationsFor() first for vouchers. */
export function buildSalesOrderPdf(kind: SalesOrderPdfKind, data: SalesOrderPdfData, libs: PdfLibs): JsPDF {
  const doc = new libs.jsPDF({ unit: 'mm', format: 'a4' });
  const w = new Writer(doc, libs, data.company);
  if (kind === 'proforma') {
    drawProforma(w, data);
    return doc;
  }
  // Vouchers: one page per reservation.
  reservationsFor(kind, data).forEach((r, i) => {
    if (i > 0) {
      doc.addPage();
      w.y = M;
    }
    if (r.type === RT.ARRIVAL || r.type === RT.DEPARTURE) drawAirportVoucher(w, data, r);
    else if (r.type === RT.INTER || r.type === RT.SHUTTLE) drawInterVoucher(w, data, r);
    else if (r.type === RT.ACCOMMODATION) drawAccommodationVoucher(w, data, r);
    else drawServiceVoucher(w, data, r);
  });
  return doc;
}
