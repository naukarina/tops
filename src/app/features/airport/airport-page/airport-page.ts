import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { Timestamp } from '@angular/fire/firestore';
import { BehaviorSubject, combineLatest, firstValueFrom } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { AuthService } from '../../../core/auth/auth.service';
import { PermissionService } from '../../../core/auth/permission.service';
import { NotificationService } from '../../../core/services/notification.service';
import { BatchWriteOp } from '../../../core/services/base.service';
import { Payment } from '../../payments/models/payment.model';
import { PaymentService } from '../../payments/services/payment.service';
import { Product } from '../../products/models/product.model';
import { ProductService } from '../../products/services/product.service';
import {
  AirportRecord,
  AirportState,
  RESERVATION_TYPE_CATEGORIES,
  Reservation,
  ReservationStatus,
  ReservationType,
} from '../../reservations/models/reservation.model';
import { ReservationService } from '../../reservations/services/reservation.service';
import { addOnsLabel } from '../../add-ons/utils/add-on.util';
import { plannedByLabel } from '../../reservations/utils/reservation-fulfillment.util';
import { UpgradeDialogComponent, UpgradeDialogData, UpgradeDialogResult } from '../upgrade-dialog/upgrade-dialog';

/** Feature key: 'readonly' to view, 'user' to record met / no-show / upgrades. */
export const AIRPORT_FEATURE = 'airport';

export type AirportKind = 'arrivals' | 'departures';

export interface AirportRow {
  reservation: Reservation;
  time: string | null; // flight time
  pickupTime: string | null; // departures: hotel pickup
  plannedBy: string;
  driver: string | null;
  vehicle: string | null;
  state: AirportState | null;
  repName: string | null; // arrivals: welcome rep
}

export function dayParam(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Arrivals and departures of a day at the airport: who is met, who is a no-show, upgrades on the spot. */
@Component({
  selector: 'app-airport-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatDatepickerModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatTooltipModule,
    ListPageComponent,
  ],
  templateUrl: './airport-page.html',
  styleUrls: ['./airport-page.scss'],
})
export class AirportPageComponent {
  private reservationService = inject(ReservationService);
  private paymentService = inject(PaymentService);
  private productService = inject(ProductService);
  private authService = inject(AuthService);
  private notificationService = inject(NotificationService);
  private dialog = inject(MatDialog);
  private router = inject(Router);

  date = new Date();
  private date$ = new BehaviorSubject<Date>(this.date);
  kind: AirportKind = 'arrivals';
  private kind$ = new BehaviorSubject<AirportKind>(this.kind);
  search = '';
  private search$ = new BehaviorSubject<string>('');
  busy = new Set<string>();
  canAct = false;

  vm$ = combineLatest([
    this.date$.pipe(switchMap((d) => this.reservationService.getByDateRange(d, d))),
    this.kind$,
    this.search$,
  ]).pipe(
    map(([reservations, kind, search]) => {
      const type = kind === 'arrivals' ? ReservationType.ARRIVAL : ReservationType.DEPARTURE;
      const all = reservations
        .filter((r) => r.type === type && r.status !== ReservationStatus.CANCELLED)
        .map((r) => this.toRow(r))
        .sort((a, b) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99'));
      const q = search.trim().toLowerCase();
      const rows = q
        ? all.filter((row) =>
            [row.reservation.guestName, row.reservation.flightNumber, row.reservation.fromLocation, row.reservation.toLocation, row.driver]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(q),
          )
        : all;
      const flights = new Set(all.map((r) => r.reservation.flightNumber).filter(Boolean)).size;
      return {
        rows,
        counts: {
          total: all.length,
          pax: all.reduce((s, r) => s + (r.reservation.pax?.total ?? 0), 0),
          flights,
          done: all.filter((r) => r.state === 'MET' || r.state === 'CHECKED_IN').length,
          noShow: all.filter((r) => r.state === 'NO_SHOW').length,
          open: all.filter((r) => !r.state).length,
        },
      };
    }),
  );

  private products: Product[] = [];

  constructor() {
    inject(PermissionService)
      .hasAccess(AIRPORT_FEATURE, 'user')
      .subscribe((ok) => (this.canAct = ok));
    firstValueFrom(this.productService.getAll()).then((p) => (this.products = p ?? []));
  }

  get doneState(): AirportState {
    return this.kind === 'arrivals' ? 'MET' : 'CHECKED_IN';
  }

  setDate(d: Date | null): void {
    if (!d) return;
    this.date = d;
    this.date$.next(d);
  }

  shift(days: number): void {
    this.setDate(addDays(this.date, days));
  }

  setKind(kind: AirportKind): void {
    this.kind = kind;
    this.kind$.next(kind);
  }

  onSearch(value: string): void {
    this.search$.next(value);
  }

  readonly addOnsLabel = addOnsLabel;

  stateLabel(state: AirportState | null): string {
    switch (state) {
      case 'MET':
        return 'Met';
      case 'CHECKED_IN':
        return 'Checked in';
      case 'NO_SHOW':
        return 'No-show';
      default:
        return 'Expected';
    }
  }

  /** Met / checked in / no-show; null undoes. A no-show also sets the reservation status. */
  async setState(row: AirportRow, state: AirportState | null): Promise<void> {
    const r = row.reservation;
    if (state === 'NO_SHOW' && !confirm(`Record ${r.guestName ?? 'this guest'} as a no-show?`)) return;
    const me = this.authService.currentUserProfile;
    const airport: AirportRecord = {
      ...this.record(r),
      state,
      at: state ? Timestamp.now() : null,
      by: state ? (me?.id ?? null) : null,
      byName: state ? (me?.displayName ?? null) : null,
    };
    const data: Record<string, unknown> = { airport };
    if (state === 'NO_SHOW') data['status'] = ReservationStatus.NO_SHOW;
    else if (r.status === ReservationStatus.NO_SHOW) data['status'] = ReservationStatus.CONFIRMED;
    await this.run(r.id, () => this.reservationService.patchMany([{ id: r.id, data }]));
  }

  async setRemarks(row: AirportRow, remarks: string): Promise<void> {
    const r = row.reservation;
    await this.run(r.id, () =>
      this.reservationService.patchMany([{ id: r.id, data: { airport: { ...this.record(r), remarks: remarks.trim() || null } } }]),
    );
  }

  /** Records an upgrade (and the guest's payment for it, in the same batch). */
  async upgrade(row: AirportRow): Promise<void> {
    const r = row.reservation;
    const categories = RESERVATION_TYPE_CATEGORIES[r.type] ?? [];
    const data: UpgradeDialogData = {
      reservation: r,
      products: this.products
        .filter((p) => categories.includes(p.productCategory) && p.id !== r.productId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
    const result: UpgradeDialogResult | undefined = await firstValueFrom(
      this.dialog.open(UpgradeDialogComponent, { data }).afterClosed(),
    );
    if (!result) return;
    const me = this.authService.currentUserProfile;

    await this.run(r.id, async () => {
      const ops: BatchWriteOp[] = [
        this.reservationService.updateOp(r.id, {
          airport: {
            ...this.record(r),
            upgrade: {
              productId: result.product?.id ?? null,
              productName: result.productName,
              extraPrice: result.extraPrice,
              currencyName: result.currencyName,
              paidOnSite: !!result.payment,
              remarks: result.remarks,
              at: Timestamp.now(),
              byName: me?.displayName ?? null,
            },
          },
        }),
      ];
      if (result.payment && result.extraPrice > 0) {
        const rate = await this.paymentService.rateFor(result.currencyName);
        ops.push(
          this.paymentService.createOp({
            salesOrderId: r.salesOrderId,
            orderNumber: null,
            guestName: r.guestName,
            method: result.payment.method,
            currencyName: result.currencyName,
            amount: result.extraPrice,
            exchangeRate: rate,
            amountBase: round2(result.extraPrice * rate),
            batchNumber: result.payment.batchNumber,
            paidAt: Timestamp.now(),
            remarks: `Airport upgrade: ${result.productName}`,
            collectedBy: me?.id ?? null,
            collectedByName: me?.displayName ?? null,
            remittanceId: null,
          } as Partial<Payment>),
        );
      }
      await this.reservationService.commitBatch(ops);
    });
  }

  async removeUpgrade(row: AirportRow): Promise<void> {
    if (!confirm('Remove the recorded upgrade? A payment taken for it stays on the sales order.')) return;
    const r = row.reservation;
    await this.run(r.id, () =>
      this.reservationService.patchMany([{ id: r.id, data: { airport: { ...this.record(r), upgrade: null } } }]),
    );
  }

  /** Printable airport sheet or name boards for the shown rows. */
  print(mode: 'sheet' | 'boards'): void {
    const url = this.router.serializeUrl(
      this.router.createUrlTree(['/airport', 'print'], {
        queryParams: { date: dayParam(this.date), kind: this.kind, mode },
      }),
    );
    window.open(url, '_blank');
  }

  private record(r: Reservation): AirportRecord {
    return r.airport ?? { state: null, at: null, by: null, byName: null, remarks: null, upgrade: null };
  }

  private toRow(r: Reservation): AirportRow {
    return {
      reservation: r,
      time: r.flightTime || null,
      pickupTime: r.fulfillment?.plannedPickupTime || r.pickupTime || null,
      plannedBy: plannedByLabel(r),
      driver: r.fulfillment?.driverName ?? null,
      vehicle: r.fulfillment?.vehicleName ?? null,
      state: r.airport?.state ?? null,
      repName: r.meeting?.salesRepName ?? null,
    };
  }

  private async run(id: string, work: () => Promise<void>): Promise<void> {
    this.busy.add(id);
    try {
      await work();
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'Saving failed.');
    } finally {
      this.busy.delete(id);
    }
  }
}
