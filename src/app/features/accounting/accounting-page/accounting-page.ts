import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Observable, combineLatest } from 'rxjs';
import { switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';

import { PermissionService } from '../../../core/auth/permission.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { NotificationService } from '../../../core/services/notification.service';
import { CreditNoteService } from '../../credit-notes/services/credit-note.service';
import { GroupInvoice, groupInvoiceNo } from '../../group-invoices/models/group-invoice.model';
import { GroupInvoiceService } from '../../group-invoices/services/group-invoice.service';
import { PAYMENT_METHOD_LABELS } from '../../payments/models/payment.model';
import { PaymentService } from '../../payments/services/payment.service';
import { PAYMENT_STATE_LABELS } from '../../payments/utils/payment-check.util';
import { PURCHASE_ORDER_STATUS_LABELS } from '../../purchase-orders/models/purchase-order.model';
import { PurchaseOrderService } from '../../purchase-orders/services/purchase-order.service';
import { RemittanceService, SalesRepDirectoryService } from '../../sales-reps/services/sales-rep.services';
import { SalesOrder } from '../../sales-orders/models/sales-order.model';
import { SalesOrderService } from '../../sales-orders/services/sales-order.service';
import { AccountingLists, DownPaymentRow, OrderRow, buildAccountingLists } from '../utils/accounting.util';

/** Feature key of the page: 'readonly' to see the lists, 'user' to mark invoices as sent. */
export const ACCOUNTING_FEATURE = 'accounting';

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Amounts per currency, e.g. "EUR 1,200.00 · MUR 35,000.00". */
interface CurrencyTotal {
  currencyName: string;
  amount: number;
}

@Component({
  selector: 'app-accounting-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSlideToggleModule,
    MatTabsModule,
    MatTooltipModule,
  ],
  templateUrl: './accounting-page.html',
  styleUrls: ['./accounting-page.scss'],
})
export class AccountingPageComponent {
  private salesOrderService = inject(SalesOrderService);
  private paymentService = inject(PaymentService);
  private notificationService = inject(NotificationService);
  readonly baseCurrency = inject(CompanySettingsService).baseCurrency;

  readonly methodLabels = PAYMENT_METHOD_LABELS;
  readonly stateLabels = PAYMENT_STATE_LABELS;
  readonly poStatusLabels = PURCHASE_ORDER_STATUS_LABELS;
  readonly groupInvoiceNo = groupInvoiceNo;

  canEdit$ = inject(PermissionService).hasAccess(ACCOUNTING_FEATURE, 'user');

  tab = 0;
  search = '';
  onlyServicesOver = true;
  onlyRefundsDue = false;
  busy = false;

  vm$: Observable<AccountingLists> = combineLatest([
    this.salesOrderService.getAll(),
    this.paymentService.getAll(),
    inject(CreditNoteService).getAll(),
    inject(PurchaseOrderService).getAll(),
    inject(RemittanceService).getAll(),
    inject(SalesRepDirectoryService).salesReps$,
    inject(GroupInvoiceService).getAll(),
  ]).pipe(
    switchMap(async ([orders, payments, creditNotes, purchaseOrders, remittances, reps, groupInvoices]) => {
      const rates = new Map<string, number>();
      await Promise.all(
        [...new Set(orders.map((o) => o.currencyName))].map(async (c) =>
          rates.set(c, await this.paymentService.rateFor(c).catch(() => 1)),
        ),
      );
      return buildAccountingLists({
        orders,
        payments,
        creditNotes,
        purchaseOrders,
        remittances,
        groupInvoices,
        salesRepIds: new Set(reps.map((r) => r.id)),
        orderRates: rates,
        today: new Date(),
      });
    }),
  );

  // --- Filters ---

  private matches(...values: (string | number | null | undefined)[]): boolean {
    const q = this.search.trim().toLowerCase();
    if (!q) return true;
    return values.filter((v) => v != null && v !== '').join(' ').toLowerCase().includes(q);
  }

  private orderMatches(o: SalesOrder): boolean {
    return this.matches(o.orderNumber, o.guestName, o.partnerName, o.fileRef, o.tourOperatorName, o.salesRepName);
  }

  toFinalize(vm: AccountingLists): OrderRow[] {
    return vm.toFinalize.filter((r) => (!this.onlyServicesOver || r.servicesOver || !r.endDate) && this.orderMatches(r.order));
  }

  downPaymentsDue(vm: AccountingLists): DownPaymentRow[] {
    return vm.downPaymentsDue.filter((r) => this.orderMatches(r.order));
  }

  toInvoice(vm: AccountingLists): OrderRow[] {
    return vm.toInvoice.filter((r) => this.orderMatches(r.order));
  }

  groupInvoicesToSend(vm: AccountingLists): GroupInvoice[] {
    return vm.groupInvoicesToSend.filter((g) =>
      this.matches(g.invoiceNumber, g.partnerName, g.fileRef, ...g.lines.map((l) => l.guestName)),
    );
  }

  /** Orders and grouped invoices still to send. */
  invoicesToSendCount(vm: AccountingLists): number {
    return this.toInvoice(vm).length + this.groupInvoicesToSend(vm).length;
  }

  groupPeriod(g: GroupInvoice): string {
    if (g.fileRef) return `File ${g.fileRef}`;
    return g.periodFrom?.toDate().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) ?? 'Selected orders';
  }

  openBalances(vm: AccountingLists): OrderRow[] {
    return vm.openBalances.filter((r) => this.orderMatches(r.order));
  }

  purchaseOrders(vm: AccountingLists) {
    return vm.purchaseOrders.filter((r) => this.matches(r.po.poNumber, r.po.supplierName, r.po.supplierInvoice?.number));
  }

  creditNotes(vm: AccountingLists) {
    return vm.creditNotes.filter(
      (r) =>
        (!this.onlyRefundsDue || r.refundDue > 0) &&
        this.matches(r.note.creditNoteNumber, r.note.orderNumber, r.note.guestName, r.note.partnerName, r.note.reason),
    );
  }

  refundsDue(vm: AccountingLists): number {
    return vm.creditNotes.filter(
      (r) => r.refundDue > 0 && this.matches(r.note.creditNoteNumber, r.note.orderNumber, r.note.guestName, r.note.partnerName, r.note.reason),
    ).length;
  }

  collectedTotalBase(vm: AccountingLists): number {
    return round2(vm.collectors.reduce((s, c) => s + c.totalBase, 0));
  }

  // --- Totals per currency ---

  balanceTotals(rows: OrderRow[]): CurrencyTotal[] {
    return this.byCurrency(rows.map((r) => ({ currencyName: r.order.currencyName, amount: r.summary.balance })));
  }

  orderTotals(rows: OrderRow[]): CurrencyTotal[] {
    return this.byCurrency(rows.map((r) => ({ currencyName: r.order.currencyName, amount: r.summary.total })));
  }

  downPaymentTotals(rows: DownPaymentRow[]): CurrencyTotal[] {
    return this.byCurrency(rows.map((r) => ({ currencyName: r.order.currencyName, amount: r.downPayment.outstanding })));
  }

  poTotals(vm: AccountingLists): CurrencyTotal[] {
    return this.byCurrency(vm.purchaseOrders.map((r) => ({ currencyName: r.po.currencyName, amount: r.amountDue })));
  }

  private byCurrency(items: CurrencyTotal[]): CurrencyTotal[] {
    const sums = new Map<string, number>();
    for (const i of items) sums.set(i.currencyName, round2((sums.get(i.currencyName) ?? 0) + i.amount));
    return [...sums.entries()].map(([currencyName, amount]) => ({ currencyName, amount })).sort((a, b) => a.currencyName.localeCompare(b.currencyName));
  }

  // --- Display helpers ---

  orderNo(o: Pick<SalesOrder, 'orderNumber'>): string {
    return o.orderNumber > 0 ? String(o.orderNumber).padStart(7, '0') : '…';
  }

  ago(days: number | null): string {
    if (days == null) return '';
    if (days === 0) return 'today';
    return days === 1 ? '1 day' : `${days} days`;
  }

  // --- Actions ---

  async markInvoiceSent(order: SalesOrder, sent = true): Promise<void> {
    this.busy = true;
    try {
      await this.salesOrderService.setInvoiceSent(order, sent);
      this.notificationService.showSuccess(
        sent ? `Invoice ${this.orderNo(order)} marked as sent.` : `Invoice ${this.orderNo(order)} back to "to invoice".`,
      );
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'The action failed.');
    } finally {
      this.busy = false;
    }
  }
}
