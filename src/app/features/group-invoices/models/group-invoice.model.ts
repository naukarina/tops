import { Timestamp } from '@angular/fire/firestore';
import { BaseDocument } from '../../../core/models/base-document.model';
import { CurrencyName } from '../../../core/models/currency.model';

/**
 * One invoice for several finalized sales orders of the same partner
 * (usually a tour operator): per month or per file, in the partner's
 * currency. Each order is one line; its services are kept for the detail.
 *
 * Amounts of an order are converted from the order currency into the invoice
 * currency through the base currency, at the company rates of the day the
 * draft was made (refreshable while it is a draft, frozen once issued).
 *
 * The orders point back to it (salesOrder.groupInvoiceId) so they are not
 * invoiced twice. Payments are still recorded per order (allocated from the
 * amount received), so the order balances stay right.
 */

export enum GroupInvoiceStatus {
  DRAFT = 'DRAFT',
  ISSUED = 'ISSUED',
  CANCELLED = 'CANCELLED',
}

export const GROUP_INVOICE_STATUS_LABELS: Record<GroupInvoiceStatus, string> = {
  [GroupInvoiceStatus.DRAFT]: 'Draft',
  [GroupInvoiceStatus.ISSUED]: 'Issued',
  [GroupInvoiceStatus.CANCELLED]: 'Cancelled',
};

export enum GroupInvoiceGrouping {
  MONTH = 'MONTH', // all orders of the partner ending in one month
  FILE = 'FILE', // all orders of one file reference
  MANUAL = 'MANUAL', // orders picked by hand
}

export const GROUPING_LABELS: Record<GroupInvoiceGrouping, string> = {
  [GroupInvoiceGrouping.MONTH]: 'Per month',
  [GroupInvoiceGrouping.FILE]: 'Per file',
  [GroupInvoiceGrouping.MANUAL]: 'Selected orders',
};

/** A service of an order, in the order currency. */
export interface InvoicedService {
  date: Timestamp | null;
  description: string;
  amount: number;
}

/** One sales order on the invoice. */
export interface GroupInvoiceLine {
  salesOrderId: string;
  orderNumber: number | null;
  guestName: string | null;
  fileRef: string | null;
  arrival: Timestamp | null;
  departure: Timestamp | null;
  orderCurrency: CurrencyName;
  orderAmount: number; // due on the order: total âˆ’ credit notes, in orderCurrency
  exchangeRate: number; // invoice-currency units for 1 orderCurrency unit
  amount: number; // orderAmount Ã— exchangeRate, in the invoice currency
  services: InvoicedService[]; // in orderCurrency; they add up to orderAmount
}

export interface GroupInvoiceBillTo {
  name: string;
  address: string | null; // address, zip town, country on separate lines
  vatNumber: string | null;
  brn: string | null;
  email: string | null;
}

export interface GroupInvoice extends BaseDocument {
  invoiceNumber: number; // -1 until issued (numbered by the Cloud Function)
  status: GroupInvoiceStatus;
  grouping: GroupInvoiceGrouping;
  periodFrom: Timestamp | null; // MONTH: first and last day of the month
  periodTo: Timestamp | null;
  fileRef: string | null; // FILE

  partnerId: string;
  partnerName: string;
  billTo: GroupInvoiceBillTo;

  currencyName: CurrencyName;
  ratesDate: Timestamp; // when the exchange rates were taken
  lines: GroupInvoiceLine[];
  salesOrderIds: string[]; // for queries
  total: number; // in currencyName, VAT included
  vatPercent: number;
  vatAmount: number; // VAT part of the total

  invoiceDate: Timestamp | null; // set when issued
  dueDate: Timestamp | null;
  remarks: string | null; // printed
  issuedAt: Timestamp | null;
  sentAt: Timestamp | null;
  sentByName: string | null;
  cancelledAt: Timestamp | null;
  cancelReason: string | null;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

export function groupInvoiceNo(inv: Pick<GroupInvoice, 'invoiceNumber'>): string {
  return inv.invoiceNumber > 0 ? `G-${inv.invoiceNumber}` : 'Draft';
}

/** Total and VAT part (VAT included in the prices) of some lines. */
export function summarizeGroupLines(lines: GroupInvoiceLine[], vatPercent: number): Pick<GroupInvoice, 'total' | 'vatAmount' | 'salesOrderIds'> {
  const total = round2(lines.reduce((s, l) => s + l.amount, 0));
  const vat = vatPercent / 100;
  return {
    total,
    vatAmount: round2(total - total / (1 + vat)),
    salesOrderIds: lines.map((l) => l.salesOrderId),
  };
}
