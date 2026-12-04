import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Observable, combineLatest, firstValueFrom } from 'rxjs';
import { map, switchMap, tap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';

import { PermissionService } from '../../../core/auth/permission.service';
import { CurrencyName } from '../../../core/models/currency.model';
import { NotificationService } from '../../../core/services/notification.service';
import { PartnerService } from '../../partners/services/partner.service';
import { PAYMENT_METHOD_LABELS, Payment, PaymentMethod } from '../../payments/models/payment.model';
import { PaymentService } from '../../payments/services/payment.service';
import { SalesOrder } from '../../sales-orders/models/sales-order.model';
import { SalesOrderService } from '../../sales-orders/services/sales-order.service';
import {
  GROUPING_LABELS,
  GROUP_INVOICE_STATUS_LABELS,
  GroupInvoice,
  GroupInvoiceLine,
  GroupInvoiceStatus,
  groupInvoiceNo,
  round2,
  summarizeGroupLines,
} from '../models/group-invoice.model';
import { GroupInvoiceService } from '../services/group-invoice.service';
import { orderDue, paidPerOrderOnInvoice } from '../utils/group-invoice.util';

interface Vm {
  inv: GroupInvoice;
  payments: Payment[];
  paid: number; // invoice currency
  balance: number;
  changedOrders: Set<string>; // orders whose amount changed since they were put on the invoice
}

@Component({
  selector: 'app-group-invoice-edit',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  templateUrl: './group-invoice-edit.html',
  styleUrls: ['./group-invoice-edit.scss'],
})
export class GroupInvoiceEditComponent {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private service = inject(GroupInvoiceService);
  private paymentService = inject(PaymentService);
  private partnerService = inject(PartnerService);
  private salesOrderService = inject(SalesOrderService);
  private notificationService = inject(NotificationService);

  readonly currencies = Object.values(CurrencyName);
  readonly statusLabels = GROUP_INVOICE_STATUS_LABELS;
  readonly groupingLabels = GROUPING_LABELS;
  readonly methodLabels = PAYMENT_METHOD_LABELS;
  readonly methods = Object.values(PaymentMethod);
  readonly invoiceNo = groupInvoiceNo;

  canEdit$ = inject(PermissionService).hasAccess('accounting', 'user');

  busy = false;
  showServices = false;

  // Draft form
  currencyName: CurrencyName = CurrencyName.EUR;
  removed = new Set<string>();
  remarks = '';
  dueDate: Date | null = null;
  private loadedFor: string | null = null; // version of the invoice the form shows

  // Payment form
  payAmount: number | null = null;
  payMethod = PaymentMethod.TRANSFER;
  payDate = new Date();
  payRef = '';

  vm$: Observable<Vm> = this.route.paramMap.pipe(
    map((p) => p.get('id')!),
    switchMap((id) =>
      combineLatest([
        this.service.get(id),
        this.paymentService.getByGroupInvoice(id),
        this.salesOrderService.getAll(),
      ]),
    ),
    map(([inv, payments, orders]) => this.build(inv, payments, orders)),
    tap((vm) => this.loadForm(vm)),
  );

  get isDirty(): boolean {
    return this.removed.size > 0 || this.formChanged;
  }

  private formChanged = false;
  markChanged(): void {
    this.formChanged = true;
  }

  private build(inv: GroupInvoice, payments: Payment[], orders: SalesOrder[]): Vm {
    const paidMap = paidPerOrderOnInvoice(inv.lines, payments);
    const paid = round2([...paidMap.values()].reduce((s, x) => s + x, 0));
    const byId = new Map(orders.map((o) => [o.id, o]));
    const changedOrders = new Set(
      inv.lines.filter((l) => {
        const o = byId.get(l.salesOrderId);
        return o && Math.abs(orderDue(o) - l.orderAmount) >= 0.01;
      }).map((l) => l.salesOrderId),
    );
    return {
      inv,
      payments: [...payments].sort((a, b) => a.paidAt.toMillis() - b.paidAt.toMillis()),
      paid,
      balance: round2(inv.total - paid),
      changedOrders,
    };
  }

  /** Fills the form from the stored invoice, unless the user is editing it. */
  private loadForm(vm: Vm): void {
    const version = `${vm.inv.id}:${vm.inv.updatedAt?.toMillis?.() ?? ''}:${vm.inv.status}`;
    if (this.loadedFor === version || this.isDirty) return;
    this.loadedFor = version;
    this.currencyName = vm.inv.currencyName;
    this.remarks = vm.inv.remarks ?? '';
    this.dueDate = vm.inv.dueDate?.toDate() ?? null;
    if (this.payAmount == null && vm.balance > 0) this.payAmount = vm.balance;
  }

  isDraft(inv: GroupInvoice): boolean {
    return inv.status === GroupInvoiceStatus.DRAFT;
  }

  isIssued(inv: GroupInvoice): boolean {
    return inv.status === GroupInvoiceStatus.ISSUED;
  }

  periodLabel(inv: GroupInvoice): string {
    if (inv.fileRef) return `File ${inv.fileRef}`;
    if (inv.periodFrom) return inv.periodFrom.toDate().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    return this.groupingLabels[inv.grouping];
  }

  visibleLines(inv: GroupInvoice): GroupInvoiceLine[] {
    return inv.lines;
  }

  /** Totals as they will be after saving (removed orders left out). */
  pendingTotal(inv: GroupInvoice): number {
    return summarizeGroupLines(inv.lines.filter((l) => !this.removed.has(l.salesOrderId)), inv.vatPercent).total;
  }

  toggleRemove(id: string): void {
    if (this.removed.has(id)) this.removed.delete(id);
    else this.removed.add(id);
  }

  // --- Actions ---

  async save(inv: GroupInvoice, refresh = false): Promise<boolean> {
    return this.run(async () => {
      await this.service.saveDraft(inv, {
        currencyName: this.currencyName,
        removedOrderIds: [...this.removed],
        remarks: this.remarks,
        dueDate: this.dueDate,
        refresh,
      });
      this.removed.clear();
      this.formChanged = false;
      this.loadedFor = null;
    }, refresh ? 'Amounts and rates refreshed.' : 'Draft saved.');
  }

  async issue(inv: GroupInvoice): Promise<void> {
    if (!confirm(`Issue this invoice to ${inv.partnerName}? It gets its number and can no longer be changed.`)) return;
    if (this.isDirty && !(await this.save(inv))) return;
    const partner = (await firstValueFrom(this.partnerService.getAll())).find((p) => p.id === inv.partnerId);
    await this.run(() => this.service.issue(inv, partner, this.dueDate), 'Invoice issued. Its number follows in a moment.');
  }

  async setSent(inv: GroupInvoice, sent: boolean): Promise<void> {
    await this.run(() => this.service.setSent(inv, sent), sent ? 'Marked as sent.' : 'No longer marked as sent.');
  }

  async deleteDraft(inv: GroupInvoice): Promise<void> {
    if (!confirm('Delete this draft? Its orders can be invoiced again.')) return;
    const ok = await this.run(() => this.service.deleteDraft(inv), 'Draft deleted.');
    if (ok) this.router.navigate(['/accounting/group-invoices']);
  }

  async cancel(inv: GroupInvoice): Promise<void> {
    const reason = prompt(`Cancel invoice ${groupInvoiceNo(inv)}? It keeps its number; its orders can be invoiced again.\n\nReason:`);
    if (reason === null) return;
    await this.run(() => this.service.cancel(inv, reason), 'Invoice cancelled.');
  }

  async recordPayment(vm: Vm): Promise<void> {
    const amount = Number(this.payAmount);
    if (!(amount > 0)) {
      this.notificationService.showError('Enter the amount received.');
      return;
    }
    if (amount > vm.balance + 0.005 && !confirm(`That is more than the balance (${vm.balance.toFixed(2)}). The extra goes to the last order. Continue?`)) {
      return;
    }
    await this.run(async () => {
      const n = await this.service.recordPayment(vm.inv, {
        amount,
        method: this.payMethod,
        paidAt: this.payDate,
        reference: this.payRef || null,
      });
      this.payAmount = null;
      this.payRef = '';
      this.notificationService.showSuccess(`Payment recorded on ${n} order${n === 1 ? '' : 's'}.`);
    }, null);
  }

  private async run(work: () => Promise<void>, message: string | null): Promise<boolean> {
    this.busy = true;
    try {
      await work();
      if (message) this.notificationService.showSuccess(message);
      return true;
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'The action failed.');
      return false;
    } finally {
      this.busy = false;
    }
  }
}
