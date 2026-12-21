// src/app/features/sales-orders/sales-order-edit/sales-order-edit.ts
import { Component, HostListener, OnDestroy, OnInit, inject } from '@angular/core';
import {
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { BehaviorSubject, Observable, Subject, firstValueFrom, map, shareReplay } from 'rxjs';
import { first, takeUntil } from 'rxjs/operators';
import { Guest } from '../../../guests/models/guest.model';
import { Partner, PartnerType } from '../../../partners/models/partner.model';
import { PartnerService } from '../../../partners/services/partner.service';
import { SALES_ORDER_STATUS_LABELS, SalesOrder, SalesOrderCategory, SalesOrderStatus } from '../../models/sales-order.model';
import { PaymentService } from '../../../payments/services/payment.service';
import { summarizePayments } from '../../../payments/utils/payment-check.util';
import {
  DownPaymentDialogComponent,
  DownPaymentDialogData,
} from '../../components/down-payment-dialog/down-payment-dialog';
import { SalesOrderService } from '../../services/sales-order.service';
import { NotificationService } from '../../../../core/services/notification.service';
import { CurrencyName } from '../../../../core/models/currency.model';
import { CompanySettingsService } from '../../../../core/services/company-settings.service';
import { BatchWriteOp } from '../../../../core/services/base.service';
import { AuthService } from '../../../../core/auth/auth.service';
import { SalesRepDirectoryService, isSalesRep } from '../../../sales-reps/services/sales-rep.services';
import { SalesOrderPaymentsComponent } from '../../../payments/sales-order-payments/sales-order-payments';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HasAccessDirective } from '../../../../shared/directives/has-access.directive';
import { Timestamp } from '@angular/fire/firestore';
import { HasUnsavedChanges } from '../../../../core/guards/unsaved-changes.guard';

// Material Imports
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatRadioModule } from '@angular/material/radio';
import { MatDividerModule } from '@angular/material/divider';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';

// Shared Components
import { CommonModule } from '@angular/common';

// --- IMPORT NEW UTILS AND INTERFACE ---
import { GuestForm } from '../../../guests/guest.form.model';
import {
  createGuestForm,
  getGuestFormPatchValue,
  prepareGuestPayload,
} from '../../../guests/guest-form.utils';
import { GuestFormComponent } from '../../../guests/guest-form/guest-form';
import { GuestPickerComponent } from '../../../guests/guest-picker/guest-picker';
import { GuestService } from '@features/guests/services/guest.service';

// --- Reservations ---
import {
  Reservation,
  ReservationStatus,
  ReservationType,
  RESERVATION_TYPE_LABELS,
} from '../../../reservations/models/reservation.model';
import {
  ReservationSaveOutcome,
  ReservationService,
} from '../../../reservations/services/reservation.service';
import { isBillable, withPendingChange } from '../../../reservations/utils/reservation-change.util';
import { ReservationTableComponent } from '../../../reservations/reservation-table/reservation-table';
import {
  ReservationDialogComponent,
  ReservationDialogData,
} from '../../../reservations/reservation-dialog/reservation-dialog';

// Form Interface
export interface SalesOrderForm {
  guestMode: FormControl<'existing' | 'new'>;
  guestId: FormControl<string | null>;

  // --- REPLACED individual fields with a nested FormGroup ---
  newGuestForm: FormGroup<GuestForm>;

  // Denormalized fields for the Sales Order itself
  guestName: FormControl<string | null>;
  tourOperatorId: FormControl<string | null>;
  tourOperatorName: FormControl<string | null>;
  guestArrivalDate: FormControl<Date | null>;
  guestDepartureDate: FormControl<Date | null>;
  guestArrivalLocation: FormControl<string | null>;
  guestDepartureLocation: FormControl<string | null>;
  fileRef: FormControl<string | null>;

  // Order Totals
  currencyName: FormControl<CurrencyName | null>;
  totalPrice: FormControl<number | null>;
  remarks: FormControl<string | null>;
}

@Component({
  selector: 'app-sales-order-edit',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
    MatSelectModule,
    MatDatepickerModule,
    MatRadioModule,
    MatDividerModule,
    MatDialogModule,
    GuestFormComponent,
    GuestPickerComponent,
    ReservationTableComponent,
    MatTooltipModule,
    HasAccessDirective,
    SalesOrderPaymentsComponent,
    MatProgressBarModule,
  ],
  templateUrl: './sales-order-edit.html',
  styleUrl: './sales-order-edit.scss',
})
export class SalesOrderEditComponent implements OnInit, OnDestroy, HasUnsavedChanges {
  private fb = inject(FormBuilder);
  private salesOrderService = inject(SalesOrderService);
  private partnerService = inject(PartnerService);
  private guestService = inject(GuestService);
  private reservationService = inject(ReservationService);
  private dialog = inject(MatDialog);
  private notificationService = inject(NotificationService);
  private companySettings = inject(CompanySettingsService);
  private authService = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private paymentService = inject(PaymentService);

  readonly statusLabels = SALES_ORDER_STATUS_LABELS;

  salesOrderForm!: FormGroup; // Use base FormGroup
  isEditMode = false;
  private soId: string | null = null;

  // Data Observables
  /** Partners of type SALES_REP: the partner of sales-rep bookings. */
  private salesRepPartners$: Observable<Partner[]>;
  tourOperators$: Observable<Partner[]>;
  hotels$: Observable<Partner[]>; // <-- ADDED

  // Enums for template
  currencies = Object.values(CurrencyName);

  // UI state
  showGuestInfo = true;

  // --- Order lifecycle ---
  order: SalesOrder | null = null; // as last loaded (edit mode)
  private hasLocalReservationChanges = false;
  busy = false;
  /** Edit mode: the order and its reservations are still loading (the form is inert meanwhile, so nothing typed gets overwritten). */
  loading = false;

  // --- Reservations ---
  reservations: Reservation[] = [];
  // Reservations as last loaded from Firestore (confirmed values), by id.
  private originalReservations = new Map<string, Reservation>();
  private cancelledReservationIds = new Set<string>();
  ReservationType = ReservationType;
  readonly reservationTypeButtons: { type: ReservationType; label: string }[] = [
    { type: ReservationType.ARRIVAL, label: RESERVATION_TYPE_LABELS[ReservationType.ARRIVAL] },
    { type: ReservationType.DEPARTURE, label: RESERVATION_TYPE_LABELS[ReservationType.DEPARTURE] },
    { type: ReservationType.INTER, label: RESERVATION_TYPE_LABELS[ReservationType.INTER] },
    { type: ReservationType.SHUTTLE, label: RESERVATION_TYPE_LABELS[ReservationType.SHUTTLE] },
    { type: ReservationType.EXCURSION, label: RESERVATION_TYPE_LABELS[ReservationType.EXCURSION] },
    {
      type: ReservationType.ACCOMMODATION,
      label: RESERVATION_TYPE_LABELS[ReservationType.ACCOMMODATION],
    },
  ];

  private _onDestroy = new Subject<void>();

  // --- Category and sales rep ---
  // A subject, so the "Paid by" list updates once a loaded order turns out to be a sales-rep booking.
  private category$ = new BehaviorSubject<SalesOrderCategory>(SalesOrderCategory.RESERVATIONS);
  get category(): SalesOrderCategory {
    return this.category$.value;
  }
  set category(c: SalesOrderCategory) {
    this.category$.next(c);
  }
  readonly SalesOrderCategory = SalesOrderCategory;
  salesReps$ = inject(SalesRepDirectoryService).salesReps$;
  salesRepUserId: string | null = null;

  get isSalesRepOrder(): boolean {
    return this.category === SalesOrderCategory.SALESREP;
  }

  constructor() {
    // One partners listener for the page, shared by every list below (and the guest form).
    const allPartners$ = this.partnerService.getAll().pipe(shareReplay({ bufferSize: 1, refCount: true }));
    this.salesRepPartners$ = allPartners$.pipe(
      map((partners) =>
        partners
          .filter((p) => p.type === PartnerType.SALES_REP)
          .sort((a, b) => a.name.localeCompare(b.name)),
      ),
    );
    this.tourOperators$ = allPartners$.pipe(
      map((partners) =>
        partners
          .filter((p) => p.type === PartnerType.TOUR_OPERATOR)
          .sort((a, b) => a.name.localeCompare(b.name)),
      ),
    );
    // --- ADDED: hotels$ observable ---
    this.hotels$ = allPartners$.pipe(
      map((partners) =>
        partners
          .filter((p) => p.type === PartnerType.HOTEL)
          .sort((a, b) => a.name.localeCompare(b.name)),
      ),
    );
  }

  async ngOnInit(): Promise<void> {
    this.soId = this.route.snapshot.paramMap.get('id');
    this.isEditMode = !!this.soId;

    // New sales-rep booking: /sales-orders/new?category=SALESREP. A rep books for themselves.
    if (!this.isEditMode && this.route.snapshot.queryParamMap.get('category') === SalesOrderCategory.SALESREP) {
      this.category = SalesOrderCategory.SALESREP;
      const me = this.authService.currentUserProfile;
      if (isSalesRep(me)) this.salesRepUserId = me!.id;
    }

    // --- UPDATED: Form definition ---
    this.salesOrderForm = this.fb.group({
      guestMode: this.fb.control<'existing' | 'new'>('existing', {
        nonNullable: true,
      }),
      guestId: this.fb.control<string | null>(null),

      // --- ADDED: Nested GuestForm ---
      newGuestForm: createGuestForm(this.fb),

      // Denormalized Guest Details (for the SO payload)
      guestName: this.fb.control<string | null>(null),
      tourOperatorId: this.fb.control<string | null>(null),
      tourOperatorName: this.fb.control<string | null>({
        value: null,
        disabled: true,
      }),
      guestArrivalDate: this.fb.control<Date | null>(null),
      guestDepartureDate: this.fb.control<Date | null>(null),
      guestArrivalLocation: this.fb.control<string | null>(null),
      guestDepartureLocation: this.fb.control<string | null>(null),
      fileRef: this.fb.control<string | null>(null),

      // Totals
      currencyName: this.fb.control<CurrencyName | null>(null, Validators.required),
      // Derived from the sum of reservation totals; display-only.
      totalPrice: this.fb.control<number | null>({ value: 0, disabled: true }),
      remarks: this.fb.control<string | null>(null),
    });

    this.setupFormListeners();

    if (this.isEditMode && this.soId) {
      this.loadSalesOrderData(this.soId);
    } else {
      // Set validators for create mode
      this.updateGuestValidators('existing');
    }
  }

  ngOnDestroy() {
    this._onDestroy.next();
    this._onDestroy.complete();
  }

  // --- HELPER to get typed controls ---
  get soFormControls() {
    return this.salesOrderForm.controls as unknown as {
      [K in keyof SalesOrderForm]: SalesOrderForm[K];
    };
  }

  private setupFormListeners(): void {
    // --- 1. Handle Guest Mode Toggle ---
    this.soFormControls.guestMode.valueChanges
      .pipe(takeUntil(this._onDestroy))
      .subscribe((mode) => {
        this.updateGuestValidators(mode);
      });

    // --- 2. Handle Existing Guest Selection ---
    this.soFormControls.guestId.valueChanges
      .pipe(takeUntil(this._onDestroy))
      .subscribe(async (guestId) => {
        if (this.soFormControls.guestMode.value === 'existing' && guestId) {
          // Only the picked guest is read (the picker searches; nothing loads every guest).
          const [selectedGuest, hotels] = await Promise.all([
            firstValueFrom(this.guestService.get(guestId)).catch(() => null),
            firstValueFrom(this.hotels$),
          ]);

          if (selectedGuest) {
            // Patch the main SO form's denormalized fields
            this.salesOrderForm.patchValue({
              guestName: selectedGuest.name,
              tourOperatorId: selectedGuest.tourOperatorId,
              tourOperatorName: selectedGuest.tourOperatorName,
              guestArrivalDate: selectedGuest.arrivalDate?.toDate(),
              guestDepartureDate: selectedGuest.departureDate?.toDate(),
              guestArrivalLocation: selectedGuest.arrivalLocation,
              guestDepartureLocation: selectedGuest.departureLocation,
              fileRef: selectedGuest.fileRef,
            });

            // --- ADDED: Patch the disabled newGuestForm for visual display ---
            const guestFormData = getGuestFormPatchValue(selectedGuest, hotels);
            this.soFormControls.newGuestForm.patchValue(guestFormData);
          }
        } else {
          // Clear fields if no guest is selected
          this.salesOrderForm.patchValue({
            guestName: null,
            tourOperatorId: null,
            tourOperatorName: null,
            guestArrivalDate: null,
            guestDepartureDate: null,
            guestArrivalLocation: null,
            guestDepartureLocation: null,
            fileRef: null,
          });
          this.soFormControls.newGuestForm.reset();
        }
      });

    // --- 3. Handle Tour Operator Selection (for new guest) ---
    // This is now handled *inside* the GuestFormComponent
  }

  private updateGuestValidators(mode: 'existing' | 'new'): void {
    const guestIdCtrl = this.soFormControls.guestId;
    const newGuestFormCtrl = this.soFormControls.newGuestForm;

    if (mode === 'existing') {
      guestIdCtrl.setValidators(Validators.required);
      newGuestFormCtrl.disable();
      newGuestFormCtrl.controls.name.clearValidators();
      newGuestFormCtrl.controls.tourOperatorId.clearValidators();
    } else {
      // 'new'
      guestIdCtrl.clearValidators();
      newGuestFormCtrl.enable();
      newGuestFormCtrl.controls.name.setValidators(Validators.required);
      newGuestFormCtrl.controls.tourOperatorId.setValidators(Validators.required);
    }
    guestIdCtrl.updateValueAndValidity({ emitEvent: false });
    newGuestFormCtrl.controls.name.updateValueAndValidity({ emitEvent: false });
    newGuestFormCtrl.controls.tourOperatorId.updateValueAndValidity({ emitEvent: false });
  }

  private async loadSalesOrderData(id: string): Promise<void> {
    this.loading = true;
    try {
      await this.fillFromSalesOrder(id);
    } finally {
      this.loading = false;
    }
  }

  private async fillFromSalesOrder(id: string): Promise<void> {
    const [soData, hotels] = await Promise.all([
      firstValueFrom(this.salesOrderService.get(id)),
      firstValueFrom(this.hotels$),
    ]);

    if (soData) {
      this.order = soData;
      this.category = soData.category ?? SalesOrderCategory.RESERVATIONS;
      this.salesRepUserId = soData.salesRepUserId ?? null;
      const formData: any = {
        ...soData,
        guestMode: soData.guestId ? 'existing' : 'new',
        guestArrivalDate: soData.guestArrivalDate ? soData.guestArrivalDate.toDate() : null,
        guestDepartureDate: soData.guestDepartureDate ? soData.guestDepartureDate.toDate() : null,
      };

      if (soData.guestId) {
        const guestData = await firstValueFrom(this.guestService.get(soData.guestId));
        if (guestData) {
          // --- UPDATED: Patch the nested form ---
          const guestFormData = getGuestFormPatchValue(guestData, hotels);
          this.soFormControls.newGuestForm.patchValue(guestFormData);
        }
        this.updateGuestValidators('existing');
      } else {
        // SO was created with a new guest, so we populate the newGuestForm
        // with the denormalized data from the SO itself.
        const guestFormData = getGuestFormPatchValue(soData as any, hotels);
        this.soFormControls.newGuestForm.patchValue(guestFormData);
        this.updateGuestValidators('new');
      }

      this.salesOrderForm.patchValue(formData);

      // --- Load this order's reservations ---
      const loaded = (await firstValueFrom(this.reservationService.getBySalesOrder(id))) ?? [];
      this.originalReservations = new Map(loaded.map((r) => [r.id, r]));
      // Show proposed values for pending updates; the table flags them.
      this.reservations = loaded.map((r) => ({
        ...withPendingChange(r),
        status: r.status,
        pendingChange: r.pendingChange,
      }));
      this.recomputeOrderTotal();
      this.hasLocalReservationChanges = false;
      this.salesOrderForm.markAsPristine();
      if (this.isLocked) this.salesOrderForm.disable({ emitEvent: false });
    } else {
      this.notificationService.showError('Sales Order not found!');
      this.router.navigate(['/sales-orders']);
    }
  }

  // --- Reservations ---

  reservationsByType(type: ReservationType): Reservation[] {
    return this.reservations.filter((r) => r.type === type);
  }

  /** Pulls guest/tour-operator/currency context from either the existing or new-guest path. */
  private getGuestContext() {
    const fv = this.salesOrderForm.getRawValue();
    const ng = this.soFormControls.newGuestForm.getRawValue() as any;
    const isExisting = fv.guestMode === 'existing';
    return {
      guestId: isExisting ? (fv.guestId ?? null) : null,
      guestName: isExisting ? (fv.guestName ?? null) : (ng.name ?? null),
      tourOperatorId: isExisting ? (fv.tourOperatorId ?? null) : (ng.tourOperatorId ?? null),
      currencyName: fv.currencyName as CurrencyName | null,
      arrivalDate: (isExisting ? fv.guestArrivalDate : ng.arrivalDate) as Date | null,
      departureDate: (isExisting ? fv.guestDepartureDate : ng.departureDate) as Date | null,
    };
  }

  get canAddReservations(): boolean {
    const ctx = this.getGuestContext();
    return !!ctx.currencyName;
  }

  async openReservationDialog(type: ReservationType, existing?: Reservation): Promise<void> {
    if (this.loading) return;
    const ctx = this.getGuestContext();
    const hotels = (await firstValueFrom(this.hotels$)) ?? [];
    const defaultDate =
      type === ReservationType.DEPARTURE ? ctx.departureDate : ctx.arrivalDate;

    const dialogData: ReservationDialogData = {
      type,
      tourOperatorId: ctx.tourOperatorId,
      currencyName: (ctx.currencyName ?? this.companySettings.baseCurrency) as CurrencyName,
      guestId: ctx.guestId,
      guestName: ctx.guestName,
      defaultDate: defaultDate ?? null,
      hotels,
      reservation: existing ?? null,
      // Sales-rep bookings use the company's sales-rep pricelist.
      pricingTourOperatorId: this.isSalesRepOrder
        ? ((await firstValueFrom(this.companySettings.company$))?.salesReps?.pricingTourOperatorId ?? null)
        : null,
    };

    const ref = this.dialog.open(ReservationDialogComponent, {
      width: '700px',
      maxHeight: '90vh',
      data: dialogData,
    });

    ref
      .afterClosed()
      .pipe(first())
      .subscribe((dialogResult: Reservation | undefined) => {
        if (!dialogResult) return;
        // Status and pending change are decided on save, not in the dialog.
        const result: Reservation = existing
          ? { ...dialogResult, status: existing.status, pendingChange: existing.pendingChange }
          : dialogResult;
        if (existing) {
          const idx = this.reservations.indexOf(existing);
          if (idx > -1) this.reservations[idx] = result;
          else this.reservations.push(result);
        } else {
          this.reservations.push(result);
        }
        this.reservations = [...this.reservations];
        this.hasLocalReservationChanges = true;
        this.recomputeOrderTotal();
      });
  }

  // --- Order lifecycle: finalize, reopen, cancel ---

  /** Finalized or cancelled orders (or ones being cancelled) are read-only. */
  /** Reservations that count (not cancelled), for the summary panel. */
  get activeReservationCount(): number {
    return this.reservations.filter((r) => r.status !== ReservationStatus.CANCELLED).length;
  }

  get reservationSummary(): { label: string; count: number }[] {
    return this.reservationTypeButtons
      .map((b) => ({
        label: b.label,
        count: this.reservations.filter((r) => r.type === b.type && r.status !== ReservationStatus.CANCELLED).length,
      }))
      .filter((s) => s.count > 0);
  }

  get isLocked(): boolean {
    const o = this.order;
    return (
      !!o &&
      (o.status === SalesOrderStatus.FINALIZED ||
        o.status === SalesOrderStatus.CANCELLED ||
        !!o.cancellation)
    );
  }

  get hasUnsavedChanges(): boolean {
    if (this.leaving) return false;
    return !!this.salesOrderForm?.dirty || this.hasLocalReservationChanges;
  }

  /** Set once the changes are saved (or knowingly dropped), so leaving the page doesn't ask. */
  private leaving = false;

  /** Reload or closing the tab with unsaved changes: the browser asks (in-app links: unsavedChangesGuard). */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges) event.preventDefault();
  }

  get statusLabel(): string | null {
    const o = this.order;
    if (!o) return null;
    if (o.cancellation && o.status !== SalesOrderStatus.CANCELLED) {
      return 'Cancellation pending: some reservation cancellations wait for confirmation';
    }
    if (o.status === SalesOrderStatus.FINALIZED) {
      const by = o.finalizedByName ? ` by ${o.finalizedByName}` : '';
      const sent = o.groupInvoiceId
        ? ' Invoiced on a grouped invoice (Accounting › Grouped invoices).'
        : o.invoiceSentAt
        ? ` Invoice sent on ${o.invoiceSentAt.toDate().toLocaleDateString()}${o.invoiceSentByName ? ` by ${o.invoiceSentByName}` : ''}.`
        : ' Invoice not sent yet.';
      return `Finalized${by}: ready for invoicing.${sent} Reopen it to make changes.`;
    }
    if (o.status === SalesOrderStatus.CANCELLED) return 'Cancelled';
    return null;
  }

  /** Why Finalize is not possible right now, or null when it is. */
  get finalizeProblem(): string | null {
    if (!this.order) return 'Save the order first';
    if (this.hasUnsavedChanges) return 'Save your changes first';
    return this.salesOrderService.finalizeProblem(
      this.order,
      Array.from(this.originalReservations.values()),
    );
  }

  async finalizeOrder(): Promise<void> {
    if (!this.order || this.finalizeProblem) return;
    if (!confirm('Finalize this sales order? It becomes read-only and ready for invoicing.')) return;
    await this.runLifecycle(async () => {
      await this.salesOrderService.finalize(this.order!);
      this.notificationService.showSuccess('Sales order finalized.');
    });
  }

  /** Why Semi-finalize (or changing the down payment) is not possible right now, or null when it is. */
  get semiFinalizeProblem(): string | null {
    if (!this.order) return 'Save the order first';
    if (this.hasUnsavedChanges) return 'Save your changes first';
    if (this.activeReservationCount === 0) return 'The order has no reservations';
    if (!(this.order.totalPrice > 0)) return 'The order total is 0';
    return null;
  }

  /** Asks the down payment, then semi-finalizes the order (or changes its down payment). */
  async semiFinalizeOrder(): Promise<void> {
    const order = this.order;
    if (!order || this.semiFinalizeProblem) return;
    const [payments, rate] = await Promise.all([
      firstValueFrom(this.paymentService.getBySalesOrder(order.id)),
      this.paymentService.rateFor(order.currencyName).catch(() => 1),
    ]);
    const data: DownPaymentDialogData = {
      currencyName: order.currencyName,
      orderTotal: order.totalPrice,
      paid: summarizePayments(order, payments, rate).paid,
      amount: order.downPayment?.amount ?? null,
      dueDate: order.downPayment?.dueDate?.toDate() ?? null,
      changing: order.status === SalesOrderStatus.SEMI_FINALIZED,
    };
    const result = await firstValueFrom(
      this.dialog.open(DownPaymentDialogComponent, { data, width: '520px' }).afterClosed(),
    );
    if (!result) return;
    await this.runLifecycle(async () => {
      await this.salesOrderService.semiFinalize(order, result.amount, result.dueDate);
      this.notificationService.showSuccess(
        data.changing ? 'Down payment updated.' : 'Sales order semi-finalized: waiting for the down payment.',
      );
    });
  }

  async backToDraft(): Promise<void> {
    if (!this.order) return;
    if (!confirm('Put this sales order back to draft? The down payment asked is kept for later.')) return;
    await this.runLifecycle(async () => {
      await this.salesOrderService.backToDraft(this.order!);
      this.notificationService.showSuccess('Sales order back to draft.');
    });
  }

  async reopenOrder(): Promise<void> {
    if (!this.order) return;
    if (!confirm('Reopen this sales order so it can be changed again?')) return;
    await this.runLifecycle(async () => {
      await this.salesOrderService.reopen(this.order!);
      this.notificationService.showSuccess('Sales order reopened.');
    });
  }

  async cancelOrder(): Promise<void> {
    if (!this.order) return;
    if (this.hasUnsavedChanges && !confirm('Your unsaved changes will be lost. Continue?')) return;
    if (!confirm('Cancel this sales order and all its reservations?')) return;
    await this.runLifecycle(async () => {
      const result = await this.salesOrderService.cancelSalesOrder(this.order!);
      this.notificationService.showSuccess(
        result.orderCancelled
          ? 'Sales order cancelled.'
          : `Cancellation requested: ${result.pending} reservation cancellation(s) wait for confirmation.`,
      );
    });
  }

  /** Runs a status change, then reloads the page so the form reflects the new state. */
  private async runLifecycle(work: () => Promise<void>): Promise<void> {
    this.busy = true;
    try {
      await work();
      this.leaving = true; // the reload below must not ask about changes
      const id = this.order!.id;
      await this.router.navigateByUrl('/sales-orders', { skipLocationChange: true });
      await this.router.navigate(['/sales-orders', 'edit', id]);
    } catch (error: any) {
      console.error('Sales order status change failed:', error);
      this.notificationService.showError(error?.message || 'The change failed.');
    } finally {
      this.busy = false;
    }
  }

  /**
   * Unsaved reservations are simply dropped. Saved ones are never deleted:
   * they are cancelled on save (or a cancellation is requested if late).
   */
  removeReservation(reservation: Reservation): void {
    if (reservation.id) {
      this.cancelledReservationIds.add(reservation.id);
    }
    this.hasLocalReservationChanges = true;
    this.reservations = this.reservations.filter((r) => r !== reservation);
    this.recomputeOrderTotal();
  }

  private recomputeOrderTotal(): void {
    const total = this.reservations
      .filter(isBillable)
      .reduce((sum, r) => sum + (r.totalPrice || 0), 0);
    this.soFormControls.totalPrice.setValue(Number(total.toFixed(2)), { emitEvent: false });
  }

  async onSubmit(): Promise<void> {
    if (this.salesOrderForm.invalid) {
      this.notificationService.showError('Please fill in all required fields.');
      return;
    }

    if (this.isLocked) {
      this.notificationService.showError('This sales order is finalized or cancelled and cannot be changed.');
      return;
    }

    const formValue = this.salesOrderForm.getRawValue();
    let guestIdToSave: string | undefined = formValue.guestId || undefined;
    let newGuestPayload: Partial<Guest> | null = null;
    // Guest, sales order and reservations are written in one batch: all or nothing.
    const ops: BatchWriteOp[] = [];

    try {
      // --- Step 1: Create new guest if needed ---
      if (formValue.guestMode === 'new') {
        // --- UPDATED: Use the nested form value ---
        const newGuestFormValue = this.soFormControls.newGuestForm.getRawValue();

        if (!newGuestFormValue.name || !newGuestFormValue.tourOperatorId) {
          this.notificationService.showError('New Guest Name and Tour Operator are required.');
          return;
        }

        // --- UPDATED: Use utility to prepare payload ---
        newGuestPayload = prepareGuestPayload(newGuestFormValue);

        const guestOp = this.guestService.createOp(newGuestPayload as Guest);
        ops.push(guestOp);
        guestIdToSave = guestOp.ref.id;
      }

      // --- Step 2: Build Sales Order Payload ---
      const soPayload: Partial<SalesOrder> = {
        currencyName: formValue.currencyName!,
        totalPrice: formValue.totalPrice!,
        remarks: formValue.remarks ?? null,
      };

      // --- UPDATED: Populate guest info from the correct source ---
      if (formValue.guestMode === 'new' && newGuestPayload) {
        soPayload.guestId = guestIdToSave ?? null;
        soPayload.guestName = newGuestPayload.name ?? null;
        soPayload.tourOperatorId = newGuestPayload.tourOperatorId ?? null;
        soPayload.tourOperatorName = newGuestPayload.tourOperatorName ?? null;
        soPayload.guestArrivalDate = newGuestPayload.arrivalDate ?? null;
        soPayload.guestDepartureDate = newGuestPayload.departureDate ?? null;
        soPayload.guestArrivalLocation = newGuestPayload.arrivalLocation ?? null;
        soPayload.guestDepartureLocation = newGuestPayload.departureLocation ?? null;
        soPayload.fileRef = newGuestPayload.fileRef ?? null;
      } else {
        // Mode is 'existing', use the top-level denormalized fields
        soPayload.guestId = formValue.guestId ?? null;
        soPayload.guestName = formValue.guestName ?? null;
        soPayload.tourOperatorId = formValue.tourOperatorId ?? null;
        soPayload.tourOperatorName = formValue.tourOperatorName ?? null;
        soPayload.guestArrivalDate = formValue.guestArrivalDate
          ? Timestamp.fromDate(formValue.guestArrivalDate)
          : null;
        soPayload.guestDepartureDate = formValue.guestDepartureDate
          ? Timestamp.fromDate(formValue.guestDepartureDate)
          : null;
        soPayload.guestArrivalLocation = formValue.guestArrivalLocation ?? null;
        soPayload.guestDepartureLocation = formValue.guestDepartureLocation ?? null;
        soPayload.fileRef = formValue.fileRef ?? null;
      }

      // Total is derived from reservations (disabled control; included via getRawValue).
      soPayload.totalPrice = formValue.totalPrice ?? 0;

      // The partner is not chosen: the guest's tour operator, or the sales-rep partner.
      const partner = await this.resolvePartner(soPayload);
      if (!partner) {
        this.notificationService.showError(
          this.isSalesRepOrder
            ? 'No sales-rep partner exists: add a partner of type Sales rep first.'
            : "The guest's tour operator is required.",
        );
        return;
      }
      soPayload.partnerId = partner.id;
      soPayload.partnerName = partner.name;

      // Sales-rep bookings record who sold them.
      if (this.isSalesRepOrder) {
        if (!this.salesRepUserId) {
          this.notificationService.showError('Choose the sales rep of this booking.');
          return;
        }
        const reps = await firstValueFrom(this.salesReps$);
        const rep = reps.find((r) => r.id === this.salesRepUserId);
        soPayload.salesRepUserId = this.salesRepUserId;
        soPayload.salesRepName = rep?.displayName ?? null;
      }

      // --- Step 3: Sales Order (new ones get their id now, so reservations can point to it) ---
      let salesOrderId: string;
      if (this.isEditMode && this.soId) {
        ops.push(this.salesOrderService.updateOp(this.soId, soPayload));
        salesOrderId = this.soId;
      } else {
        soPayload.status = SalesOrderStatus.DRAFT;
        soPayload.category = this.category;
        soPayload.orderNumber = -1; // Placeholder for cloud function
        const soOp = this.salesOrderService.createOp(soPayload);
        ops.push(soOp);
        salesOrderId = soOp.ref.id;
      }

      // --- Step 4: Reservations of this sales order ---
      const reservationWrites = await this.prepareReservationWrites(salesOrderId, soPayload);
      ops.push(...reservationWrites.ops);
      const pendingCount = reservationWrites.pendingCount;

      // --- Step 5: Write everything at once ---
      await this.salesOrderService.commitBatch(ops);
      this.cancelledReservationIds.clear();
      this.leaving = true; // saved: navigating away is fine

      const saved = this.isEditMode
        ? 'Sales Order updated successfully!'
        : 'Sales Order created successfully!';
      this.notificationService.showSuccess(
        pendingCount > 0
          ? `${saved} ${pendingCount} reservation change(s) are waiting for confirmation.`
          : saved,
      );
      if (this.isSalesRepOrder) {
        // Sales reps usually take the payment right after booking: reopen the saved order.
        await this.router.navigateByUrl('/sales-reps', { skipLocationChange: true });
        await this.router.navigate(['/sales-orders', 'edit', salesOrderId]);
      } else {
        this.router.navigate(['/sales-orders']);
      }
    } catch (error: any) {
      console.error('Error saving sales order:', error);
      this.notificationService.showError(error.message || 'Failed to save sales order.');
    }
  }

  /**
   * The order's partner: the guest's tour operator for reservation bookings,
   * the sales-rep partner for sales-rep bookings (the one already on the order
   * if it is still a sales-rep partner, else the first one).
   */
  private async resolvePartner(
    soPayload: Partial<SalesOrder>,
  ): Promise<{ id: string; name: string } | null> {
    if (this.isSalesRepOrder) {
      const partners = (await firstValueFrom(this.salesRepPartners$)) ?? [];
      const p = partners.find((x) => x.id === this.order?.partnerId) ?? partners[0];
      return p ? { id: p.id, name: p.name } : null;
    }
    const id = soPayload.tourOperatorId;
    if (!id) return null;
    let name = soPayload.tourOperatorName ?? null;
    if (!name) {
      const ops = (await firstValueFrom(this.tourOperators$)) ?? [];
      name = ops.find((p) => p.id === id)?.name ?? null;
    }
    return { id, name: name ?? '' };
  }

  /**
   * The writes for the in-memory reservations and the removed ones (cancelled,
   * never deleted). Late changes become pending requests instead of being
   * applied. Nothing is written here; onSubmit commits everything in one batch.
   */
  private async prepareReservationWrites(
    salesOrderId: string,
    soPayload: Partial<SalesOrder>,
  ): Promise<{ ops: BatchWriteOp[]; pendingCount: number }> {
    const outcomes: ReservationSaveOutcome[] = [];
    const ops: BatchWriteOp[] = [];

    for (const reservation of this.reservations) {
      if (reservation.status === ReservationStatus.CANCELLED) continue;
      // Re-stamp with the latest order context in case guest/currency changed.
      const stamped: Reservation = {
        ...reservation,
        salesOrderId,
        guestId: soPayload.guestId ?? null,
        guestName: soPayload.guestName ?? null,
        tourOperatorId: soPayload.tourOperatorId ?? null,
        currencyName: (soPayload.currencyName ?? reservation.currencyName) as CurrencyName,
      };

      const original = reservation.id
        ? (this.originalReservations.get(reservation.id) ?? null)
        : null;
      const prepared = await this.reservationService.prepareSave(original, stamped);
      outcomes.push(prepared.outcome);
      ops.push(...prepared.ops);
    }

    for (const cancelledId of this.cancelledReservationIds) {
      const original = this.originalReservations.get(cancelledId);
      if (original) {
        const prepared = await this.reservationService.prepareCancel(original);
        outcomes.push(prepared.outcome);
        ops.push(...prepared.ops);
      }
    }

    return { ops, pendingCount: outcomes.filter((o) => o === 'PENDING').length };
  }
}
