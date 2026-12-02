import { Component, Inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { CurrencyName } from '../../../core/models/currency.model';
import { PAYMENT_METHOD_LABELS, PaymentMethod } from '../../payments/models/payment.model';
import { RESERVATION_TYPE_LABELS, Reservation } from '../../reservations/models/reservation.model';
import { SalesOrder } from '../../sales-orders/models/sales-order.model';
import { IssueCreditNote } from '../services/credit-note.service';

export interface CreditNoteDialogData {
  order: SalesOrder;
  reservations: Reservation[]; // the order's reservations, cancelled ones included
  credited: Map<string, number>; // already credited per reservation
  paidNet: number; // what was paid so far, in the order currency
}

interface LineState {
  reservation: Reservation;
  creditable: number; // invoiced − already credited
  selected: boolean;
  amount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

@Component({
  selector: 'app-credit-note-dialog',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatDialogModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
  ],
  template: `
    <h2 mat-dialog-title>Credit note · order {{ data.order.orderNumber > 0 ? '#' + data.order.orderNumber : '' }}</h2>
    <mat-dialog-content>
      <p class="hint">Tick the lines to credit. Lower the amount to keep part of the price, e.g. a cancellation fee.</p>
      <table>
        <tr><th></th><th>Line</th><th class="num">Invoiced</th><th class="num">Credit ({{ data.order.currencyName }})</th></tr>
        @for (l of lines; track l.reservation.id) {
          <tr [class.off]="l.creditable <= 0">
            <td><mat-checkbox [(ngModel)]="l.selected" [disabled]="l.creditable <= 0" (change)="onSelect(l)" /></td>
            <td>
              {{ l.reservation.productName || l.reservation.hotelName || typeLabels[l.reservation.type] }}
              <div class="sub">
                {{ (l.reservation.date ?? l.reservation.startDate)?.toDate() | date: 'dd MMM yyyy' }} · {{ typeLabels[l.reservation.type] }}
                {{ l.creditable < (l.reservation.totalPrice || 0) ? ' · already credited ' + ((l.reservation.totalPrice || 0) - l.creditable | number: '1.2-2') : '' }}
              </div>
            </td>
            <td class="num">{{ l.reservation.totalPrice | number: '1.2-2' }}</td>
            <td class="num">
              <input class="amount" type="number" min="0" [max]="l.creditable" [(ngModel)]="l.amount" [disabled]="!l.selected" (ngModelChange)="syncRefund()" />
            </td>
          </tr>
        }
        <tr class="total"><td></td><td>Total credit</td><td></td><td class="num">{{ total | number: '1.2-2' }}</td></tr>
      </table>

      <mat-form-field appearance="outline" class="full">
        <mat-label>Reason (printed on the credit note)</mat-label>
        <input matInput [(ngModel)]="reason" placeholder="e.g. Excursion cancelled because of weather" />
      </mat-form-field>

      <mat-slide-toggle [(ngModel)]="cancelReservations">Cancel the credited reservations</mat-slide-toggle>
      <p class="sub">Late cancellations need confirmation on Pending Changes, as usual.</p>

      <mat-slide-toggle [(ngModel)]="withRefund">Refund money now</mat-slide-toggle>
      @if (withRefund) {
        <div class="refund">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Method</mat-label>
            <mat-select [(ngModel)]="refundMethod">
              @for (m of methods; track m) { <mat-option [value]="m">{{ methodLabels[m] }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Currency</mat-label>
            <mat-select [(ngModel)]="refundCurrency">
              @for (c of currencies; track c) { <mat-option [value]="c">{{ c }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Amount refunded</mat-label>
            <input matInput type="number" min="0" [(ngModel)]="refundAmount" />
          </mat-form-field>
          @if (refundMethod !== 'CASH') {
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>Batch / reference</mat-label>
              <input matInput [(ngModel)]="refundBatch" />
            </mat-form-field>
          }
        </div>
        <p class="sub">Paid so far: {{ data.order.currencyName }} {{ data.paidNet | number: '1.2-2' }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="warn" type="button" [disabled]="total <= 0 || !reason.trim()" (click)="issue()">
        Issue credit note
      </button>
    </mat-dialog-actions>
  `,
  styles: [
    `.hint { margin: 0 0 8px; color: #5f6368; }
     table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 12px; min-width: min(620px, 80vw); }
     th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #eee; }
     .num { text-align: right; white-space: nowrap; }
     .sub { font-size: 12px; color: #5f6368; }
     .off { opacity: 0.5; }
     .amount { width: 100px; padding: 4px; text-align: right; font: inherit; }
     .total td { font-weight: 600; }
     .full { width: 100%; }
     .refund { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }`,
  ],
})
export class CreditNoteDialogComponent {
  readonly typeLabels = RESERVATION_TYPE_LABELS;
  readonly methods = Object.values(PaymentMethod);
  readonly methodLabels = PAYMENT_METHOD_LABELS;
  readonly currencies = Object.values(CurrencyName);

  lines: LineState[];
  reason = '';
  cancelReservations = true;
  withRefund = false;
  refundMethod: PaymentMethod = PaymentMethod.CASH;
  refundCurrency: CurrencyName;
  refundAmount = 0;
  refundBatch = '';

  constructor(
    private dialogRef: MatDialogRef<CreditNoteDialogComponent, Omit<IssueCreditNote, 'order'>>,
    @Inject(MAT_DIALOG_DATA) public data: CreditNoteDialogData,
  ) {
    this.refundCurrency = data.order.currencyName;
    this.lines = data.reservations.map((r) => {
      const creditable = round2((r.totalPrice || 0) - (data.credited.get(r.id) ?? 0));
      return { reservation: r, creditable, selected: false, amount: creditable };
    });
  }

  get total(): number {
    return round2(this.lines.filter((l) => l.selected).reduce((s, l) => s + Math.min(l.amount || 0, l.creditable), 0));
  }

  onSelect(l: LineState): void {
    if (l.selected && !l.amount) l.amount = l.creditable;
    this.syncRefund();
  }

  /** Default refund: the credit, but never more than was paid. */
  syncRefund(): void {
    this.refundAmount = Math.max(0, Math.min(this.total, this.data.paidNet));
  }

  issue(): void {
    this.dialogRef.close({
      lines: this.lines
        .filter((l) => l.selected && l.amount > 0)
        .map((l) => ({ reservation: l.reservation, amount: Math.min(l.amount, l.creditable) })),
      reason: this.reason.trim(),
      cancelReservations: this.cancelReservations,
      refund: this.withRefund && this.refundAmount > 0
        ? {
            method: this.refundMethod,
            currencyName: this.refundCurrency,
            amount: this.refundAmount,
            batchNumber: this.refundMethod === PaymentMethod.CASH ? null : this.refundBatch.trim() || null,
          }
        : null,
    });
  }
}
