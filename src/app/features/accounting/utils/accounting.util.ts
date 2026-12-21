import { CreditNote } from '../../credit-notes/models/credit-note.model';
import { GroupInvoice, GroupInvoiceStatus } from '../../group-invoices/models/group-invoice.model';
import { Payment, PaymentMethod } from '../../payments/models/payment.model';
import { PaymentState, PaymentSummary, summarizePayments } from '../../payments/utils/payment-check.util';
import { PurchaseOrder, PurchaseOrderStatus } from '../../purchase-orders/models/purchase-order.model';
import { Remittance } from '../../sales-reps/models/sales-rep.model';
import { SalesOrder, SalesOrderStatus } from '../../sales-orders/models/sales-order.model';
import { DownPaymentStatus, downPaymentStatus } from '../../sales-orders/utils/down-payment.util';

/**
 * The daily finance lists, computed from plain data so they can be tested:
 * - to finalize: draft and semi-finalized orders whose services are over (finalizing = ready to invoice)
 * - down payments due: semi-finalized orders whose down payment is not received yet
 * - to invoice: finalized orders whose invoice was not sent yet
 * - open balances: finalized orders not fully paid (or overpaid)
 * - POs to pay: issued or invoiced purchase orders
 * - credit notes, with the refund still due on their order
 * - remittance: money sales reps collected and have not handed over yet
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 24 * 60 * 60 * 1000;

export interface OrderRow {
  order: SalesOrder;
  summary: PaymentSummary;
  endDate: Date | null; // departure (or arrival) date
  servicesOver: boolean; // endDate before today
  daysSince: number | null; // since the end of services, finalizing or sending, depending on the list
}

export interface DownPaymentRow extends OrderRow {
  downPayment: DownPaymentStatus;
}

export interface PurchaseOrderRow {
  po: PurchaseOrder;
  amountDue: number; // supplier invoice amount when received, else the PO total
  invoiceDiffers: boolean; // the supplier invoice is not the PO total
  daysSince: number | null; // since the supplier invoice date (or the issue)
}

export interface CreditNoteRow {
  note: CreditNote;
  order: SalesOrder | null;
  refunded: number; // paid back against this credit note (positive)
  refundDue: number; // the order is overpaid by this much (0 when not)
}

export interface CollectorGroup {
  method: PaymentMethod;
  currencyName: string;
  count: number;
  total: number;
}

export interface CollectorRow {
  userId: string;
  name: string;
  groups: CollectorGroup[];
  totalBase: number;
  oldest: Date | null;
}

export interface AccountingInput {
  orders: SalesOrder[];
  payments: Payment[];
  creditNotes: CreditNote[];
  purchaseOrders: PurchaseOrder[];
  remittances: Remittance[];
  groupInvoices?: GroupInvoice[];
  salesRepIds: Set<string>; // only their collected money is remitted
  orderRates: Map<string, number>; // base units per 1 unit of an order currency
  today: Date;
}

export interface AccountingLists {
  toFinalize: OrderRow[];
  downPaymentsDue: DownPaymentRow[];
  toInvoice: OrderRow[];
  groupInvoicesToSend: GroupInvoice[];
  openBalances: OrderRow[];
  purchaseOrders: PurchaseOrderRow[];
  creditNotes: CreditNoteRow[];
  collectors: CollectorRow[];
  recentRemittances: Remittance[];
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function daysBetween(from: Date | null | undefined, today: Date): number | null {
  if (!from) return null;
  return Math.max(0, Math.round((startOfDay(today) - startOfDay(from)) / DAY));
}

export function buildAccountingLists(input: AccountingInput): AccountingLists {
  const { today } = input;
  const todayStart = startOfDay(today);

  const paymentsByOrder = new Map<string, Payment[]>();
  for (const p of input.payments) paymentsByOrder.set(p.salesOrderId, [...(paymentsByOrder.get(p.salesOrderId) ?? []), p]);

  const rowOf = (order: SalesOrder): OrderRow => {
    const end = order.guestDepartureDate?.toDate() ?? order.guestArrivalDate?.toDate() ?? null;
    return {
      order,
      summary: summarizePayments(order, paymentsByOrder.get(order.id) ?? [], input.orderRates.get(order.currencyName) ?? 1),
      endDate: end,
      servicesOver: !!end && startOfDay(end) < todayStart,
      daysSince: null,
    };
  };
  const ordersById = new Map(input.orders.map((o) => [o.id, o]));
  const time = (d: Date | null) => d?.getTime() ?? Number.MAX_SAFE_INTEGER;

  const toFinalize = input.orders
    .filter((o) => (o.status === SalesOrderStatus.DRAFT || o.status === SalesOrderStatus.SEMI_FINALIZED) && !o.cancellation)
    .map((o) => {
      const r = rowOf(o);
      return { ...r, daysSince: r.servicesOver ? daysBetween(r.endDate, today) : null };
    })
    .sort((a, b) => time(a.endDate) - time(b.endDate));

  // Overdue first, then by due date (none last), then the oldest asked.
  const downPaymentsDue = input.orders
    .filter((o) => o.status === SalesOrderStatus.SEMI_FINALIZED && !o.cancellation)
    .map((o) => {
      const row = rowOf(o);
      return { ...row, downPayment: downPaymentStatus(o, row.summary.paid, today)!, daysSince: daysBetween(o.downPayment?.setAt?.toDate(), today) };
    })
    .filter((r) => r.downPayment && !r.downPayment.met)
    .sort(
      (a, b) =>
        Number(b.downPayment.overdue) - Number(a.downPayment.overdue) ||
        time(a.downPayment.dueDate) - time(b.downPayment.dueDate) ||
        (b.daysSince ?? 0) - (a.daysSince ?? 0),
    );

  const finalized = input.orders.filter((o) => o.status === SalesOrderStatus.FINALIZED);

  // Orders on a grouped invoice are invoiced there, not on their own.
  const toInvoice = finalized
    .filter((o) => !o.invoiceSentAt && !o.groupInvoiceId)
    .map((o) => ({ ...rowOf(o), daysSince: daysBetween(o.finalizedAt?.toDate(), today) }))
    .sort((a, b) => (b.daysSince ?? 0) - (a.daysSince ?? 0));

  const openBalances = finalized
    .map((o) => ({ ...rowOf(o), daysSince: daysBetween((o.invoiceSentAt ?? o.finalizedAt)?.toDate(), today) }))
    .filter((r) => r.summary.state !== PaymentState.PAID)
    .sort((a, b) => (b.daysSince ?? 0) - (a.daysSince ?? 0));

  const purchaseOrders = input.purchaseOrders
    .filter((po) => po.status === PurchaseOrderStatus.ISSUED || po.status === PurchaseOrderStatus.INVOICED)
    .map((po) => {
      const invoice = po.supplierInvoice ?? null;
      const amountDue = invoice ? invoice.amount : po.total ?? 0;
      return {
        po,
        amountDue,
        invoiceDiffers: !!invoice && Math.abs(invoice.amount - (po.total ?? 0)) > 0.005,
        daysSince: daysBetween((invoice?.date ?? po.issuedAt)?.toDate(), today),
      };
    })
    // Supplier invoices received first (they are the ones to pay), oldest first.
    .sort(
      (a, b) =>
        Number(b.po.status === PurchaseOrderStatus.INVOICED) - Number(a.po.status === PurchaseOrderStatus.INVOICED) ||
        (b.daysSince ?? 0) - (a.daysSince ?? 0),
    );

  const refundedByNote = new Map<string, number>();
  for (const p of input.payments) {
    if (p.creditNoteId && p.amount < 0) refundedByNote.set(p.creditNoteId, round2((refundedByNote.get(p.creditNoteId) ?? 0) - p.amount));
  }
  const creditNotes = input.creditNotes
    .map((note) => {
      const order = ordersById.get(note.salesOrderId) ?? null;
      const balance = order ? rowOf(order).summary.balance : 0;
      return {
        note,
        order,
        refunded: refundedByNote.get(note.id) ?? 0,
        refundDue: balance < -1 ? round2(-balance) : 0,
      };
    })
    .sort((a, b) => (b.note.issuedAt?.toMillis() ?? 0) - (a.note.issuedAt?.toMillis() ?? 0));

  const byCollector = new Map<string, CollectorRow>();
  for (const p of input.payments) {
    if (p.remittanceId || !p.collectedBy || !input.salesRepIds.has(p.collectedBy)) continue;
    const row = byCollector.get(p.collectedBy) ?? {
      userId: p.collectedBy,
      name: p.collectedByName ?? 'Unknown',
      groups: [],
      totalBase: 0,
      oldest: null,
    };
    let group = row.groups.find((g) => g.method === p.method && g.currencyName === p.currencyName);
    if (!group) {
      group = { method: p.method, currencyName: p.currencyName, count: 0, total: 0 };
      row.groups.push(group);
    }
    group.count++;
    group.total = round2(group.total + p.amount);
    row.totalBase = round2(row.totalBase + p.amountBase);
    const paid = p.paidAt?.toDate() ?? null;
    if (paid && (!row.oldest || paid < row.oldest)) row.oldest = paid;
    byCollector.set(p.collectedBy, row);
  }
  const collectors = [...byCollector.values()]
    .map((c) => ({ ...c, groups: c.groups.sort((a, b) => `${a.method}${a.currencyName}`.localeCompare(`${b.method}${b.currencyName}`)) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const recentRemittances = [...input.remittances]
    .sort((a, b) => (b.remittedAt?.toMillis() ?? 0) - (a.remittedAt?.toMillis() ?? 0))
    .slice(0, 20);

  // Grouped invoices still to issue (drafts) or to send (issued, not sent), oldest first.
  const groupInvoicesToSend = (input.groupInvoices ?? [])
    .filter(
      (g) => g.status === GroupInvoiceStatus.DRAFT || (g.status === GroupInvoiceStatus.ISSUED && !g.sentAt),
    )
    .sort((a, b) => (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0));

  return {
    toFinalize,
    downPaymentsDue,
    toInvoice,
    groupInvoicesToSend,
    openBalances,
    purchaseOrders,
    creditNotes,
    collectors,
    recentRemittances,
  };
}
