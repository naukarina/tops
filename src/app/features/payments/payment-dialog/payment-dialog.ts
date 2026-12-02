import { Component, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { CurrencyName } from '../../../core/models/currency.model';
import { PAYMENT_METHOD_LABELS, Payment, PaymentMethod } from '../models/payment.model';

export interface PaymentDialogData {
  payment: Payment | null; // null = new
  defaultCurrency: CurrencyName;
  defaultAmount: number; // e.g. the open balance
  allowRefund: boolean;
}

export interface PaymentDialogResult {
  method: PaymentMethod;
  currencyName: CurrencyName;
  amount: number;
  batchNumber: string | null;
  paidAt: Date;
  remarks: string | null;
}

@Component({
  selector: 'app-payment-dialog',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  template: `
    <h2 mat-dialog-title>{{ data.payment ? 'Edit payment' : 'Add payment' }}</h2>
    <mat-dialog-content [formGroup]="form" class="grid">
      <mat-form-field appearance="outline">
        <mat-label>Method</mat-label>
        <mat-select formControlName="method">
          @for (m of methods; track m) {
            <mat-option [value]="m">{{ labels[m] }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Currency</mat-label>
        <mat-select formControlName="currencyName">
          @for (c of currencies; track c) {
            <mat-option [value]="c">{{ c }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Amount</mat-label>
        <input matInput type="number" formControlName="amount" />
        <mat-hint>{{ data.allowRefund ? 'Negative for a refund' : '' }}</mat-hint>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Date</mat-label>
        <input matInput [matDatepicker]="picker" formControlName="paidAt" />
        <mat-datepicker-toggle matIconSuffix [for]="picker" />
        <mat-datepicker #picker />
      </mat-form-field>
      @if (form.value.method !== 'CASH') {
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ form.value.method === 'CARD' ? 'Card terminal batch number' : 'Transfer reference' }}</mat-label>
          <input matInput formControlName="batchNumber" />
        </mat-form-field>
      }
      <mat-form-field appearance="outline" class="full">
        <mat-label>Remarks</mat-label>
        <input matInput formControlName="remarks" />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" [disabled]="form.invalid || !form.value.amount" (click)="save()">
        Save
      </button>
    </mat-dialog-actions>
  `,
  styles: [
    `.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; min-width: min(480px, 80vw); }
     .full { grid-column: 1 / -1; }`,
  ],
})
export class PaymentDialogComponent {
  private fb = inject(FormBuilder);
  readonly methods = Object.values(PaymentMethod);
  readonly labels = PAYMENT_METHOD_LABELS;
  readonly currencies = Object.values(CurrencyName);

  form = this.fb.group({
    method: [PaymentMethod.CASH, Validators.required],
    currencyName: [null as CurrencyName | null, Validators.required],
    amount: [null as number | null, Validators.required],
    paidAt: [new Date(), Validators.required],
    batchNumber: [null as string | null],
    remarks: [null as string | null],
  });

  constructor(
    private dialogRef: MatDialogRef<PaymentDialogComponent, PaymentDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: PaymentDialogData,
  ) {
    const p = data.payment;
    this.form.patchValue(
      p
        ? {
            method: p.method,
            currencyName: p.currencyName,
            amount: p.amount,
            paidAt: p.paidAt?.toDate() ?? new Date(),
            batchNumber: p.batchNumber,
            remarks: p.remarks,
          }
        : { currencyName: data.defaultCurrency, amount: data.defaultAmount > 0 ? data.defaultAmount : null },
    );
  }

  save(): void {
    const v = this.form.getRawValue();
    this.dialogRef.close({
      method: v.method!,
      currencyName: v.currencyName!,
      amount: Number(v.amount),
      batchNumber: v.method === PaymentMethod.CASH ? null : v.batchNumber?.trim() || null,
      paidAt: v.paidAt!,
      remarks: v.remarks?.trim() || null,
    });
  }
}
