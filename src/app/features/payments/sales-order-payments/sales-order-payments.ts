import { Component, Input, OnChanges, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable, combineLatest, firstValueFrom, from } from 'rxjs';
import { map } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { AuthService } from '../../../core/auth/auth.service';
import { NotificationService } from '../../../core/services/notification.service';
import { SalesOrder, SalesOrderStatus } from '../../sales-orders/models/sales-order.model';
import { SalesOrderService } from '../../sales-orders/services/sales-order.service';
import { ReservationService } from '../../reservations/services/reservation.service';
import { CreditNote } from '../../credit-notes/models/credit-note.model';
import { CreditNoteService, creditedPerReservation } from '../../credit-notes/services/credit-note.service';
import {
  CreditNoteDialogComponent,
  CreditNoteDialogData,
} from '../../credit-notes/credit-note-dialog/credit-note-dialog';
import { PAYMENT_METHOD_LABELS, Payment } from '../models/payment.model';
import { PaymentService } from '../services/payment.service';
import { PAYMENT_STATE_LABELS, PaymentSummary, summarizePayments } from '../utils/payment-check.util';
import { PaymentDialogComponent, PaymentDialogData, PaymentDialogResult } from '../payment-dialog/payment-dialog';
import { DownPaymentStatus, downPaymentStatus } from '../../sales-orders/utils/down-payment.util';

interface Vm {
  order: SalesOrder; // live
  payments: Payment[];
  creditNotes: CreditNote[];
  summary: PaymentSummary;
  downPayment: DownPaymentStatus | null; // semi-finalized orders
}

/** Payments and credit notes of one sales order: balance, add / edit / delete payments, issue credit notes. */
@Component({
  selector: 'app-sales-order-payments',
  standalone: true,
  imports: [CommonModule, RouterModule, MatButtonModule, MatDialogModule, MatIconModule, MatTooltipModule],
  template: `
    <div class="payments">
      @if (vm$ | async; as vm) {
      <div class="head">
        <h4>Payments</h4>
        <span class="state" [class]="'state s-' + vm.summary.state.toLowerCase()">{{ stateLabels[vm.summary.state] }}</span>
        <span class="totals">
          Paid {{ vm.summary.paid | number: '1.2-2' }} of {{ vm.summary.total | number: '1.2-2' }} {{ vm.order.currencyName }}
          @if (vm.order.creditedTotal) { (after {{ vm.order.creditedTotal | number: '1.2-2' }} credited) }
          @if (vm.summary.balance > 0) { · <strong>{{ vm.summary.balance | number: '1.2-2' }} open</strong> }
          @if (vm.summary.balance < 0) { · <strong>{{ -vm.summary.balance | number: '1.2-2' }} to refund</strong> }
        </span>
        <span class="spacer"></span>
        <a mat-stroked-button [routerLink]="['/sales-orders', vm.order.id, 'invoice']" target="_blank">
          <mat-icon>receipt_long</mat-icon> Invoice
        </a>
        <a mat-stroked-button [routerLink]="['/sales-orders', vm.order.id, 'vouchers']" target="_blank">
          <mat-icon>confirmation_number</mat-icon> Vouchers
        </a>
        @if (vm.order.status === 'FINALIZED') {
          <button mat-stroked-button color="warn" type="button" [disabled]="busy" (click)="creditNote(vm)">
            <mat-icon>undo</mat-icon> Credit note
          </button>
        }
        <button mat-flat-button color="primary" type="button" [disabled]="busy" (click)="add(vm)">
          <mat-icon>add</mat-icon> Add payment
        </button>
      </div>

      @if (vm.downPayment; as dp) {
        <div class="down-payment" [class.met]="dp.met" [class.overdue]="dp.overdue">
          <mat-icon inline>{{ dp.met ? 'check_circle' : dp.overdue ? 'error' : 'savings' }}</mat-icon>
          <span>
            Down payment {{ vm.order.currencyName }} {{ dp.amount | number: '1.2-2' }}:
            @if (dp.met) {
              <strong>received</strong>. The order can be finalized when the services are confirmed.
            } @else {
              {{ dp.received | number: '1.2-2' }} received, <strong>{{ dp.outstanding | number: '1.2-2' }} to receive</strong>
              @if (dp.dueDate) { by {{ dp.dueDate | date: 'dd MMM yyyy' }}{{ dp.overdue ? ' (overdue)' : '' }} }.
              Add it as a payment when it comes in.
            }
          </span>
        </div>
      }
      @for (w of vm.summary.warnings; track w) {
        <div class="warning"><mat-icon inline>warning</mat-icon> {{ w }}</div>
      }
      @if (vm.payments.length === 0) {
        <p class="empty">No payments yet.</p>
      } @else {
        <table>
          <tr>
            <th>Date</th><th>Method</th><th class="num">Amount</th><th>Batch / ref.</th><th>Collected by</th><th>Status</th><th></th>
          </tr>
          @for (p of vm.payments; track p.id) {
            <tr [class.refund]="p.amount < 0">
              <td>{{ p.paidAt.toDate() | date: 'dd MMM yyyy' }}</td>
              <td>{{ methodLabels[p.method] }}{{ p.creditNoteId ? ' · refund' : '' }}</td>
              <td class="num">{{ p.currencyName }} {{ p.amount | number: '1.2-2' }}</td>
              <td>{{ p.batchNumber || '' }}</td>
              <td>{{ p.collectedByName || '' }}</td>
              <td>{{ p.remittanceId ? 'Remitted' : 'Open' }}</td>
              <td class="actions">
                @if (!p.remittanceId) {
                  <button mat-icon-button type="button" (click)="edit(p, vm)" aria-label="Edit"><mat-icon>edit</mat-icon></button>
                  <button mat-icon-button type="button" color="warn" (click)="remove(p)" aria-label="Delete"><mat-icon>delete</mat-icon></button>
                } @else {
                  <mat-icon matTooltip="Remitted payments cannot be changed">lock</mat-icon>
                }
              </td>
            </tr>
          }
        </table>
      }

      @if (vm.creditNotes.length) {
        <h4 class="sub-head">Credit notes</h4>
        <table>
          <tr><th>Number</th><th>Date</th><th>Reason</th><th class="num">Credited</th><th></th></tr>
          @for (c of vm.creditNotes; track c.id) {
            <tr>
              <td>{{ c.creditNoteNumber > 0 ? 'CN #' + c.creditNoteNumber : 'numbering…' }}</td>
              <td>{{ c.issuedAt.toDate() | date: 'dd MMM yyyy' }}</td>
              <td>{{ c.reason }}</td>
              <td class="num">{{ c.currencyName }} {{ c.total | number: '1.2-2' }}</td>
              <td class="actions">
                <a mat-icon-button [routerLink]="['/sales-orders', vm.order.id, 'credit-note', c.id]" target="_blank" aria-label="Print">
                  <mat-icon>print</mat-icon>
                </a>
              </td>
            </tr>
          }
        </table>
      }
      }
    </div>
  `,
  styles: [
    `.payments { margin-top: 1.5rem; padding-top: 1rem; border-top: 1px solid #e0e0e0; }
     .head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
     .head h4 { margin: 0 8px 0 0; }
     .sub-head { margin: 16px 0 0; }
     .spacer { flex: 1; }
     .state { padding: 2px 10px; border-radius: 10px; font-size: 12px; background: #eceff1; }
     .s-paid { background: #e8f5e9; color: #1b5e20; }
     .s-partly_paid, .s-unpaid { background: #fff3e0; color: #e65100; }
     .s-overpaid { background: #ffebee; color: #b71c1c; }
     .totals { font-size: 13px; color: #37474f; }
     .down-payment { display: flex; align-items: flex-start; gap: 6px; margin-top: 8px; padding: 6px 10px; border-radius: 4px; background: #e0f2f1; color: #00695c; font-size: 13px; }
     .down-payment.met { background: #e8f5e9; color: #1b5e20; }
     .down-payment.overdue { background: #ffebee; color: #b71c1c; }
     .warning { margin-top: 6px; padding: 4px 8px; border-radius: 4px; background: #fff3e0; color: #e65100; font-size: 12px; }
     .empty { color: #5f6368; font-size: 13px; }
     table { width: 100%; margin-top: 8px; border-collapse: collapse; font-size: 13px; }
     th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #eee; }
     th { color: #5f6368; font-weight: 500; }
     .num { text-align: right; white-space: nowrap; }
     .refund td { color: #b71c1c; }
     .actions { text-align: right; white-space: nowrap; }`,
  ],
})
export class SalesOrderPaymentsComponent implements OnChanges {
  @Input({ required: true }) order!: SalesOrder;

  private paymentService = inject(PaymentService);
  private salesOrderService = inject(SalesOrderService);
  private reservationService = inject(ReservationService);
  private creditNoteService = inject(CreditNoteService);
  private authService = inject(AuthService);
  private notificationService = inject(NotificationService);
  private dialog = inject(MatDialog);

  readonly methodLabels = PAYMENT_METHOD_LABELS;
  readonly stateLabels = PAYMENT_STATE_LABELS;
  busy = false;

  vm$!: Observable<Vm>;

  ngOnChanges(): void {
    const rate$ = from(this.paymentService.rateFor(this.order.currencyName).catch(() => 1));
    this.vm$ = combineLatest([
      this.salesOrderService.get(this.order.id), // live: creditedTotal and status change
      this.paymentService.getBySalesOrder(this.order.id),
      this.creditNoteService.getBySalesOrder(this.order.id),
      rate$,
    ]).pipe(
      map(([order, payments, creditNotes, rate]) => {
        const live = { ...this.order, ...order, id: this.order.id };
        const sorted = [...payments].sort((a, b) => a.paidAt.toMillis() - b.paidAt.toMillis());
        return {
          order: live,
          payments: sorted,
          creditNotes: [...creditNotes].sort((a, b) => a.issuedAt.toMillis() - b.issuedAt.toMillis()),
          summary: summarizePayments(live, sorted, rate),
        };
      }),
      map((vm) => ({ ...vm, downPayment: downPaymentStatus(vm.order, vm.summary.paid) })),
    );
  }

  async add(vm: Vm): Promise<void> {
    const result = await this.open({
      payment: null,
      defaultCurrency: vm.order.currencyName,
      // While a down payment is awaited, offer what is still missing of it.
      defaultAmount: vm.downPayment && !vm.downPayment.met ? vm.downPayment.outstanding : vm.summary.balance,
      allowRefund: true,
    });
    if (!result) return;
    // The sales rep of the order collects its payments; otherwise whoever records it.
    const me = this.authService.currentUserProfile;
    await this.run(
      () =>
        this.paymentService.addPayment({
          ...result,
          salesOrderId: vm.order.id,
          orderNumber: vm.order.orderNumber > 0 ? vm.order.orderNumber : null,
          guestName: vm.order.guestName,
          collectedBy: vm.order.salesRepUserId ?? me?.id ?? null,
          collectedByName: vm.order.salesRepName ?? me?.displayName ?? null,
        }),
      'Payment added.',
    );
  }

  async edit(payment: Payment, vm: Vm): Promise<void> {
    const result = await this.open({
      payment,
      defaultCurrency: vm.order.currencyName,
      defaultAmount: vm.summary.balance,
      allowRefund: true,
    });
    if (!result) return;
    await this.run(() => this.paymentService.updatePayment(payment, result), 'Payment updated.');
  }

  async remove(payment: Payment): Promise<void> {
    if (!confirm(`Delete this ${payment.currencyName} ${payment.amount} payment?`)) return;
    await this.run(() => this.paymentService.deletePayment(payment), 'Payment deleted.');
  }

  async creditNote(vm: Vm): Promise<void> {
    const reservations = await firstValueFrom(this.reservationService.getBySalesOrder(vm.order.id));
    const data: CreditNoteDialogData = {
      order: vm.order,
      reservations: reservations.sort(
        (a, b) => ((a.date ?? a.startDate)?.toMillis() ?? 0) - ((b.date ?? b.startDate)?.toMillis() ?? 0),
      ),
      credited: creditedPerReservation(vm.creditNotes),
      paidNet: vm.summary.paid,
    };
    const result = await firstValueFrom(
      this.dialog.open(CreditNoteDialogComponent, { data, maxWidth: '760px', maxHeight: '90vh' }).afterClosed(),
    );
    if (!result) return;
    this.busy = true;
    try {
      const outcome = await this.creditNoteService.issue({ ...result, order: vm.order });
      this.notificationService.showSuccess(
        'Credit note issued.' +
          (outcome.pendingCancellations
            ? ` ${outcome.pendingCancellations} cancellation(s) wait for confirmation.`
            : ''),
      );
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'The credit note could not be issued.');
    } finally {
      this.busy = false;
    }
  }

  private open(data: PaymentDialogData): Promise<PaymentDialogResult | undefined> {
    return firstValueFrom(this.dialog.open(PaymentDialogComponent, { data }).afterClosed());
  }

  private async run(work: () => Promise<void>, message: string): Promise<void> {
    this.busy = true;
    try {
      await work();
      this.notificationService.showSuccess(message);
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'The payment could not be saved.');
    } finally {
      this.busy = false;
    }
  }
}
