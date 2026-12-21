import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';

import { downPaymentProblem } from '../../utils/down-payment.util';

export interface DownPaymentDialogData {
  currencyName: string;
  orderTotal: number;
  paid: number; // already received on the order
  amount: number | null; // current down payment, if any
  dueDate: Date | null;
  changing: boolean; // the order is already semi-finalized
}

export interface DownPaymentDialogResult {
  amount: number;
  dueDate: Date | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Asks the down payment (amount, optional due date) to semi-finalize an order. */
@Component({
  selector: 'app-down-payment-dialog',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  template: `
    <h2 mat-dialog-title>{{ data.changing ? 'Change down payment' : 'Semi-finalize order' }}</h2>
    <mat-dialog-content [formGroup]="form">
      @if (!data.changing) {
      <p class="intro">
        The booking is confirmed and waits for a down payment. The order stays editable; once the money is in,
        add it as a payment on the order and it counts towards the down payment.
      </p>
      }
      <div class="presets">
        <span class="label">Order total {{ data.currencyName }} {{ data.orderTotal | number: '1.2-2' }}</span>
        <span class="spacer"></span>
        @for (p of percents; track p) {
        <button mat-stroked-button type="button" (click)="setPercent(p)">{{ p }} %</button>
        }
      </div>
      <div class="row">
        <mat-form-field appearance="outline">
          <mat-label>Down payment ({{ data.currencyName }})</mat-label>
          <input matInput type="number" min="0" step="0.01" formControlName="amount" cdkFocusInitial />
          @if (percentOfTotal !== null) { <mat-hint>{{ percentOfTotal }} % of the total</mat-hint> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Due by (optional)</mat-label>
          <input matInput [matDatepicker]="picker" formControlName="dueDate" />
          <mat-datepicker-toggle matIconSuffix [for]="picker" />
          <mat-datepicker #picker />
        </mat-form-field>
      </div>
      @if (data.paid > 0) {
      <p class="note">Already received on this order: {{ data.currencyName }} {{ data.paid | number: '1.2-2' }}.</p>
      }
      @if (form.dirty && problem) { <p class="error">{{ problem }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" [disabled]="!!problem" (click)="save()">
        {{ data.changing ? 'Save' : 'Semi-finalize' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [
    `.intro { margin: 0 0 12px; color: #5f6368; font-size: 13px; max-width: 460px; }
     .presets { display: flex; align-items: center; gap: 6px; margin-bottom: 12px; flex-wrap: wrap; }
     .presets .label { font-size: 13px; color: #37474f; }
     .spacer { flex: 1; }
     .row { display: flex; gap: 12px; flex-wrap: wrap; }
     .row mat-form-field { flex: 1 1 200px; }
     .note { font-size: 13px; color: #37474f; margin: 4px 0 0; }
     .error { font-size: 13px; color: #b71c1c; margin: 4px 0 0; }`,
  ],
})
export class DownPaymentDialogComponent {
  readonly data = inject<DownPaymentDialogData>(MAT_DIALOG_DATA);
  private ref = inject<MatDialogRef<DownPaymentDialogComponent, DownPaymentDialogResult>>(MatDialogRef);
  readonly percents = [20, 30, 50];
  readonly form = new FormGroup({
    amount: new FormControl<number | null>(this.data.amount),
    dueDate: new FormControl<Date | null>(this.data.dueDate),
  });

  get problem(): string | null {
    return downPaymentProblem(this.form.value.amount, this.data.orderTotal);
  }

  get percentOfTotal(): number | null {
    const a = this.form.value.amount;
    return a && this.data.orderTotal > 0 ? Math.round((a / this.data.orderTotal) * 1000) / 10 : null;
  }

  setPercent(p: number): void {
    this.form.controls.amount.setValue(round2((this.data.orderTotal * p) / 100));
    this.form.markAsDirty();
  }

  save(): void {
    if (this.problem) return;
    this.ref.close({ amount: round2(this.form.value.amount!), dueDate: this.form.value.dueDate ?? null });
  }
}
