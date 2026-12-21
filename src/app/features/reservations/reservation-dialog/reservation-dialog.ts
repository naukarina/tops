import { Component, Inject, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { Timestamp } from '@angular/fire/firestore';
import { BehaviorSubject, Observable, Subject, combineLatest, firstValueFrom, of } from 'rxjs';
import { catchError, map, startWith, switchMap, takeUntil } from 'rxjs/operators';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { Flight } from '../../flights/models/flight.model';
import { FlightService } from '../../flights/services/flight.service';

import { SearchableSelectComponent } from '../../../shared/components/searchable-select/searchable-select';
import { CurrencyName, convertFromBase } from '../../../core/models/currency.model';
import { Partner } from '../../partners/models/partner.model';
import { Product } from '../../products/models/product.model';
import { ProductService } from '../../products/services/product.service';
import { PricelistService } from '../../pricelists/services/pricelist.service';
import { CurrencyService } from '../../../core/services/currency.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { Pricelist } from '../../pricelists/models/pricelist.model';
import { Currency } from '../../../core/models/currency.model';
import {
  RESERVATION_TYPE_CATEGORIES,
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationType,
} from '../models/reservation.model';
import { resolveUnitPrice } from '../utils/reservation-pricing.util';
import { AddOn, AddOnQtyRule } from '../../add-ons/models/add-on.model';
import { AddOnService } from '../../add-ons/services/add-on.service';
import {
  AddOnSelection,
  addOnQty,
  chargedAddOnsTotal,
  offeredAddOns,
  selectionFor,
  toReservationAddOns,
} from '../../add-ons/utils/add-on.util';

export interface ReservationDialogData {
  type: ReservationType;
  tourOperatorId: string | null;
  currencyName: CurrencyName;
  guestId: string | null;
  guestName: string | null;
  defaultDate: Date | null;
  hotels: Partner[];
  reservation?: Reservation | null;
  // Price from this tour operator's pricelists instead of the guest's (e.g. sales-rep bookings).
  pricingTourOperatorId?: string | null;
}

/** unitPrice × qty − discount %, rounded to 2 decimals. */
export function lineTotal(unitPrice: number, qty: number, discountPercent: number | null | undefined): number {
  const discount = Math.min(100, Math.max(0, discountPercent || 0));
  return Number((unitPrice * qty * (1 - discount / 100)).toFixed(2));
}

const AIRPORT = 'AIRPORT';
const CUSTOM = 'Custom';

@Component({
  selector: 'app-reservation-dialog',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatDatepickerModule,
    MatIconModule,
    MatSlideToggleModule,
    MatCheckboxModule,
    MatAutocompleteModule,
    SearchableSelectComponent,
  ],
  templateUrl: './reservation-dialog.html',
  styleUrls: ['./reservation-dialog.scss'],
})
export class ReservationDialogComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private productService = inject(ProductService);
  private pricelistService = inject(PricelistService);
  private currencyService = inject(CurrencyService);
  private companySettings = inject(CompanySettingsService);
  private addOnService = inject(AddOnService);

  form!: FormGroup;
  type: ReservationType;
  readonly AIRPORT = AIRPORT;
  readonly CUSTOM = CUSTOM;

  // Observable (not a plain array) so the searchable-select picks up products
  // once they finish loading — it captures its `options` input only once at init.
  filteredProducts$ = new BehaviorSubject<Product[]>([]);
  hotels: Partner[] = [];

  private allProducts: Product[] = [];
  private pricelists: Pricelist[] = [];
  private currencies: Currency[] = [];

  productName: string | null = null;
  priceOverridden = false;

  // Add-ons (water, garland, baby seat…): toggles; they never change the price.
  readonly MANUAL = AddOnQtyRule.MANUAL;
  addOns: AddOn[] = [];
  addOnSelection: AddOnSelection = {};

  private _onDestroy = new Subject<void>();

  constructor(
    public dialogRef: MatDialogRef<ReservationDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: ReservationDialogData,
  ) {
    this.type = data.type;
    this.hotels = data.hotels ?? [];
  }

  get title(): string {
    const label = RESERVATION_TYPE_LABELS[this.type];
    return `${this.data.reservation ? 'Edit' : 'Add'} ${label}`;
  }

  get isAccommodation(): boolean {
    return this.type === ReservationType.ACCOMMODATION;
  }
  get showFlight(): boolean {
    return this.type === ReservationType.ARRIVAL || this.type === ReservationType.DEPARTURE;
  }
  get showProduct(): boolean {
    return !this.isAccommodation;
  }
  get showFromLocation(): boolean {
    return (
      this.type === ReservationType.DEPARTURE ||
      this.type === ReservationType.INTER ||
      this.type === ReservationType.SHUTTLE ||
      this.type === ReservationType.EXCURSION
    );
  }
  get showToLocation(): boolean {
    return (
      this.type === ReservationType.ARRIVAL ||
      this.type === ReservationType.INTER ||
      this.type === ReservationType.SHUTTLE ||
      this.type === ReservationType.EXCURSION
    );
  }
  get toLocationLabel(): string {
    return this.type === ReservationType.EXCURSION ? 'Location' : 'To Location';
  }

  // --- Flights from the schedule (arrivals / departures) ---
  private flightService = inject(FlightService);
  flightOptions$: Observable<Flight[]> = of([]);
  private dayFlights: Flight[] = [];
  flightHint = '';

  /** Shows the flight number in the input after picking a flight object. */
  flightNumberOf = (value: Flight | string | null): string =>
    typeof value === 'string' ? value : (value?.flightNumber ?? '');

  /** Picking a flight fills number and time (the time stays editable). */
  onFlightPicked(flight: Flight): void {
    this.form.patchValue({ flightNumber: flight.flightNumber, flightTime: flight.time });
  }

  /** Flights of the selected day and direction, filtered by what is typed. */
  private setupFlights(): void {
    if (!this.showFlight) return;
    const direction = this.type === ReservationType.ARRIVAL ? 'ARRIVAL' : 'DEPARTURE';
    const dateCtrl = this.form.get('date')!;
    const numberCtrl = this.form.get('flightNumber')!;

    const dayFlights$ = dateCtrl.valueChanges.pipe(
      startWith(dateCtrl.value),
      switchMap((date: Date | null) =>
        date ? this.flightService.getForDay(date, direction).pipe(catchError(() => of([] as Flight[]))) : of([] as Flight[]),
      ),
    );
    this.flightOptions$ = combineLatest([dayFlights$, numberCtrl.valueChanges.pipe(startWith(numberCtrl.value))]).pipe(
      map(([flights, typed]) => {
        this.dayFlights = flights;
        const q = (typeof typed === 'string' ? typed : (typed?.flightNumber ?? '')).trim().toUpperCase();
        this.flightHint = this.hintFor(flights, q, !!dateCtrl.value);
        return q ? flights.filter((f) => [f.flightNumber, f.route, f.airline].join(' ').toUpperCase().includes(q)) : flights;
      }),
      takeUntil(this._onDestroy),
    );
  }

  private hintFor(flights: Flight[], typed: string, hasDate: boolean): string {
    if (!hasDate) return 'Pick the date first to see that day’s flights';
    if (flights.length === 0) return 'No scheduled flights on this day: type the flight';
    if (typed && !flights.some((f) => f.flightNumber === typed.replace(/\s+/g, ''))) {
      return 'Not in the schedule for this day';
    }
    return `${flights.length} scheduled flight(s) on this day`;
  }

  async ngOnInit(): Promise<void> {
    this.buildForm();
    this.applyValidators();
    this.setupListeners();
    this.setupFlights();

    const [products, pricelists, currencies, addOns] = await Promise.all([
      firstValueFrom(this.productService.getAll()),
      firstValueFrom(this.pricelistService.getAll()),
      firstValueFrom(this.currencyService.getAll()),
      firstValueFrom(this.addOnService.getSorted()).catch(() => [] as AddOn[]),
    ]);
    this.allProducts = products ?? [];
    this.pricelists = pricelists ?? [];
    this.currencies = currencies ?? [];

    // After products, pricelists and exchange rates are loaded: the default
    // add-on prices are converted into the line's currency.
    const current = this.data.reservation?.addons;
    this.addOns = offeredAddOns(addOns ?? [], this.type, current);
    this.addOnSelection = selectionFor(this.addOns, current, !this.data.reservation, (a) =>
      this.addOnPrice(a),
    );

    const categories = RESERVATION_TYPE_CATEGORIES[this.type];
    this.filteredProducts$.next(
      this.allProducts
        .filter((p) => categories.includes(p.productCategory))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );

    if (this.data.reservation) {
      this.patchFromReservation(this.data.reservation);
    }
  }

  ngOnDestroy(): void {
    this._onDestroy.next();
    this._onDestroy.complete();
    this.filteredProducts$.complete();
  }

  private buildForm(): void {
    this.form = this.fb.group({
      date: [this.data.defaultDate ?? null],
      flightNumber: [null as string | null],
      flightTime: [null as string | null],
      pickupTime: [null as string | null],
      fromLocationSelect: [
        this.type === ReservationType.ARRIVAL ? AIRPORT : (null as string | null),
      ],
      fromLocationCustom: [null as string | null],
      toLocationSelect: [
        this.type === ReservationType.DEPARTURE ? AIRPORT : (null as string | null),
      ],
      toLocationCustom: [null as string | null],
      qty: [1, [Validators.required, Validators.min(1)]],
      pax: this.fb.group({
        adult: [0],
        child: [0],
        infant: [0],
        total: [{ value: 0, disabled: true }],
      }),
      productId: [null as string | null],
      unitPrice: [0, [Validators.required, Validators.min(0)]],
      discountPercent: [null as number | null, [Validators.min(0), Validators.max(100)]],
      totalPrice: [{ value: 0, disabled: true }],
      // Accommodation
      hotelNameSelect: [null as string | null],
      hotelNameCustom: [null as string | null],
      startDate: [null as Date | null],
      endDate: [null as Date | null],
      remarks: [null as string | null],
    });
  }

  private applyValidators(): void {
    const require = (name: string) => this.form.get(name)?.setValidators(Validators.required);

    if (!this.isAccommodation) {
      require('date');
      require('productId');
    }
    if (this.type === ReservationType.ARRIVAL) {
      require('toLocationSelect');
    }
    if (this.type === ReservationType.DEPARTURE) {
      require('fromLocationSelect');
    }
    if (this.type === ReservationType.INTER || this.type === ReservationType.SHUTTLE) {
      require('fromLocationSelect');
      require('toLocationSelect');
    }
    if (this.isAccommodation) {
      require('hotelNameSelect');
      require('startDate');
      require('endDate');
    }
    this.form.updateValueAndValidity({ emitEvent: false });
  }

  private setupListeners(): void {
    this.form
      .get('productId')!
      .valueChanges.pipe(takeUntil(this._onDestroy))
      .subscribe((productId) => {
        const product = this.allProducts.find((p) => p.id === productId);
        this.productName = product?.name ?? null;
        if (product && !this.priceOverridden) {
          const price = resolveUnitPrice({
            productId: product.id,
            tourOperatorId: this.data.pricingTourOperatorId ?? this.data.tourOperatorId,
            date: this.form.get('date')!.value,
            currencyName: this.data.currencyName,
            baseCurrency: this.companySettings.baseCurrency,
            pricelists: this.pricelists,
            products: this.allProducts,
            currencies: this.currencies,
          });
          this.form.get('unitPrice')!.setValue(price, { emitEvent: false });
          this.recomputeTotal();
        }
      });

    // User-initiated price edits flag an override (programmatic patches use emitEvent: false).
    this.form
      .get('unitPrice')!
      .valueChanges.pipe(takeUntil(this._onDestroy))
      .subscribe(() => {
        this.priceOverridden = true;
        this.recomputeTotal();
      });

    this.form
      .get('qty')!
      .valueChanges.pipe(takeUntil(this._onDestroy))
      .subscribe(() => this.recomputeTotal());

    this.form
      .get('discountPercent')!
      .valueChanges.pipe(takeUntil(this._onDestroy))
      .subscribe(() => this.recomputeTotal());

    const pax = this.form.get('pax') as FormGroup;
    pax.valueChanges.pipe(takeUntil(this._onDestroy)).subscribe((value) => {
      const total = (value.adult || 0) + (value.child || 0) + (value.infant || 0);
      pax.get('total')!.setValue(total, { emitEvent: false });
    });
  }

  private recomputeTotal(): void {
    const unitPrice = this.form.get('unitPrice')!.value || 0;
    const qty = this.form.get('qty')!.value || 1;
    const discount = this.form.get('discountPercent')!.value;
    this.form.get('totalPrice')!.setValue(lineTotal(unitPrice, qty, discount), {
      emitEvent: false,
    });
  }

  private toLocationControls(value: string | null): { select: string | null; custom: string | null } {
    if (!value) return { select: null, custom: null };
    if (value === AIRPORT) return { select: AIRPORT, custom: null };
    const isHotel = this.hotels.some((h) => h.name === value);
    if (isHotel) return { select: value, custom: null };
    return { select: CUSTOM, custom: value };
  }

  private patchFromReservation(r: Reservation): void {
    this.priceOverridden = !!r.priceOverridden;
    this.productName = r.productName ?? null;

    const from = this.toLocationControls(r.fromLocation);
    const to = this.toLocationControls(r.toLocation);
    const hotel = this.toLocationControls(r.hotelName);

    this.form.patchValue(
      {
        date: r.date ? r.date.toDate() : (this.data.defaultDate ?? null),
        flightNumber: r.flightNumber,
        flightTime: r.flightTime,
        pickupTime: r.pickupTime,
        fromLocationSelect: from.select,
        fromLocationCustom: from.custom,
        toLocationSelect: to.select,
        toLocationCustom: to.custom,
        qty: r.qty ?? 1,
        pax: {
          adult: r.pax?.adult ?? 0,
          child: r.pax?.child ?? 0,
          infant: r.pax?.infant ?? 0,
        },
        productId: r.productId,
        unitPrice: r.unitPrice ?? 0,
        discountPercent: r.discountPercent ?? null,
        hotelNameSelect: hotel.select,
        hotelNameCustom: hotel.custom,
        startDate: r.startDate ? r.startDate.toDate() : null,
        endDate: r.endDate ? r.endDate.toDate() : null,
        remarks: r.remarks,
      },
      { emitEvent: false },
    );
    this.recomputeTotal();
    const total =
      (r.pax?.adult ?? 0) + (r.pax?.child ?? 0) + (r.pax?.infant ?? 0);
    (this.form.get('pax') as FormGroup).get('total')!.setValue(total, { emitEvent: false });
  }

  private resolveLocation(select: string | null, custom: string | null): string | null {
    if (!select) return null;
    if (select === CUSTOM) return custom?.trim() || null;
    return select;
  }

  onSave(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const raw = this.form.getRawValue();
    const adult = raw.pax.adult || 0;
    const child = raw.pax.child || 0;
    const infant = raw.pax.infant || 0;
    const unitPrice = raw.unitPrice ?? 0;
    const qty = raw.qty ?? 1;

    const reservation: Reservation = {
      ...((this.data.reservation ?? {}) as Reservation),
      salesOrderId: this.data.reservation?.salesOrderId ?? '',
      type: this.type,
      guestId: this.data.guestId,
      guestName: this.data.guestName,
      tourOperatorId: this.data.tourOperatorId,
      date: raw.date ? Timestamp.fromDate(raw.date) : null,
      flightNumber: this.flightNumberOf(raw.flightNumber).trim().toUpperCase().replace(/\s+/g, '') || null,
      flightTime: raw.flightTime || null,
      pickupTime: raw.pickupTime || null,
      fromLocation: this.resolveLocation(raw.fromLocationSelect, raw.fromLocationCustom),
      toLocation: this.resolveLocation(raw.toLocationSelect, raw.toLocationCustom),
      productId: this.isAccommodation ? null : raw.productId || null,
      productName: this.isAccommodation ? null : this.productName,
      qty,
      pax: { adult, child, infant, total: adult + child + infant },
      unitPrice,
      priceOverridden: this.priceOverridden,
      discountPercent: raw.discountPercent || null,
      totalPrice: lineTotal(unitPrice, qty, raw.discountPercent),
      currencyName: this.data.currencyName,
      hotelName: this.isAccommodation
        ? this.resolveLocation(raw.hotelNameSelect, raw.hotelNameCustom)
        : null,
      startDate: this.isAccommodation && raw.startDate ? Timestamp.fromDate(raw.startDate) : null,
      endDate: this.isAccommodation && raw.endDate ? Timestamp.fromDate(raw.endDate) : null,
      accommodationId: this.data.reservation?.accommodationId ?? null,
      remarks: raw.remarks || null,
    };
    const addons = toReservationAddOns(
      this.addOns,
      this.addOnSelection,
      reservation,
      this.data.reservation?.addons,
    );
    // null (not []) when there are none, so older lines without add-ons do not show a change
    reservation.addons = addons.length ? addons : null;
    // Charged add-ons are billed with the line (shown as their own rows on the invoice).
    reservation.totalPrice = Number((reservation.totalPrice + chargedAddOnsTotal(addons)).toFixed(2));

    this.dialogRef.close(reservation);
  }

  toggleAddOn(addOn: AddOn, on: boolean): void {
    this.addOnSelection[addOn.id] = { ...this.addOnSelection[addOn.id], on };
  }

  chargeAddOn(addOn: AddOn, charged: boolean): void {
    this.addOnSelection[addOn.id] = { ...this.addOnSelection[addOn.id], charged };
  }

  setAddOnPrice(addOn: AddOn, value: string): void {
    this.addOnSelection[addOn.id] = { ...this.addOnSelection[addOn.id], unitPrice: Number(value) || 0 };
  }

  /**
   * Default selling price of an add-on in the line's currency: the tour
   * operator's pricelist price of its billing product (or that product's own
   * price), else the add-on's selling price converted from the base currency.
   */
  private addOnPrice(addOn: AddOn): number {
    if (addOn.billingProductId) {
      return resolveUnitPrice({
        productId: addOn.billingProductId,
        tourOperatorId: this.data.pricingTourOperatorId ?? this.data.tourOperatorId,
        date: this.form.get('date')!.value,
        currencyName: this.data.currencyName,
        baseCurrency: this.companySettings.baseCurrency,
        pricelists: this.pricelists,
        products: this.allProducts,
        currencies: this.currencies,
      });
    }
    return convertFromBase(
      addOn.sellingPrice ?? 0,
      this.data.currencyName,
      this.companySettings.baseCurrency,
      this.currencies,
    );
  }

  /** Quantity of a switched-on add-on with the pax currently in the form. */
  addOnQtyNow(addOn: AddOn): number {
    const pax = this.form.getRawValue().pax;
    return addOnQty(addOn, { pax, qty: this.form.get('qty')!.value || 1 }, this.addOnSelection[addOn.id]?.qty);
  }

  /** What the tour operator pays for the add-ons ticked "Charge". */
  get chargedAddOns(): number {
    return Number(
      this.addOns
        .filter((a) => this.addOnSelection[a.id]?.on && this.addOnSelection[a.id]?.charged)
        .reduce((sum, a) => sum + (this.addOnSelection[a.id].unitPrice || 0) * this.addOnQtyNow(a), 0)
        .toFixed(2),
    );
  }

  get lineTotalWithAddOns(): number {
    return Number(((this.form.get('totalPrice')!.value || 0) + this.chargedAddOns).toFixed(2));
  }

  setAddOnQty(addOn: AddOn, value: string): void {
    this.addOnSelection[addOn.id] = { ...this.addOnSelection[addOn.id], qty: Number(value) || 0 };
  }

  onCancel(): void {
    this.dialogRef.close();
  }
}
