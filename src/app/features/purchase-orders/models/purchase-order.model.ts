import { Timestamp } from '@angular/fire/firestore';
import { BaseDocument } from '../../../core/models/base-document.model';
import { CurrencyName } from '../../../core/models/currency.model';
import { UnitType } from '../../items/models/item.model';

/**
 * Life of a purchase order:
 * DRAFT (editable) → ISSUED (sent to the supplier, locked) → INVOICED (the
 * supplier's invoice is recorded) → PAID. CANCELLED from any step before PAID.
 */
export enum PurchaseOrderStatus {
  DRAFT = 'DRAFT',
  ISSUED = 'ISSUED',
  INVOICED = 'INVOICED',
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
}

export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  [PurchaseOrderStatus.DRAFT]: 'Draft',
  [PurchaseOrderStatus.ISSUED]: 'Issued',
  [PurchaseOrderStatus.INVOICED]: 'Invoiced',
  [PurchaseOrderStatus.PAID]: 'Paid',
  [PurchaseOrderStatus.CANCELLED]: 'Cancelled',
};

/**
 * One thing bought from the supplier. Generated lines come from one item of
 * one reservation (key = `${reservationId}:${itemId}`), so the same cost is
 * never ordered twice; manual lines have no key.
 */
export interface PurchaseOrderLine {
  key: string | null;
  reservationId: string | null;
  salesOrderId: string | null;
  voucherRef: string | null; // the reservation's voucher number, for the supplier to match
  guestName: string | null;
  serviceDate: Timestamp | null;
  itemId: string | null;
  description: string; // item name, or free text on manual lines
  unitType: UnitType | null;
  qty: number;
  unitCost: number;
  total: number; // qty × unitCost, rounded to 2 decimals
}

export interface SupplierInvoice {
  number: string;
  date: Timestamp;
  amount: number; // what the supplier charged; may differ from the PO total
}

/**
 * What the company buys from one supplier (hotel, restaurant, excursion or
 * transport supplier) for its reservations. Amounts are VAT inclusive, like
 * item costs; vatPercent only shows the VAT part. Numbered per company by
 * the generatePurchaseOrderNumber Cloud Function.
 */
export interface PurchaseOrder extends BaseDocument {
  poNumber: number; // -1 until the Cloud Function sets it
  status: PurchaseOrderStatus;

  supplierId: string;
  supplierName: string;
  supplierEmail: string | null;
  currencyName: CurrencyName;

  // Service period covered by the lines (null while there are none)
  dateFrom: Timestamp | null;
  dateTo: Timestamp | null;

  lines: PurchaseOrderLine[];
  lineKeys: string[]; // keys of the generated lines, to skip them next time
  total: number;
  vatPercent: number; // e.g. 15; 0 when the supplier charges no VAT
  vatAmount: number;

  remarks: string | null; // printed on the purchase order
  internalRemarks: string | null;

  issuedAt: Timestamp | null;
  supplierInvoice: SupplierInvoice | null;
  paidAt: Timestamp | null;
  paymentRef: string | null;
  cancelledAt: Timestamp | null;
  cancelReason: string | null;
}

/** Statuses whose lines count as ordered (generation skips them). */
export const ACTIVE_PO_STATUSES: PurchaseOrderStatus[] = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.ISSUED,
  PurchaseOrderStatus.INVOICED,
  PurchaseOrderStatus.PAID,
];

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Totals, VAT part and service period of a set of lines. */
export function summarizeLines(
  lines: PurchaseOrderLine[],
  vatPercent: number,
): Pick<PurchaseOrder, 'total' | 'vatAmount' | 'dateFrom' | 'dateTo' | 'lineKeys'> {
  const total = round2(lines.reduce((s, l) => s + (l.total || 0), 0));
  const vat = (vatPercent || 0) / 100;
  const times = lines.map((l) => l.serviceDate?.toMillis()).filter((t): t is number => typeof t === 'number');
  return {
    total,
    vatAmount: round2(total - total / (1 + vat)),
    dateFrom: times.length ? Timestamp.fromMillis(Math.min(...times)) : null,
    dateTo: times.length ? Timestamp.fromMillis(Math.max(...times)) : null,
    lineKeys: lines.map((l) => l.key).filter((k): k is string => !!k),
  };
}

/** The voucher number printed on reservation vouchers (see sales-order print). */
export function voucherRefOf(reservationId: string): string {
  return `V-${reservationId.slice(0, 8).toUpperCase()}`;
}
