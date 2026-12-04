import { Injectable, inject } from '@angular/core';
import { Timestamp, collectionData, query, where } from '@angular/fire/firestore';
import { Observable, firstValueFrom, of } from 'rxjs';
import { filter, switchMap, take } from 'rxjs/operators';

import { BaseService, BatchWriteOp } from '../../../core/services/base.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { CurrencyService } from '../../../core/services/currency.service';
import { CurrencyName } from '../../../core/models/currency.model';
import { CreditNoteService } from '../../credit-notes/services/credit-note.service';
import { Partner } from '../../partners/models/partner.model';
import { Payment, PaymentMethod } from '../../payments/models/payment.model';
import { PaymentService } from '../../payments/services/payment.service';
import { ReservationService } from '../../reservations/services/reservation.service';
import { SalesOrder, SalesOrderStatus } from '../../sales-orders/models/sales-order.model';
import { SalesOrderService } from '../../sales-orders/services/sales-order.service';
import {
  GroupInvoice,
  GroupInvoiceBillTo,
  GroupInvoiceGrouping,
  GroupInvoiceLine,
  GroupInvoiceStatus,
  groupInvoiceNo,
  round2,
  summarizeGroupLines,
} from '../models/group-invoice.model';
import {
  OrderGroup,
  RateTable,
  allocatePayment,
  buildLine,
  paidOrderCurrencyPerOrder,
  paidPerOrderOnInvoice,
  reprice,
  toTimestamp,
} from '../utils/group-invoice.util';

export interface ReceivedPayment {
  amount: number; // in the invoice currency
  method: PaymentMethod;
  paidAt: Date;
  reference: string | null;
}

@Injectable({ providedIn: 'root' })
export class GroupInvoiceService extends BaseService<GroupInvoice> {
  private companySettings = inject(CompanySettingsService);
  private currencyService = inject(CurrencyService);
  private reservationService = inject(ReservationService);
  private creditNoteService = inject(CreditNoteService);
  private paymentService = inject(PaymentService);
  private salesOrderService = inject(SalesOrderService);

  constructor() {
    super('group-invoices');
  }

  /** The company's current rates: base-currency units per unit (base = 1). */
  async rates(): Promise<RateTable> {
    // Wait for the company: before it is loaded the currency list is empty and the base currency a default.
    const company = await firstValueFrom(this.companySettings.company$.pipe(filter((c) => !!c)));
    const table: RateTable = new Map([[company?.baseCurrency ?? this.companySettings.baseCurrency, 1]]);
    for (const c of (await firstValueFrom(this.currencyService.getAll())) ?? []) {
      if (c.exchangeRate > 0) table.set(c.name, c.exchangeRate);
    }
    return table;
  }

  /** VAT % on the invoice: the company's rate (prices include it). */
  async vatPercent(): Promise<number> {
    const company = await firstValueFrom(this.companySettings.company$);
    const v = company?.vat ?? 0;
    return round2(v > 1 ? v : v * 100);
  }

  /** The invoice lines of some orders (loads their reservations and credit notes). */
  async buildLines(orders: SalesOrder[], currencyName: string, rates: RateTable): Promise<GroupInvoiceLine[]> {
    return Promise.all(
      orders.map(async (o) => {
        const [reservations, notes] = await Promise.all([
          firstValueFrom(this.reservationService.getBySalesOrder(o.id)),
          firstValueFrom(this.creditNoteService.getBySalesOrder(o.id)),
        ]);
        return buildLine(o, reservations, notes, currencyName, rates);
      }),
    );
  }

  /** Grouped invoices that contain an order (queried by the array field). */
  getBySalesOrder(salesOrderId: string): Observable<GroupInvoice[]> {
    return this.authService.userProfileState$.pipe(
      filter((profile) => !!profile?.companyId),
      take(1),
      switchMap((profile) => {
        if (!profile?.companyId) return of([]);
        const q = query(
          this.collection,
          where('companyId', '==', profile.companyId),
          where('salesOrderIds', 'array-contains', salesOrderId),
        );
        return collectionData(q, { idField: 'id' }) as Observable<GroupInvoice[]>;
      }),
    );
  }

  /**
   * One draft per group, in one batch; each order gets groupInvoiceId so it
   * cannot land on a second invoice. Returns the new ids.
   */
  async createDrafts(partner: Partner, groups: OrderGroup[], grouping: GroupInvoiceGrouping, currencyName: CurrencyName): Promise<string[]> {
    const orders = groups.flatMap((g) => g.orders);
    if (!orders.length) throw new Error('No orders to invoice.');
    const taken = orders.filter((o) => o.groupInvoiceId || o.status !== SalesOrderStatus.FINALIZED);
    if (taken.length) throw new Error('Some orders changed meanwhile (reopened or already grouped). Reload the page.');

    const rates = await this.rates();
    const vatPercent = await this.vatPercent();
    const ops: BatchWriteOp[] = [];
    const ids: string[] = [];
    for (const g of groups) {
      if (!g.orders.length) continue;
      const lines = await this.buildLines(g.orders, currencyName, rates);
      const ref = this.newRef();
      ids.push(ref.id);
      ops.push(
        this.createOp(
          {
            invoiceNumber: -1,
            status: GroupInvoiceStatus.DRAFT,
            grouping,
            periodFrom: toTimestamp(g.periodFrom),
            periodTo: toTimestamp(g.periodTo),
            fileRef: g.fileRef,
            partnerId: partner.id,
            partnerName: partner.name,
            billTo: billToOf(partner),
            currencyName,
            ratesDate: Timestamp.now(),
            lines,
            ...summarizeGroupLines(lines, vatPercent),
            vatPercent,
            invoiceDate: null,
            dueDate: null,
            remarks: null,
            issuedAt: null,
            sentAt: null,
            sentByName: null,
            cancelledAt: null,
            cancelReason: null,
          },
          ref,
        ),
        ...g.orders.map((o) => this.orderOp(o.id, { groupInvoiceId: ref.id })),
      );
    }
    await this.commitBatch(ops);
    return ids;
  }

  /** Draft changes: currency, removed orders, remarks, due date, fresh rates and order amounts. */
  async saveDraft(
    inv: GroupInvoice,
    changes: { currencyName: CurrencyName; removedOrderIds: string[]; remarks: string | null; dueDate: Date | null; refresh: boolean },
  ): Promise<void> {
    this.expect(inv, [GroupInvoiceStatus.DRAFT], 'change');
    const kept = inv.lines.filter((l) => !changes.removedOrderIds.includes(l.salesOrderId));
    if (!kept.length) throw new Error('An invoice needs at least one order. Delete the draft instead.');

    let lines: GroupInvoiceLine[];
    let ratesDate = inv.ratesDate;
    if (changes.refresh || changes.currencyName !== inv.currencyName) {
      const rates = await this.rates();
      ratesDate = Timestamp.now();
      if (changes.refresh) {
        // Order amounts may have changed too (credit notes): rebuild from the orders.
        const orders = await Promise.all(kept.map((l) => firstValueFrom(this.ordersGet(l.salesOrderId))));
        lines = await this.buildLines(orders, changes.currencyName, rates);
      } else {
        lines = kept.map((l) => reprice(l, changes.currencyName, rates));
      }
    } else {
      lines = kept;
    }

    await this.commitBatch([
      this.updateOp(inv.id, {
        currencyName: changes.currencyName,
        ratesDate,
        lines,
        ...summarizeGroupLines(lines, inv.vatPercent),
        remarks: changes.remarks?.trim() || null,
        dueDate: toTimestamp(changes.dueDate),
        billTo: inv.billTo,
      }),
      ...changes.removedOrderIds.map((id) => this.orderOp(id, { groupInvoiceId: null })),
    ]);
  }

  /** Locks the invoice; the Cloud Function gives it its number. */
  async issue(inv: GroupInvoice, partner: Partner | undefined, dueDate: Date | null): Promise<void> {
    this.expect(inv, [GroupInvoiceStatus.DRAFT], 'issue');
    await this.commitBatch([
      this.updateOp(inv.id, {
        status: GroupInvoiceStatus.ISSUED,
        issuedAt: Timestamp.now(),
        invoiceDate: Timestamp.now(),
        dueDate: toTimestamp(dueDate),
        ...(partner ? { billTo: billToOf(partner), partnerName: partner.name } : {}),
      }),
    ]);
  }

  async setSent(inv: GroupInvoice, sent: boolean): Promise<void> {
    this.expect(inv, [GroupInvoiceStatus.ISSUED], 'mark as sent');
    const me = this.authService.currentUserProfile;
    await this.commitBatch([
      this.updateOp(inv.id, { sentAt: sent ? Timestamp.now() : null, sentByName: sent ? me?.displayName ?? null : null }),
    ]);
  }

  /** Deletes a draft; its orders can be invoiced again. */
  async deleteDraft(inv: GroupInvoice): Promise<void> {
    this.expect(inv, [GroupInvoiceStatus.DRAFT], 'delete');
    await this.commitBatch([
      { kind: 'delete', ref: this.ref(inv.id), data: {} },
      ...inv.lines.map((l) => this.orderOp(l.salesOrderId, { groupInvoiceId: null })),
    ]);
  }

  /** Cancels an issued invoice (it keeps its number); its orders can be invoiced again. */
  async cancel(inv: GroupInvoice, reason: string): Promise<void> {
    this.expect(inv, [GroupInvoiceStatus.ISSUED], 'cancel');
    if (!reason.trim()) throw new Error('Give a reason.');
    const received = await firstValueFrom(this.paymentService.getByGroupInvoice(inv.id));
    if (received.length) {
      throw new Error('Payments were recorded on this invoice. Delete them on the orders first, or keep the invoice.');
    }
    await this.commitBatch([
      this.updateOp(inv.id, { status: GroupInvoiceStatus.CANCELLED, cancelledAt: Timestamp.now(), cancelReason: reason.trim() }),
      ...inv.lines.map((l) => this.orderOp(l.salesOrderId, { groupInvoiceId: null })),
    ]);
  }

  /**
   * Money received on the invoice: split over its orders (oldest first) and
   * recorded as one payment per order, in the order's currency, so each
   * order's balance stays exact. Returns how many orders got a payment.
   */
  async recordPayment(inv: GroupInvoice, received: ReceivedPayment): Promise<number> {
    this.expect(inv, [GroupInvoiceStatus.ISSUED], 'record a payment on');
    if (!(received.amount > 0)) throw new Error('Enter the amount received.');
    const earlier = await firstValueFrom(this.paymentService.getByGroupInvoice(inv.id));
    const allocations = allocatePayment(
      inv.lines,
      paidPerOrderOnInvoice(inv.lines, earlier),
      received.amount,
      paidOrderCurrencyPerOrder(inv.lines, earlier),
    );
    const no = groupInvoiceNo(inv);
    const ops: BatchWriteOp[] = [];
    for (const a of allocations) {
      const rate = await this.paymentService.rateFor(a.line.orderCurrency);
      ops.push(
        this.paymentService.createOp({
          salesOrderId: a.line.salesOrderId,
          orderNumber: a.line.orderNumber,
          guestName: a.line.guestName,
          method: received.method,
          currencyName: a.line.orderCurrency,
          amount: a.orderAmount,
          exchangeRate: rate,
          amountBase: round2(a.orderAmount * rate),
          batchNumber: received.reference?.trim() || null,
          paidAt: Timestamp.fromDate(received.paidAt),
          remarks:
            a.line.orderCurrency === inv.currencyName
              ? `Grouped invoice ${no}`
              : `Grouped invoice ${no}: ${inv.currencyName} ${a.amount.toFixed(2)} received`,
          // Received by the office (usually a bank transfer), not collected by a sales rep: nothing to remit.
          collectedBy: null,
          collectedByName: null,
          remittanceId: null,
          groupInvoiceId: inv.id,
          groupInvoiceAmount: a.amount,
        } as Partial<Payment>),
      );
    }
    await this.commitBatch(ops);
    return allocations.length;
  }

  private orderOp(salesOrderId: string, data: Partial<SalesOrder>): BatchWriteOp {
    return { ...this.updateOp(salesOrderId, data), ref: this.refIn('sales-orders', salesOrderId) };
  }

  private ordersGet(id: string): Observable<SalesOrder> {
    return this.salesOrderService.get(id).pipe(take(1));
  }

  private expect(inv: GroupInvoice, allowed: GroupInvoiceStatus[], action: string): void {
    if (!allowed.includes(inv.status)) throw new Error(`Cannot ${action} an invoice that is ${inv.status.toLowerCase()}.`);
  }
}

/** Partner billing details as printed on the invoice. */
export function billToOf(partner: Partner): GroupInvoiceBillTo {
  const c = partner.contactInfo ?? {};
  const townLine = [c.zip, c.town].filter(Boolean).join(' ');
  const address = [c.address, townLine, c.country].filter((x) => !!x && String(x).trim()).join('\n');
  return {
    name: partner.name,
    address: address || null,
    vatNumber: partner.taxinfo?.vatNumber || null,
    brn: partner.taxinfo?.brn || null,
    email: c.email || null,
  };
}
