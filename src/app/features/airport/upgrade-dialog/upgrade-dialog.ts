import { Component, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { CurrencyName } from '../../../core/models/currency.model';
import { PAYMENT_METHOD_LABELS, PaymentMethod } from '../../payments/models/payment.model';
import { Product } from '../../products/models/product.model';
import { Reservation } from '../../reservations/models/reservation.model';

export interface UpgradeDialogData {
  reservation: Reservation;
  products: Product[]; // candidates (same kind of service)
}

export interface UpgradeDialogResult {
  product: Product | null;
  productName: string;
  extraPrice: number;
  currencyName: CurrencyName;
  remarks: string | null;
  payment: { method: PaymentMethod; batchNumber: string | null } | null; // paid on site
}

@Component({
  selector: 'app-upgrade-dialog',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
  ],
  template: `
    <h2 mat-dialog-title>Upgrade · {{ data.reservation.guestName }}</h2>
    <mat-dialog-content [formGroup]="form" class="grid">
      <p class="hint full">
        Booked: {{ data.reservation.productName || '—' }} ({{ data.reservation.currencyName }} {{ data.reservation.totalPrice }}).
        The booking itself is not changed; the office decides how the upgrade is invoiced.
      </p>
      <mat-form-field appearance="outline" class="full">
        <mat-label>Upgraded to</mat-label>
        <mat-select formControlName="productId">
          <mat-option [value]="null">Other (type below)</mat-option>
          @for (p of data.products; track p.id) {
            <mat-option [value]="p.id">{{ p.name }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if (!form.value.productId) {
        <mat-form-field appearance="outline" class="full">
          <mat-label>Description</mat-label>
          <input matInput formControlName="productName" placeholder="e.g. Private minivan instead of shuttle" />
        </mat-form-field>
      }
      <mat-form-field appearance="outline">
        <mat-label>Extra price</mat-label>
        <input matInput type="number" min="0" formControlName="extraPrice" />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Currency</mat-label>
        <mat-select formControlName="currencyName">
          @for (c of currencies; track c) { <mat-option [value]="c">{{ c }}</mat-option> }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline" class="full">
        <mat-label>Remarks</mat-label>
        <input matInput formControlName="remarks" />
      </mat-form-field>
      <mat-slide-toggle class="full" formControlName="paidOnSite">Guest paid it here</mat-slide-toggle>
      @if (form.value.paidOnSite) {
        <mat-form-field appearance="outline">
          <mat-label>Method</mat-label>
          <mat-select formControlName="method">
            @for (m of methods; track m) { <mat-option [value]="m">{{ methodLabels[m] }}</mat-option> }
          </mat-select>
        </mat-form-field>
        @if (form.value.method !== 'CASH') {
          <mat-form-field appearance="outline">
            <mat-label>Batch / reference</mat-label>
            <input matInput formControlName="batchNumber" />
          </mat-form-field>
        }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" [disabled]="!valid" (click)="save()">Record upgrade</button>
    </mat-dialog-actions>
  `,
  styles: [
    `.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; min-width: min(500px, 80vw); }
     .full { grid-column: 1 / -1; }
     .hint { margin: 0 0 8px; color: #5f6368; font-size: 13px; }`,
  ],
})
export class UpgradeDialogComponent {
  private fb = inject(FormBuilder);
  readonly currencies = Object.values(CurrencyName);
  readonly methods = Object.values(PaymentMethod);
  readonly methodLabels = PAYMENT_METHOD_LABELS;

  form = this.fb.group({
    productId: [null as string | null],
    productName: [''],
    extraPrice: [0, [Validators.required, Validators.min(0)]],
    currencyName: [null as CurrencyName | null, Validators.required],
    remarks: [null as string | null],
    paidOnSite: [false],
    method: [PaymentMethod.CASH],
    batchNumber: [null as string | null],
  });

  constructor(
    private dialogRef: MatDialogRef<UpgradeDialogComponent, UpgradeDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: UpgradeDialogData,
  ) {
    this.form.patchValue({ currencyName: data.reservation.currencyName });
  }

  get valid(): boolean {
    const v = this.form.value;
    return this.form.valid && (!!v.productId || !!v.productName?.trim());
  }

  save(): void {
    const v = this.form.getRawValue();
    const product = this.data.products.find((p) => p.id === v.productId) ?? null;
    this.dialogRef.close({
      product,
      productName: product?.name ?? v.productName!.trim(),
      extraPrice: Number(v.extraPrice) || 0,
      currencyName: v.currencyName!,
      remarks: v.remarks?.trim() || null,
      payment:
        v.paidOnSite && (Number(v.extraPrice) || 0) > 0
          ? { method: v.method!, batchNumber: v.method === PaymentMethod.CASH ? null : v.batchNumber?.trim() || null }
          : null,
    });
  }
}
