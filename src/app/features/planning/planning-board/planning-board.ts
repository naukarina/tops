import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { BehaviorSubject, combineLatest, firstValueFrom } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { NotificationService } from '../../../core/services/notification.service';
import { PermissionService } from '../../../core/auth/permission.service';
import {
  FulfillmentMode,
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationStatus,
} from '../../reservations/models/reservation.model';
import { ReservationService } from '../../reservations/services/reservation.service';
import { hasPendingChange, serviceStart } from '../../reservations/utils/reservation-change.util';
import { Driver, Guide, TRIP_STATUS_LABELS, Trip, TripStatus, Vehicle } from '../models/planning.model';
import {
  DriverService,
  GuideService,
  TripService,
  VehicleService,
  dayKey,
  tripConflicts,
} from '../services/planning.services';
import { TripDialogComponent, TripDialogData, TripDialogResult } from './trip-dialog';

/** Feature key for routing, menu and permissions ('readonly' to view, 'user' to plan). */
export const PLANNING_FEATURE = 'planning';

/** Drop-list id of the "To plan" column; trip lists use the trip id. */
const TO_PLAN = 'to-plan';

export interface Stop {
  id: string;
  reservation: Reservation | null; // null: no longer on this day (moved or deleted)
  problem: string | null; // shown in red, e.g. cancelled
  pending: boolean;
}

export interface TripView {
  trip: Trip;
  stops: Stop[];
  pax: number;
  overCapacity: boolean;
  editable: boolean; // PLANNED trips only
  conflicts: string[]; // same driver / vehicle / guide on an overlapping trip
  statusLabel: string;
}

export interface BoardVm {
  toPlan: Reservation[];
  trips: TripView[];
  unassignedCount: number; // waiting on Dispatch for this day
  all: Reservation[];
  rawTrips: Trip[];
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function paxLabel(r: Reservation): string {
  return `${r.pax?.adult ?? 0}/${r.pax?.child ?? 0}/${r.pax?.infant ?? 0}`;
}

function paxTotal(r: Reservation): number {
  return r.pax?.total ?? (r.pax?.adult ?? 0) + (r.pax?.child ?? 0) + (r.pax?.infant ?? 0);
}

const STATUS_ORDER: Record<TripStatus, number> = {
  [TripStatus.PLANNED]: 0,
  [TripStatus.DONE]: 1,
  [TripStatus.CANCELLED]: 2,
};

@Component({
  selector: 'app-planning-board',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    DragDropModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDatepickerModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatTooltipModule,
    ListPageComponent,
  ],
  templateUrl: './planning-board.html',
  styleUrls: ['./planning-board.scss'],
})
export class PlanningBoardComponent {
  private reservationService = inject(ReservationService);
  private tripService = inject(TripService);
  private vehicleService = inject(VehicleService);
  private driverService = inject(DriverService);
  private guideService = inject(GuideService);
  private notificationService = inject(NotificationService);
  private dialog = inject(MatDialog);

  readonly feature = PLANNING_FEATURE;
  readonly toPlanId = TO_PLAN;
  readonly paxLabel = paxLabel;
  readonly TripStatus = TripStatus;

  date = new Date();
  private date$ = new BehaviorSubject<Date>(this.date);

  selected = new Set<string>();
  busy = false;
  canPlan = false; // 'user' on planning: drag and drop, edit trips

  vehicles: Vehicle[] = [];
  drivers: Driver[] = [];
  guides: Guide[] = [];

  vm$ = this.date$.pipe(
    switchMap((date) =>
      combineLatest([
        this.reservationService.getByDateRange(date, date),
        this.tripService.getByDate(date),
      ]),
    ),
    map(([reservations, trips]) => this.buildVm(reservations, trips)),
  );

  constructor() {
    inject(PermissionService)
      .hasAccess(PLANNING_FEATURE, 'user')
      .subscribe((allowed) => (this.canPlan = allowed));
    this.loadResources();
  }

  private async loadResources(): Promise<void> {
    const [vehicles, drivers, guides] = await Promise.all([
      firstValueFrom(this.vehicleService.getAll()),
      firstValueFrom(this.driverService.getAll()),
      firstValueFrom(this.guideService.getAll()),
    ]);
    const active = <T extends { isActive: boolean; name: string }>(list: T[] | null) =>
      (list ?? []).filter((x) => x.isActive !== false).sort((a, b) => a.name.localeCompare(b.name));
    this.vehicles = active(vehicles);
    this.drivers = active(drivers);
    this.guides = active(guides);
  }

  // --- Date ---

  setDate(date: Date | null): void {
    if (!date) return;
    this.date = date;
    this.selected.clear();
    this.date$.next(date);
  }

  shiftDate(days: number): void {
    this.setDate(addDays(this.date, days));
  }

  get dateParam(): string {
    const d = this.date;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // --- Display helpers ---

  typeLabel(r: Reservation): string {
    return RESERVATION_TYPE_LABELS[r.type] ?? r.type;
  }

  hasPending(r: Reservation): boolean {
    return hasPendingChange(r);
  }

  timeOf(r: Reservation): string {
    return r.fulfillment?.plannedPickupTime || r.pickupTime || r.flightTime || '—';
  }

  // --- Selection ---

  toggle(r: Reservation): void {
    if (this.selected.has(r.id)) this.selected.delete(r.id);
    else this.selected.add(r.id);
  }

  toggleAll(rows: Reservation[]): void {
    if (rows.every((r) => this.selected.has(r.id))) this.selected.clear();
    else rows.forEach((r) => this.selected.add(r.id));
  }

  selectedPax(vm: BoardVm): number {
    return vm.toPlan.filter((r) => this.selected.has(r.id)).reduce((s, r) => s + paxTotal(r), 0);
  }

  // --- Drag and drop ---

  /** Dropped on a trip: from "To plan" (all selected, if the dragged card is selected), from another trip, or reordered. */
  async dropOnTrip(event: CdkDragDrop<string>, view: TripView, vm: BoardVm): Promise<void> {
    const source = event.previousContainer.data;
    const reservationId = event.item.data as string;

    if (source === TO_PLAN) {
      const ids = this.selected.has(reservationId) ? [...this.selected] : [reservationId];
      const reservations = vm.toPlan.filter((r) => ids.includes(r.id));
      await this.run(async () => {
        await this.tripService.addReservations(view.trip, reservations, vm.all, event.currentIndex);
        ids.forEach((id) => this.selected.delete(id));
        return null;
      });
      return;
    }

    if (source === view.trip.id) {
      if (event.previousIndex === event.currentIndex) return;
      const ids = [...view.trip.reservationIds];
      moveItemInArray(ids, event.previousIndex, event.currentIndex);
      await this.run(() => this.tripService.reorder(view.trip, ids).then(() => null));
      return;
    }

    const from = vm.rawTrips.find((t) => t.id === source);
    if (!from) return;
    await this.run(async () => {
      await this.tripService.moveBetweenTrips(from, view.trip, reservationId, vm.all, event.currentIndex);
      return 'Moved to the other trip.';
    });
  }

  /** Dropped back on "To plan": taken off its trip. */
  async dropToPlan(event: CdkDragDrop<string>, vm: BoardVm): Promise<void> {
    const source = event.previousContainer.data;
    if (source === TO_PLAN) return;
    const from = vm.rawTrips.find((t) => t.id === source);
    if (!from) return;
    await this.run(async () => {
      await this.tripService.removeReservation(from, event.item.data as string, vm.all);
      return 'Removed from the trip.';
    });
  }

  // --- Trips ---

  async newTrip(vm: BoardVm): Promise<void> {
    const result = await this.openTripDialog(null, this.selected.size, vm.rawTrips);
    if (!result) return;
    const selected = vm.toPlan.filter((r) => this.selected.has(r.id));
    await this.run(async () => {
      await this.tripService.createTrip({ ...result, date: dayKey(this.date) }, selected);
      this.selected.clear();
      return selected.length ? `Trip created with ${selected.length} reservation(s).` : 'Trip created.';
    });
  }

  async editTrip(view: TripView, vm: BoardVm): Promise<void> {
    const result = await this.openTripDialog(view.trip, 0, vm.rawTrips);
    if (!result) return;
    await this.run(async () => {
      await this.tripService.updateTrip(view.trip, result);
      return 'Trip updated.';
    });
  }

  async addSelected(view: TripView, vm: BoardVm): Promise<void> {
    const selected = vm.toPlan.filter((r) => this.selected.has(r.id));
    if (selected.length === 0) return;
    await this.run(async () => {
      await this.tripService.addReservations(view.trip, selected, vm.all);
      this.selected.clear();
      return `${selected.length} reservation(s) added.`;
    });
  }

  async removeStop(view: TripView, stop: Stop, vm: BoardVm): Promise<void> {
    await this.run(async () => {
      await this.tripService.removeReservation(view.trip, stop.id, vm.all);
      return 'Removed from the trip.';
    });
  }

  async move(view: TripView, stop: Stop, delta: -1 | 1): Promise<void> {
    await this.run(() => this.tripService.move(view.trip, stop.id, delta).then(() => null));
  }

  async setPickupTime(stop: Stop, time: string): Promise<void> {
    if (!stop.reservation) return;
    await this.run(() => this.tripService.setPickupTime(stop.id, time).then(() => null));
  }

  async markDone(view: TripView, vm: BoardVm): Promise<void> {
    if (!confirm('Mark this trip as done? Its reservations are marked done too.')) return;
    await this.run(async () => {
      await this.tripService.markDone(view.trip, vm.all);
      return 'Trip marked done.';
    });
  }

  async cancelTrip(view: TripView, vm: BoardVm): Promise<void> {
    const n = view.trip.reservationIds.length;
    if (!confirm(`Cancel this trip?${n ? ` Its ${n} reservation(s) go back to "To plan".` : ''}`)) return;
    await this.run(async () => {
      await this.tripService.cancelTrip(view.trip, vm.all);
      return 'Trip cancelled.';
    });
  }

  async reopenTrip(view: TripView, vm: BoardVm): Promise<void> {
    await this.run(async () => {
      await this.tripService.reopen(view.trip, vm.all);
      return 'Trip reopened.';
    });
  }

  async deleteTrip(view: TripView, vm: BoardVm): Promise<void> {
    const n = view.trip.reservationIds.length;
    if (!confirm(n ? `Delete this trip? Its ${n} reservation(s) go back to "To plan".` : 'Delete this trip?')) return;
    await this.run(async () => {
      await this.tripService.deleteTrip(view.trip, vm.all);
      return 'Trip deleted.';
    });
  }

  private async openTripDialog(
    trip: Trip | null,
    selectedCount: number,
    otherTrips: Trip[],
  ): Promise<TripDialogResult | undefined> {
    const data: TripDialogData = {
      trip,
      vehicles: this.vehicles,
      drivers: this.drivers,
      guides: this.guides,
      otherTrips,
      selectedCount,
    };
    return firstValueFrom(this.dialog.open(TripDialogComponent, { data }).afterClosed());
  }

  private async run(work: () => Promise<string | null>): Promise<void> {
    this.busy = true;
    try {
      const message = await work();
      if (message) this.notificationService.showSuccess(message);
    } catch (error: any) {
      console.error('Planning action failed:', error);
      this.notificationService.showError(error?.message || 'The action failed.');
    } finally {
      this.busy = false;
    }
  }

  // --- View model ---

  private buildVm(reservations: Reservation[], trips: Trip[]): BoardVm {
    const byId = new Map(reservations.map((r) => [r.id, r]));
    const sortByTime = (a: Reservation, b: Reservation) =>
      (serviceStart(a)?.getTime() ?? 0) - (serviceStart(b)?.getTime() ?? 0);

    const toPlan = reservations
      .filter(
        (r) =>
          r.fulfillment?.mode === FulfillmentMode.SELF &&
          !r.fulfillment.tripId &&
          r.status !== ReservationStatus.CANCELLED,
      )
      .sort(sortByTime);

    // Drop selections that left "To plan".
    const planIds = new Set(toPlan.map((r) => r.id));
    for (const id of [...this.selected]) if (!planIds.has(id)) this.selected.delete(id);

    const views: TripView[] = trips
      .map((trip) => {
        const status = trip.status ?? TripStatus.PLANNED;
        const stops: Stop[] = trip.reservationIds.map((id) => {
          const r = byId.get(id) ?? null;
          let problem: string | null = null;
          if (!r) problem = 'No longer on this day (date changed or removed)';
          else if (r.status === ReservationStatus.CANCELLED) problem = 'Cancelled: remove it from the trip';
          else if (r.fulfillment?.mode !== FulfillmentMode.SELF) problem = 'No longer in own planning';
          return { id, reservation: r, problem, pending: !!r && hasPendingChange(r) };
        });
        const pax = stops.reduce(
          (s, st) => s + (st.reservation && !st.problem ? paxTotal(st.reservation) : 0),
          0,
        );
        return {
          trip,
          stops,
          pax,
          overCapacity: trip.vehicleCapacity != null && pax > trip.vehicleCapacity,
          editable: status === TripStatus.PLANNED,
          conflicts: status === TripStatus.CANCELLED ? [] : tripConflicts(trip, trips),
          statusLabel: TRIP_STATUS_LABELS[status],
        };
      })
      .sort(
        (a, b) =>
          STATUS_ORDER[a.trip.status ?? TripStatus.PLANNED] - STATUS_ORDER[b.trip.status ?? TripStatus.PLANNED] ||
          (a.trip.startTime ?? '99:99').localeCompare(b.trip.startTime ?? '99:99'),
      );

    return {
      toPlan,
      trips: views,
      all: reservations,
      rawTrips: trips,
      unassignedCount: reservations.filter(
        (r) =>
          (r.fulfillment?.mode ?? FulfillmentMode.UNASSIGNED) === FulfillmentMode.UNASSIGNED &&
          r.status !== ReservationStatus.CANCELLED,
      ).length,
    };
  }
}
