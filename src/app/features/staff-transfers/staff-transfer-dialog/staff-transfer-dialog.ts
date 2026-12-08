import { Component, Inject, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Timestamp } from '@angular/fire/firestore';
import { BehaviorSubject, Subject, firstValueFrom } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

import { SearchableSelectComponent } from '../../../shared/components/searchable-select/searchable-select';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { Product } from '../../products/models/product.model';
import { ProductService } from '../../products/services/product.service';
import {
  RESERVATION_TYPE_CATEGORIES,
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationPurpose,
  ReservationType,
} from '../../reservations/models/reservation.model';
import { Employee, EmployeeAddress, addressLabel, defaultAddress } from '../../employees/models/employee.model';

export interface StaffTransferDialogData {
  employees: Employee[]; // active employees to choose from (plus the ones already on the transfer)
  defaultDate: Date | null;
  reservation?: Reservation | null;
}

/** Staff transfers only use these types. */
export const STAFF_TRANSFER_TYPES: ReservationType[] = [
  ReservationType.ARRIVAL,
  ReservationType.DEPARTURE,
  ReservationType.INTER,
  ReservationType.EXCURSION,
];

const AIRPORT = 'AIRPORT';

interface PlaceOption {
  value: string;
  label: string;
}

@Component({
  selector: 'app-staff-transfer-dialog',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    SearchableSelectComponent,
  ],
  template: `
    <h2 mat-dialog-title>{{ data.reservation ? 'Edit' : 'New' }} staff transfer</h2>
    <mat-dialog-content>
      <form [formGroup]="form" class="st-form">
        <div class="row-2">
          <mat-form-field appearance="outline">
            <mat-label>Type</mat-label>
            <mat-select formControlName="type">
              @for (t of types; track t) {
                <mat-option [value]="t">{{ typeLabel(t) }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>Date</mat-label>
            <input matInput [matDatepicker]="picker" formControlName="date" required />
            <mat-datepicker-toggle matIconSuffix [for]="picker"></mat-datepicker-toggle>
            <mat-datepicker #picker></mat-datepicker>
          </mat-form-field>
        </div>

        <mat-form-field appearance="outline" class="w-100">
          <mat-label>Employees</mat-label>
          <mat-select formControlName="employeeIds" multiple required>
            @for (e of data.employees; track e.id) {
              <mat-option [value]="e.id">{{ e.name }}{{ e.jobTitle ? ' · ' + e.jobTitle : '' }}</mat-option>
            }
          </mat-select>
          @if (data.employees.length === 0) {
            <mat-hint>No employees yet: add them under Employees first</mat-hint>
          }
        </mat-form-field>

        @if (showFlight) {
          <div class="row-2">
            <mat-form-field appearance="outline">
              <mat-label>Flight number</mat-label>
              <input matInput formControlName="flightNumber" placeholder="MK015" />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Flight time</mat-label>
              <input matInput type="time" formControlName="flightTime" />
            </mat-form-field>
          </div>
        }

        <div class="row-2">
          <mat-form-field appearance="outline">
            <mat-label>From</mat-label>
            <input matInput formControlName="fromLocation" [matAutocomplete]="fromAuto" [readonly]="type === 'ARRIVAL'" />
            <mat-autocomplete #fromAuto="matAutocomplete">
              @for (p of places; track p.value) {
                <mat-option [value]="p.value">{{ p.label }}</mat-option>
              }
            </mat-autocomplete>
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>To</mat-label>
            <input matInput formControlName="toLocation" [matAutocomplete]="toAuto" [readonly]="type === 'DEPARTURE'" />
            <mat-autocomplete #toAuto="matAutocomplete">
              @for (p of places; track p.value) {
                <mat-option [value]="p.value">{{ p.label }}</mat-option>
              }
            </mat-autocomplete>
          </mat-form-field>
        </div>

        <div class="row-2">
          <mat-form-field appearance="outline">
            <mat-label>Pickup time</mat-label>
            <input matInput type="time" formControlName="pickupTime" />
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>Passengers</mat-label>
            <input matInput type="number" min="1" formControlName="pax" />
            <mat-hint>Defaults to the number of employees</mat-hint>
          </mat-form-field>
        </div>

        <app-searchable-select label="Product (vehicle)" formControlName="productId" [options]="products$"
          [searchable]="true" optionValue="id" optionText="name"></app-searchable-select>

        <mat-form-field appearance="outline" class="w-100">
          <mat-label>Remarks</mat-label>
          <textarea matInput formControlName="remarks"></textarea>
        </mat-form-field>
        <p class="note">Not invoiced. The supplier cost comes from the product, as for any transfer.</p>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" (click)="dialogRef.close()">Cancel</button>
      <button mat-flat-button color="primary" type="button" (click)="onSave()">Save</button>
    </mat-dialog-actions>
  `,
  styles: [
    `
      .st-form { display: flex; flex-direction: column; padding-top: 4px; }
      .row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; }
      .w-100 { width: 100%; }
      .note { font-size: 12px; color: #6c757d; margin: 0; }
      @media (max-width: 600px) { .row-2 { grid-template-columns: 1fr; } }
    `,
  ],
})
export class StaffTransferDialogComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private productService = inject(ProductService);
  private companySettings = inject(CompanySettingsService);

  readonly types = STAFF_TRANSFER_TYPES;
  form!: FormGroup;
  products$ = new BehaviorSubject<Product[]>([]);
  places: PlaceOption[] = [];

  private allProducts: Product[] = [];
  private destroy$ = new Subject<void>();

  constructor(
    public dialogRef: MatDialogRef<StaffTransferDialogComponent, Reservation>,
    @Inject(MAT_DIALOG_DATA) public data: StaffTransferDialogData,
  ) {}

  get type(): ReservationType {
    return this.form.get('type')!.value;
  }
  get showFlight(): boolean {
    return this.type === ReservationType.ARRIVAL || this.type === ReservationType.DEPARTURE;
  }

  typeLabel(t: ReservationType): string {
    return RESERVATION_TYPE_LABELS[t];
  }

  async ngOnInit(): Promise<void> {
    const r = this.data.reservation ?? null;
    this.form = this.fb.group({
      type: [r?.type ?? ReservationType.INTER, Validators.required],
      date: [r?.date ? r.date.toDate() : this.data.defaultDate, Validators.required],
      employeeIds: [r?.employeeIds ?? ([] as string[]), Validators.required],
      flightNumber: [r?.flightNumber ?? null],
      flightTime: [r?.flightTime ?? null],
      fromLocation: [r?.fromLocation ?? null, Validators.required],
      toLocation: [r?.toLocation ?? null, Validators.required],
      pickupTime: [r?.pickupTime ?? null],
      pax: [r?.pax?.total ?? 1, [Validators.required, Validators.min(1)]],
      productId: [r?.productId ?? null, Validators.required],
      remarks: [r?.remarks ?? null],
    });

    this.form.get('type')!.valueChanges.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.applyType(true);
      this.refreshProducts(true);
    });
    this.form.get('employeeIds')!.valueChanges.pipe(takeUntil(this.destroy$)).subscribe((ids: string[]) => {
      this.form.get('pax')!.setValue(Math.max(1, ids.length));
      this.refreshPlaces();
      this.fillDefaultPlaces();
    });

    this.applyType(!r);
    this.refreshPlaces();
    this.allProducts = (await firstValueFrom(this.productService.getAll())) ?? [];
    this.refreshProducts(!r);
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    this.products$.complete();
  }

  private selectedEmployees(): Employee[] {
    const ids: string[] = this.form.get('employeeIds')!.value ?? [];
    return ids.map((id) => this.data.employees.find((e) => e.id === id)).filter((e): e is Employee => !!e);
  }

  /** Airport legs are fixed; a type change clears the other side. */
  private applyType(reset: boolean): void {
    const from = this.form.get('fromLocation')!;
    const to = this.form.get('toLocation')!;
    if (this.type === ReservationType.ARRIVAL) from.setValue(AIRPORT);
    else if (reset && from.value === AIRPORT) from.setValue(null);
    if (this.type === ReservationType.DEPARTURE) to.setValue(AIRPORT);
    else if (reset && to.value === AIRPORT) to.setValue(null);
    if (!this.showFlight) this.form.patchValue({ flightNumber: null, flightTime: null });
    if (reset) this.fillDefaultPlaces();
  }

  /** Fills the empty home side of an airport transfer with the first employee's default address. */
  private fillDefaultPlaces(): void {
    const home = defaultAddress(this.selectedEmployees()[0])?.address ?? null;
    if (!home) return;
    if (this.type === ReservationType.ARRIVAL && !this.form.get('toLocation')!.value) {
      this.form.get('toLocation')!.setValue(home);
    }
    if (this.type === ReservationType.DEPARTURE && !this.form.get('fromLocation')!.value) {
      this.form.get('fromLocation')!.setValue(home);
    }
    if (this.type === ReservationType.INTER && !this.form.get('fromLocation')!.value) {
      this.form.get('fromLocation')!.setValue(home);
    }
  }

  /** Suggestions: the selected employees' addresses, then the airport. */
  private refreshPlaces(): void {
    const seen = new Set<string>();
    const places: PlaceOption[] = [];
    for (const e of this.selectedEmployees()) {
      for (const a of e.addresses ?? []) {
        if (seen.has(a.address)) continue;
        seen.add(a.address);
        places.push({ value: a.address, label: `${e.name}: ${addressLabel(a as EmployeeAddress)}` });
      }
    }
    places.push({ value: AIRPORT, label: 'Airport' });
    this.places = places;
  }

  /** Transfer products of the type; a product named "Staff …" is picked by default. */
  private refreshProducts(pickDefault: boolean): void {
    const categories = RESERVATION_TYPE_CATEGORIES[this.type] ?? [];
    const list = this.allProducts
      .filter((p) => categories.includes(p.productCategory))
      .sort((a, b) => a.name.localeCompare(b.name));
    this.products$.next(list);
    const ctrl = this.form.get('productId')!;
    if (ctrl.value && !list.some((p) => p.id === ctrl.value)) ctrl.setValue(null);
    if (pickDefault && !ctrl.value) {
      const staff = list.find((p) => /staff/i.test(p.name));
      if (staff) ctrl.setValue(staff.id);
    }
  }

  onSave(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const employees = this.selectedEmployees();
    const product = this.allProducts.find((p) => p.id === v.productId) ?? null;
    const pax = Number(v.pax) || employees.length || 1;
    const base = this.data.reservation ?? ({} as Reservation);

    const reservation: Reservation = {
      ...base,
      salesOrderId: '',
      purpose: ReservationPurpose.STAFF,
      employeeIds: employees.map((e) => e.id),
      type: v.type,
      guestId: null,
      guestName: employees.map((e) => e.name).join(' + '),
      tourOperatorId: null,
      date: Timestamp.fromDate(v.date),
      flightNumber: this.showFlight ? (v.flightNumber ?? '').trim().toUpperCase().replace(/\s+/g, '') || null : null,
      flightTime: this.showFlight ? v.flightTime || null : null,
      pickupTime: v.pickupTime || null,
      fromLocation: (v.fromLocation ?? '').trim() || null,
      toLocation: (v.toLocation ?? '').trim() || null,
      productId: product?.id ?? null,
      productName: product?.name ?? null,
      qty: 1,
      pax: { adult: pax, child: 0, infant: 0, total: pax },
      unitPrice: 0,
      priceOverridden: true,
      discountPercent: null,
      totalPrice: 0,
      currencyName: this.companySettings.baseCurrency,
      hotelName: null,
      startDate: null,
      endDate: null,
      accommodationId: null,
      remarks: v.remarks || null,
    };
    this.dialogRef.close(reservation);
  }
}
