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
import { Partner } from '../../partners/models/partner.model';
import { EXPENSE_CATEGORY_LABELS, Expense, ExpenseCategory } from '../models/sales-rep.model';

export interface ExpenseDialogData {
  expense: Expense | null;
  defaultCurrency: CurrencyName;
  partners: Partner[];
}

export interface ExpenseDialogResult {
  date: Date;
  category: ExpenseCategory;
  currencyName: CurrencyName;
  amount: number;
  partnerId: string | null;
  partnerName: string | null;
  remarks: string | null;
}

@Component({
  selector: 'app-expense-dialog',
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
    <h2 mat-dialog-title>{{ data.expense ? 'Edit expense' : 'Add expense' }}</h2>
    <mat-dialog-content [formGroup]="form" class="grid">
      <mat-form-field appearance="outline">
        <mat-label>Date</mat-label>
        <input matInput [matDatepicker]="picker" formControlName="date" />
        <mat-datepicker-toggle matIconSuffix [for]="picker" />
        <mat-datepicker #picker />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Category</mat-label>
        <mat-select formControlName="category">
          @for (c of categories; track c) {
            <mat-option [value]="c">{{ labels[c] }}</mat-option>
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
        <input matInput type="number" min="0" formControlName="amount" />
      </mat-form-field>
      <mat-form-field appearance="outline" class="full">
        <mat-label>Paid to (optional)</mat-label>
        <mat-select formControlName="partnerId">
          <mat-option [value]="null">None</mat-option>
          @for (p of data.partners; track p.id) {
            <mat-option [value]="p.id">{{ p.name }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline" class="full">
        <mat-label>Remarks</mat-label>
        <input matInput formControlName="remarks" />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" [disabled]="form.invalid" (click)="save()">Save</button>
    </mat-dialog-actions>
  `,
  styles: [
    `.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; min-width: min(480px, 80vw); }
     .full { grid-column: 1 / -1; }`,
  ],
})
export class ExpenseDialogComponent {
  private fb = inject(FormBuilder);
  readonly categories = Object.values(ExpenseCategory);
  readonly labels = EXPENSE_CATEGORY_LABELS;
  readonly currencies = Object.values(CurrencyName);

  form = this.fb.group({
    date: [new Date(), Validators.required],
    category: [ExpenseCategory.OTHER, Validators.required],
    currencyName: [null as CurrencyName | null, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    partnerId: [null as string | null],
    remarks: [null as string | null],
  });

  constructor(
    private dialogRef: MatDialogRef<ExpenseDialogComponent, ExpenseDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: ExpenseDialogData,
  ) {
    const e = data.expense;
    this.form.patchValue(
      e
        ? {
            date: e.date.toDate(),
            category: e.category,
            currencyName: e.currencyName,
            amount: e.amount,
            partnerId: e.partnerId,
            remarks: e.remarks,
          }
        : { currencyName: data.defaultCurrency },
    );
  }

  save(): void {
    const v = this.form.getRawValue();
    const partner = this.data.partners.find((p) => p.id === v.partnerId) ?? null;
    this.dialogRef.close({
      date: v.date!,
      category: v.category!,
      currencyName: v.currencyName!,
      amount: Number(v.amount),
      partnerId: partner?.id ?? null,
      partnerName: partner?.name ?? null,
      remarks: v.remarks?.trim() || null,
    });
  }
}
