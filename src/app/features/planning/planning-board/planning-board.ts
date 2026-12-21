import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { BehaviorSubject, Observable, combineLatest, firstValueFrom, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';

import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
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
import { addOnsLabel } from '../../add-ons/utils/add-on.util';
import { hasPendingChange, serviceStart } from '../../reservations/utils/reservation-change.util';
import { dispatchProblem, needsDispatch } from '../../reservations/utils/reservation-fulfillment.util';
import { PartnerService } from '../../partners/services/partner.service';
import { ProductService } from '../../products/services/product.service';
import { ReservationType } from '../../reservations/models/reservation.model';
import {
  PlanningContext,
  PlanningGroup,
  TripSuggestion,
  buildGroups,
  buildPlanningContext,
  dropoffRegion,
  minutesOf,
  pickupRegion,
  planningTime,
  suggestTrips,
} from '../utils/planning-groups.util';
import { SuggestDialogComponent, SuggestDialogData } from './suggest-dialog';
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

export interface UnassignedRow {
  reservation: Reservation;
  problem: string | null; // why it cannot be planned yet, e.g. flight time missing
}

export interface PlanningFilters {
  types: ReservationType[];
  from: string | null; // 'HH:mm', planning time from
  to: string | null; // 'HH:mm', planning time to
  region: string | null; // pickup or drop-off region
  search: string;
}

export interface BoardVm {
  toPlan: Reservation[]; // all of the day
  toPlanFiltered: Reservation[]; // what the filters show
  groups: PlanningGroup[]; // toPlanFiltered, grouped
  trips: TripView[];
  unassigned: UnassignedRow[]; // not assigned to anyone yet (Dispatch), on this day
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
    MatSelectModule,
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
  private partnerService = inject(PartnerService);
  private productService = inject(ProductService);
  private notificationService = inject(NotificationService);
  private dialog = inject(MatDialog);

  readonly feature = PLANNING_FEATURE;
  readonly toPlanId = TO_PLAN;
  readonly paxLabel = paxLabel;
  readonly addOnsLabel = addOnsLabel;
  readonly TripStatus = TripStatus;

  date = new Date();
  private date$ = new BehaviorSubject<Date>(this.date);

  selected = new Set<string>();
  busy = false;
  canPlan = false; // 'user' on planning: drag and drop, edit trips

  vehicles: Vehicle[] = [];
  drivers: Driver[] = [];
  guides: Guide[] = [];

  /** Set when a query is refused (e.g. Firestore rules without the trips collection). */
  loadError: string | null = null;

  // --- Groups, filters, suggestions ---

  /** Hotel regions and product details; loaded once. */
  private ctx$ = new BehaviorSubject<PlanningContext>(buildPlanningContext([], []));
  readonly typeOptions = [
    ReservationType.ARRIVAL,
    ReservationType.DEPARTURE,
    ReservationType.INTER,
    ReservationType.SHUTTLE,
    ReservationType.EXCURSION,
  ].map((value) => ({ value, label: RESERVATION_TYPE_LABELS[value] }));
  regionOptions: string[] = [];

  filters: PlanningFilters = { types: [], from: null, to: null, region: null, search: '' };
  private filters$ = new BehaviorSubject<PlanningFilters>(this.filters);
  collapsed = new Set<string>(); // collapsed group keys
  seatsPerTrip = 14; // default: largest active vehicle, see loadResources

  vm$ = combineLatest([this.date$, this.ctx$, this.filters$]).pipe(
    switchMap(([date, ctx, filters]) => {
      this.loadError = null;
      // One refused query must not blank the whole board.
      const safe = <T>(source$: Observable<T[]>, what: string) =>
        source$.pipe(
          catchError((error) => {
            console.error(`Planning: loading ${what} failed`, error);
            this.loadError =
              error?.code === 'permission-denied'
                ? `No permission to read ${what}. The Firestore rules must allow this collection (see firestore.rules).`
                : `Loading ${what} failed: ${error?.message ?? error}`;
            return of([] as T[]);
          }),
        );
      return combineLatest([
        safe(this.reservationService.getByDateRange(date, date), 'reservations'),
        safe(this.tripService.getByDate(date), 'trips'),
      ]).pipe(map(([reservations, trips]) => this.buildVm(reservations, trips, ctx, filters)));
    }),
  );

  onFiltersChange(): void {
    this.filters$.next({ ...this.filters });
  }

  clearFilters(): void {
    this.filters = { types: [], from: null, to: null, region: null, search: '' };
    this.onFiltersChange();
  }

  get hasFilters(): boolean {
    const f = this.filters;
    return f.types.length > 0 || !!f.from || !!f.to || !!f.region || !!f.search.trim();
  }

  toggleGroup(key: string): void {
    if (this.collapsed.has(key)) this.collapsed.delete(key);
    else this.collapsed.add(key);
  }

  groupSelected(g: PlanningGroup): boolean {
    return g.reservations.every((r) => this.selected.has(r.id));
  }

  groupPartlySelected(g: PlanningGroup): boolean {
    return g.reservations.some((r) => this.selected.has(r.id)) && !this.groupSelected(g);
  }

  toggleGroupSelection(g: PlanningGroup): void {
    const all = this.groupSelected(g);
    g.reservations.forEach((r) => (all ? this.selected.delete(r.id) : this.selected.add(r.id)));
  }

  /** Proposes trips for the reservations currently shown in "To plan", for review. */
  async suggest(vm: BoardVm): Promise<void> {
    const suggestions = suggestTrips(vm.toPlanFiltered, this.ctx$.value, this.seatsPerTrip);
    if (suggestions.length === 0) {
      this.notificationService.showError('Nothing to suggest: "To plan" is empty for these filters.');
      return;
    }
    const data: SuggestDialogData = { suggestions, seatsPerTrip: this.seatsPerTrip };
    const accepted: TripSuggestion[] | undefined = await firstValueFrom(
      this.dialog.open(SuggestDialogComponent, { data, width: '760px', maxHeight: '90vh' }).afterClosed(),
    );
    if (!accepted?.length) return;
    await this.run(async () => {
      await this.tripService.createTrips(
        dayKey(this.date),
        accepted.map((s) => ({ name: s.name, startTime: s.startTime, reservations: s.reservations })),
      );
      this.selected.clear();
      return `${accepted.length} trip(s) created. Assign drivers and vehicles next.`;
    });
  }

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
    const largest = Math.max(0, ...this.vehicles.map((v) => v.capacity ?? 0));
    if (largest > 0) this.seatsPerTrip = largest;

    // Hotel regions (for grouping) and products (private vs shared).
    const [partners, products] = await Promise.all([
      firstValueFrom(this.partnerService.getAll()),
      firstValueFrom(this.productService.getAll()),
    ]);
    const ctx = buildPlanningContext(partners ?? [], products ?? []);
    this.regionOptions = [...new Set(ctx.hotelRegions.values())].sort();
    this.ctx$.next(ctx);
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
    this.lastClickedId = r.id;
  }

  private lastClickedId: string | null = null;

  /** Click toggles one row; shift-click selects every row between the last click and this one. */
  onRowClick(r: Reservation, event: MouseEvent, vm: BoardVm): void {
    if (event.shiftKey && this.lastClickedId) {
      const flat = this.visibleRows(vm);
      const a = flat.findIndex((x) => x.id === this.lastClickedId);
      const b = flat.findIndex((x) => x.id === r.id);
      if (a >= 0 && b >= 0) {
        const [from, to] = a < b ? [a, b] : [b, a];
        flat.slice(from, to + 1).forEach((x) => this.selected.add(x.id));
        this.lastClickedId = r.id;
        document.getSelection()?.removeAllRanges(); // shift-click also selects page text
        return;
      }
    }
    this.toggle(r);
  }

  /** Rows of "To plan" in display order (collapsed groups excluded). */
  private visibleRows(vm: BoardVm): Reservation[] {
    return vm.groups.filter((g) => !this.collapsed.has(g.key)).flatMap((g) => g.reservations);
  }

  shortType(r: Reservation): string {
    switch (r.type) {
      case ReservationType.ARRIVAL:
        return 'ARR';
      case ReservationType.DEPARTURE:
        return 'DEP';
      case ReservationType.INTER:
        return 'INT';
      case ReservationType.SHUTTLE:
        return 'SHU';
      case ReservationType.EXCURSION:
        return 'EXC';
      default:
        return r.type;
    }
  }

  // --- Trips: collapsed to one line by default ---

  expanded = new Set<string>(); // expanded trip ids

  toggleTrip(id: string): void {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
  }

  expandAll(vm: BoardVm): void {
    vm.trips.forEach((t) => this.expanded.add(t.trip.id));
  }

  collapseAll(): void {
    this.expanded.clear();
  }

  /** Reservations on the trip that need attention (cancelled, moved, no longer in own planning). */
  problemCount(view: TripView): number {
    return view.stops.filter((s) => s.problem).length;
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

    // A collapsed trip shows no rows, so a drop there goes to the end of its pickup order.
    const index = this.expanded.has(view.trip.id) ? event.currentIndex : view.trip.reservationIds.length;

    if (source === TO_PLAN) {
      const ids = this.selected.has(reservationId) ? [...this.selected] : [reservationId];
      const reservations = vm.toPlan.filter((r) => ids.includes(r.id));
      await this.run(async () => {
        await this.tripService.addReservations(view.trip, reservations, vm.all, index);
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
      await this.tripService.moveBetweenTrips(from, view.trip, reservationId, vm.all, index);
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

  // --- Not assigned yet: take them into own planning from here ---

  showUnassigned = true;

  async planOurselves(row: UnassignedRow): Promise<void> {
    await this.run(async () => {
      await this.reservationService.assignFulfillment(row.reservation, FulfillmentMode.SELF);
      return null;
    });
  }

  async planAllOurselves(vm: BoardVm): Promise<void> {
    const rows = vm.unassigned.filter((u) => !u.problem);
    if (rows.length === 0) return;
    if (!confirm(`Take ${rows.length} reservation(s) into own planning?`)) return;
    await this.run(async () => {
      let done = 0;
      for (const row of rows) {
        await this.reservationService.assignFulfillment(row.reservation, FulfillmentMode.SELF);
        done++;
      }
      return `${done} reservation(s) moved to "To plan".`;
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

  private matches(r: Reservation, f: PlanningFilters, ctx: PlanningContext): boolean {
    if (f.types.length > 0 && !f.types.includes(r.type)) return false;
    const m = minutesOf(planningTime(r));
    const from = minutesOf(f.from);
    const to = minutesOf(f.to);
    if (from !== null && (m === null || m < from)) return false;
    if (to !== null && (m === null || m > to)) return false;
    if (f.region && pickupRegion(r, ctx) !== f.region && dropoffRegion(r, ctx) !== f.region) return false;
    const q = f.search.trim().toLowerCase();
    if (q) {
      const text = [r.guestName, r.productName, r.fromLocation, r.toLocation, r.flightNumber]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!text.includes(q)) return false;
    }
    return true;
  }

  private buildVm(
    reservations: Reservation[],
    trips: Trip[],
    ctx: PlanningContext,
    filters: PlanningFilters,
  ): BoardVm {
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

    const toPlanFiltered = toPlan.filter((r) => this.matches(r, filters, ctx));

    return {
      toPlan,
      toPlanFiltered,
      groups: buildGroups(toPlanFiltered, ctx),
      trips: views,
      all: reservations,
      rawTrips: trips,
      // Includes reservations saved before fulfillment existed (no mode at all).
      unassigned: reservations
        .filter((r) => needsDispatch(r) && r.status !== ReservationStatus.CANCELLED)
        .sort(sortByTime)
        .map((r) => ({ reservation: r, problem: dispatchProblem(r) })),
    };
  }
}
