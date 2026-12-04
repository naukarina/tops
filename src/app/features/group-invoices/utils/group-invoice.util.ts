import { Timestamp } from '@angular/fire/firestore';

import { CreditNote } from '../../credit-notes/models/credit-note.model';
import { Reservation, ReservationStatus } from '../../reservations/models/reservation.model';
import { SalesOrder, SalesOrderStatus } from '../../sales-orders/models/sales-order.model';
import {
  GroupInvoiceGrouping,
  GroupInvoiceLine,
  InvoicedService,
  round2,
} from '../models/group-invoice.model';

/**
 * Finalized orders of a partner that are not invoiced yet: not on a grouped
 * invoice, and their own invoice not sent (that would invoice them twice).
 */
export function candidateOrders(orders: SalesOrder[], partnerId: string): SalesOrder[] {
  return orders
    .filter(
      (o) =>
        o.partnerId === partnerId &&
        o.status === SalesOrderStatus.FINALIZED &&
        !o.groupInvoiceId &&
        !o.invoiceSentAt,
    )
    .sort((a, b) => endMillis(a) - endMillis(b));
}

/** The day an order's services end: departure, else arrival, else the day it was finalized. */
export function orderEndDate(o: SalesOrder): Date | null {
  return (o.guestDepartureDate ?? o.guestArrivalDate ?? o.finalizedAt)?.toDate() ?? null;
}

function endMillis(o: SalesOrder): number {
  return orderEndDate(o)?.getTime() ?? 0;
}

export interface OrderGroup {
  key: string;
  label: string; // "November 2026", "File ABC123", "Selected orders"
  periodFrom: Date | null;
  periodTo: Date | null;
  fileRef: string | null;
  orders: SalesOrder[];
}

export interface Grouping {
  groups: OrderGroup[];
  skipped: { order: SalesOrder; reason: string }[];
}

/**
 * Splits a partner's orders into invoices:
 * - MONTH: one per month in which the order's services end
 * - FILE: one per file reference (orders without one are skipped)
 * - MANUAL: one invoice with all given orders
 */
export function groupOrders(orders: SalesOrder[], grouping: GroupInvoiceGrouping): Grouping {
  const skipped: Grouping['skipped'] = [];
  if (grouping === GroupInvoiceGrouping.MANUAL) {
    return {
      groups: orders.length ? [{ key: 'manual', label: 'Selected orders', periodFrom: null, periodTo: null, fileRef: null, orders }] : [],
      skipped,
    };
  }

  const byKey = new Map<string, OrderGroup>();
  for (const o of orders) {
    if (grouping === GroupInvoiceGrouping.FILE) {
      const ref = o.fileRef?.trim();
      if (!ref) {
        skipped.push({ order: o, reason: 'No file reference' });
        continue;
      }
      const key = ref.toUpperCase();
      const g = byKey.get(key) ?? { key, label: `File ${ref}`, periodFrom: null, periodTo: null, fileRef: ref, orders: [] };
      g.orders.push(o);
      byKey.set(key, g);
    } else {
      const end = orderEndDate(o);
      if (!end) {
        skipped.push({ order: o, reason: 'No dates' });
        continue;
      }
      const key = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}`;
      const g = byKey.get(key) ?? {
        key,
        label: end.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
        periodFrom: new Date(end.getFullYear(), end.getMonth(), 1),
        periodTo: new Date(end.getFullYear(), end.getMonth() + 1, 0),
        fileRef: null,
        orders: [],
      };
      g.orders.push(o);
      byKey.set(key, g);
    }
  }
  return { groups: [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key)), skipped };
}

/** Base-currency units per unit of each currency (the base currency is 1). */
export type RateTable = Map<string, number>;

/** Invoice-currency units for 1 unit of `from`. Throws when a rate is missing. */
export function crossRate(from: string, to: string, rates: RateTable): number {
  if (from === to) return 1;
  const f = rates.get(from);
  const t = rates.get(to);
  if (!f) throw new Error(`No exchange rate for ${from}. Add it under Currencies first.`);
  if (!t) throw new Error(`No exchange rate for ${to}. Add it under Currencies first.`);
  return Math.round((f / t) * 1e6) / 1e6;
}

function reservationLabel(r: Reservation): string {
  return r.productName || r.hotelName || r.type;
}

/**
 * The services of an order, what remains of each after its credit notes.
 * A cancelled reservation only counts when part of it was kept (e.g. a fee).
 * Anything the reservations do not explain (rounding, manual changes) becomes
 * an "Adjustment" so the services always add up to what the order owes.
 */
export function orderServices(order: SalesOrder, reservations: Reservation[], creditNotes: CreditNote[]): InvoicedService[] {
  const credited = new Map<string, number>();
  for (const n of creditNotes) for (const l of n.lines) credited.set(l.reservationId, (credited.get(l.reservationId) ?? 0) + l.amount);

  const services: InvoicedService[] = [];
  for (const r of reservations) {
    const c = credited.get(r.id) ?? 0;
    if (r.status === ReservationStatus.CANCELLED && c === 0) continue;
    const amount = round2((r.totalPrice ?? 0) - c);
    if (Math.abs(amount) < 0.005) continue;
    services.push({ date: r.date ?? r.startDate ?? null, description: reservationLabel(r), amount });
  }
  services.sort((a, b) => (a.date?.toMillis() ?? 0) - (b.date?.toMillis() ?? 0));

  const due = orderDue(order);
  const diff = round2(due - services.reduce((s, x) => s + x.amount, 0));
  if (Math.abs(diff) >= 0.01) services.push({ date: null, description: 'Adjustment', amount: diff });
  return services;
}

/** What the order owes: its total minus its credit notes. */
export function orderDue(order: Pick<SalesOrder, 'totalPrice' | 'creditedTotal'>): number {
  return round2((order.totalPrice ?? 0) - (order.creditedTotal ?? 0));
}

export function buildLine(
  order: SalesOrder,
  reservations: Reservation[],
  creditNotes: CreditNote[],
  invoiceCurrency: string,
  rates: RateTable,
): GroupInvoiceLine {
  const exchangeRate = crossRate(order.currencyName, invoiceCurrency, rates);
  const orderAmount = orderDue(order);
  return {
    salesOrderId: order.id,
    orderNumber: order.orderNumber > 0 ? order.orderNumber : null,
    guestName: order.guestName ?? null,
    fileRef: order.fileRef ?? null,
    arrival: order.guestArrivalDate ?? null,
    departure: order.guestDepartureDate ?? null,
    orderCurrency: order.currencyName,
    orderAmount,
    exchangeRate,
    amount: round2(orderAmount * exchangeRate),
    services: orderServices(order, reservations, creditNotes),
  };
}

/** Converts a line again at new rates (drafts). */
export function reprice(line: GroupInvoiceLine, invoiceCurrency: string, rates: RateTable): GroupInvoiceLine {
  const exchangeRate = crossRate(line.orderCurrency, invoiceCurrency, rates);
  return { ...line, exchangeRate, amount: round2(line.orderAmount * exchangeRate) };
}

export interface Allocation {
  line: GroupInvoiceLine;
  amount: number; // in the invoice currency
  orderAmount: number; // the same, in the order currency
}

/**
 * Spreads money received on the invoice over its orders, oldest first, each
 * up to what it still owes on the invoice (`paidPerOrder`, invoice currency).
 * Whatever is left after every order is paid goes to the last one (overpaid).
 *
 * `paidOrderPerOrder` (order currency) lets the part that completes an order
 * bring it to exactly what it owes, whatever the rounding of earlier parts.
 */
export function allocatePayment(
  lines: GroupInvoiceLine[],
  paidPerOrder: Map<string, number>,
  amount: number,
  paidOrderPerOrder: Map<string, number> = new Map(),
): Allocation[] {
  const result: Allocation[] = [];
  let left = round2(amount);
  const convert = (line: GroupInvoiceLine, take: number, open: number) =>
    Math.abs(take - open) < 0.005
      ? round2(line.orderAmount - (paidOrderPerOrder.get(line.salesOrderId) ?? 0)) // completes the order
      : round2(take / (line.exchangeRate || 1));
  for (const line of lines) {
    if (left <= 0) break;
    const open = round2(line.amount - (paidPerOrder.get(line.salesOrderId) ?? 0));
    if (open <= 0) continue;
    const take = Math.min(open, left);
    result.push({ line, amount: take, orderAmount: convert(line, take, open) });
    left = round2(left - take);
  }
  if (left > 0 && lines.length) {
    // Overpaid: the extra goes to the last order, converted at its rate.
    const last = lines[lines.length - 1];
    const extraOrder = round2(left / (last.exchangeRate || 1));
    const existing = result.find((a) => a.line === last);
    if (existing) {
      existing.amount = round2(existing.amount + left);
      existing.orderAmount = round2(existing.orderAmount + extraOrder);
    } else {
      result.push({ line: last, amount: left, orderAmount: extraOrder });
    }
  }
  return result;
}

/** What each order already received on this invoice, in the order's currency. */
export function paidOrderCurrencyPerOrder(
  lines: GroupInvoiceLine[],
  payments: { salesOrderId: string; amount: number; currencyName: string }[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (const p of payments) {
    const line = lines.find((l) => l.salesOrderId === p.salesOrderId);
    if (!line || p.currencyName !== line.orderCurrency) continue;
    map.set(p.salesOrderId, round2((map.get(p.salesOrderId) ?? 0) + p.amount));
  }
  return map;
}

/** Money received so far per order on this invoice, in the invoice currency. */
export function paidPerOrderOnInvoice(
  lines: GroupInvoiceLine[],
  payments: { salesOrderId: string; amount: number; currencyName: string; groupInvoiceAmount?: number | null }[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (const p of payments) {
    const line = lines.find((l) => l.salesOrderId === p.salesOrderId);
    if (!line) continue;
    // The amount as received when known; else converted back at the invoice's rate.
    const inInvoice =
      p.groupInvoiceAmount != null
        ? p.groupInvoiceAmount
        : p.currencyName === line.orderCurrency
          ? p.amount * line.exchangeRate
          : p.amount;
    map.set(p.salesOrderId, round2((map.get(p.salesOrderId) ?? 0) + inInvoice));
  }
  return map;
}

export function toTimestamp(d: Date | null): Timestamp | null {
  return d ? Timestamp.fromDate(d) : null;
}
