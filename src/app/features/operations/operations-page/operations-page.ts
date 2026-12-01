import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { BehaviorSubject, Observable, combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { HasAccessDirective } from '../../../shared/directives/has-access.directive';
import { NotificationService } from '../../../core/services/notification.service';
import {
  ActiveDispatchAction,
  ExtensionService,
} from '../../../core/extension-points/extension.service';
import {
  FulfillmentMode,
  RESERVATION_STATUS_LABELS,
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationStatus,
  ReservationType,
} from '../../reservations/models/reservation.model';
import { ReservationService } from '../../reservations/services/reservation.service';
import { hasPendingChange, serviceStart } from '../../reservations/utils/reservation-change.util';
import {
  dispatchProblem,
  fulfillmentMode,
  plannedByLabel,
  reassignProblem,
} from '../../reservations/utils/reservation-fulfillment.util';

/** Feature key for routing, menu and permissions ('readonly' to view, 'user' to act). */
export const OPERATIONS_FEATURE = 'operations';

type PlannerFilter = 'ALL' | FulfillmentMode;

interface RowAction {
  action: ActiveDispatchAction;
  eligible: boolean;
  reason: string | null;
}

export interface OperationsRow {
  reservation: Reservation;
  start: Date | null;
  time: string | null;
  typeLabel: string;
  statusLabel: string;
  plannedBy: string;
  mode: FulfillmentMode;
  cancelled: boolean;
  pending: boolean;
  // Why "Plan ourselves" is not possible, or null when it is.
  selfProblem: string | null;
  extensionActions: RowAction[];
}

interface Filters {
  types: ReservationType[];
  planner: PlannerFilter;
  search: string;
  hideCancelled: boolean;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

@Component({
  selector: 'app-operations-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTableModule,
    MatTooltipModule,
    ListPageComponent,
    HasAccessDirective,
  ],
  templateUrl: './operations-page.html',
  styleUrls: ['./operations-page.scss'],
})
export class OperationsPageComponent {
  private reservationService = inject(ReservationService);
  private extensionService = inject(ExtensionService);
  private notificationService = inject(NotificationService);

  readonly feature = OPERATIONS_FEATURE;
  readonly columns = [
    'select',
    'date',
    'type',
    'guest',
    'service',
    'flight',
    'pax',
    'status',
    'plannedBy',
    'actions',
  ];
  readonly typeOptions = [
    ReservationType.ARRIVAL,
    ReservationType.DEPARTURE,
    ReservationType.INTER,
    ReservationType.SHUTTLE,
    ReservationType.EXCURSION,
  ].map((type) => ({ value: type, label: RESERVATION_TYPE_LABELS[type] }));
  readonly plannerOptions: { value: PlannerFilter; label: string }[] = [
    { value: 'ALL', label: 'All' },
    { value: FulfillmentMode.UNASSIGNED, label: 'Not assigned' },
    { value: FulfillmentMode.SELF, label: 'Own planning' },
    { value: FulfillmentMode.SUPPLIER, label: 'Supplier' },
  ];

  // --- Filters (date range is queried, the rest is filtered in the browser) ---
  fromDate: Date = new Date();
  toDate: Date = addDays(new Date(), 2);
  private range$ = new BehaviorSubject<{ from: Date; to: Date }>({
    from: this.fromDate,
    to: this.toDate,
  });

  filters: Filters = { types: [], planner: 'ALL', search: '', hideCancelled: true };
  private filters$ = new BehaviorSubject<Filters>(this.filters);

  // --- Selection and progress ---
  selected = new Set<string>();
  busy = new Set<string>();
  bulkRunning = false;

  private allRows$: Observable<OperationsRow[]> = combineLatest([
    this.range$.pipe(switchMap(({ from, to }) => this.reservationService.getByDateRange(from, to))),
    this.extensionService.dispatchActions$,
  ]).pipe(
    switchMap(async ([reservations, actions]) =>
      (await Promise.all(reservations.map((r) => this.toRow(r, actions)))).sort(
        (a, b) => (a.start?.getTime() ?? Infinity) - (b.start?.getTime() ?? Infinity),
      ),
    ),
  );

  rows$: Observable<OperationsRow[]> = combineLatest([this.allRows$, this.filters$]).pipe(
    map(([rows, filters]) => {
      const visible = rows.filter((row) => this.matches(row, filters));
      // Drop selections that are no longer visible.
      const ids = new Set(visible.map((r) => r.reservation.id));
      for (const id of [...this.selected]) if (!ids.has(id)) this.selected.delete(id);
      return visible;
    }),
  );

  /** One bulk button per extension action, e.g. "Send selected to ATS". */
  bulkActions$ = this.extensionService.dispatchActions$;

  // --- Filters ---

  onRangeChange(): void {
    if (!this.fromDate || !this.toDate) return;
    if (this.toDate < this.fromDate) this.toDate = this.fromDate;
    this.selected.clear();
    this.range$.next({ from: this.fromDate, to: this.toDate });
  }

  shiftRange(days: number): void {
    this.fromDate = addDays(this.fromDate, days);
    this.toDate = addDays(this.toDate, days);
    this.onRangeChange();
  }

  onFiltersChange(): void {
    this.filters$.next({ ...this.filters });
  }

  // --- Selection ---

  isSelected(row: OperationsRow): boolean {
    return this.selected.has(row.reservation.id);
  }

  toggle(row: OperationsRow): void {
    const id = row.reservation.id;
    if (this.selected.has(id)) this.selected.delete(id);
    else this.selected.add(id);
  }

  allSelected(rows: OperationsRow[]): boolean {
    return rows.length > 0 && rows.every((r) => this.selected.has(r.reservation.id));
  }

  someSelected(rows: OperationsRow[]): boolean {
    return rows.some((r) => this.selected.has(r.reservation.id)) && !this.allSelected(rows);
  }

  toggleAll(rows: OperationsRow[]): void {
    if (this.allSelected(rows)) this.selected.clear();
    else rows.forEach((r) => this.selected.add(r.reservation.id));
  }

  selectedRows(rows: OperationsRow[]): OperationsRow[] {
    return rows.filter((r) => this.selected.has(r.reservation.id));
  }

  eligibleCount(rows: OperationsRow[], key: string): number {
    return this.selectedRows(rows).filter((r) => this.rowAction(r, key)?.eligible).length;
  }

  selfEligibleCount(rows: OperationsRow[]): number {
    return this.selectedRows(rows).filter((r) => !r.selfProblem).length;
  }

  rowAction(row: OperationsRow, key: string): RowAction | undefined {
    return row.extensionActions.find((a) => a.action.key === key);
  }

  // --- Single-row actions ---

  async planOurselves(row: OperationsRow): Promise<void> {
    await this.runOne(row, async () => {
      await this.reservationService.assignFulfillment(row.reservation, FulfillmentMode.SELF);
      return 'Sent to own planning.';
    });
  }

  async unassign(row: OperationsRow): Promise<void> {
    await this.runOne(row, async () => {
      await this.reservationService.assignFulfillment(row.reservation, FulfillmentMode.UNASSIGNED);
      return 'Planner removed.';
    });
  }

  async runExtension(row: OperationsRow, rowAction: RowAction): Promise<void> {
    await this.runOne(row, () =>
      rowAction.action.handler.run(row.reservation, rowAction.action.config),
    );
  }

  // --- Bulk actions: eligible selected rows only, one after the other ---

  async bulkExtension(rows: OperationsRow[], action: ActiveDispatchAction): Promise<void> {
    const targets = this.selectedRows(rows).filter((r) => this.rowAction(r, action.key)?.eligible);
    await this.runBulk(targets, action.handler.label, (row) =>
      action.handler.run(row.reservation, action.config),
    );
  }

  async bulkPlanOurselves(rows: OperationsRow[]): Promise<void> {
    const targets = this.selectedRows(rows).filter((r) => !r.selfProblem);
    await this.runBulk(targets, 'Plan ourselves', (row) =>
      this.reservationService.assignFulfillment(row.reservation, FulfillmentMode.SELF),
    );
  }

  private async runOne(row: OperationsRow, work: () => Promise<string>): Promise<void> {
    const id = row.reservation.id;
    this.busy.add(id);
    try {
      this.notificationService.showSuccess(await work());
    } catch (error: any) {
      console.error('Operations action failed:', error);
      this.notificationService.showError(error?.message || 'The action failed.');
    } finally {
      this.busy.delete(id);
    }
  }

  private async runBulk(
    targets: OperationsRow[],
    label: string,
    work: (row: OperationsRow) => Promise<unknown>,
  ): Promise<void> {
    if (targets.length === 0) {
      this.notificationService.showError(`None of the selected reservations can use "${label}".`);
      return;
    }
    if (!confirm(`${label}: ${targets.length} reservation(s)?`)) return;

    this.bulkRunning = true;
    let done = 0;
    const failed: string[] = [];
    for (const row of targets) {
      const id = row.reservation.id;
      this.busy.add(id);
      try {
        await work(row);
        done++;
        this.selected.delete(id);
      } catch (error: any) {
        failed.push(`${row.reservation.guestName ?? id}: ${error?.message ?? error}`);
      } finally {
        this.busy.delete(id);
      }
    }
    this.bulkRunning = false;

    if (failed.length === 0) {
      this.notificationService.showSuccess(`${label}: ${done} reservation(s) done.`);
    } else {
      console.error(`${label} failures:`, failed);
      this.notificationService.showError(
        `${label}: ${done} done, ${failed.length} failed (first: ${failed[0]}).`,
      );
    }
  }

  // --- Rows ---

  private matches(row: OperationsRow, f: Filters): boolean {
    if (f.hideCancelled && row.cancelled) return false;
    if (f.types.length > 0 && !f.types.includes(row.reservation.type)) return false;
    if (f.planner !== 'ALL' && row.mode !== f.planner) return false;
    const search = f.search.trim().toLowerCase();
    if (search) {
      const r = row.reservation;
      const haystack = [r.guestName, r.productName, r.fromLocation, r.toLocation, r.flightNumber, row.plannedBy]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  }

  private async toRow(r: Reservation, actions: ActiveDispatchAction[]): Promise<OperationsRow> {
    const mode = fulfillmentMode(r);
    const cancelled = r.status === ReservationStatus.CANCELLED;
    const selfProblem = cancelled
      ? 'Reservation is cancelled'
      : mode === FulfillmentMode.SELF
        ? 'Already in own planning'
        : (dispatchProblem(r) ?? reassignProblem(r));

    const extensionActions = await Promise.all(
      actions.map(async (action) => {
        try {
          const { eligible, reason } = await action.handler.eligibility(r, action.config);
          return { action, eligible, reason };
        } catch (error: any) {
          return { action, eligible: false, reason: error?.message ?? 'Unavailable' };
        }
      }),
    );

    return {
      reservation: r,
      start: serviceStart(r),
      time: r.pickupTime || r.flightTime || null,
      typeLabel: RESERVATION_TYPE_LABELS[r.type] ?? r.type,
      statusLabel: RESERVATION_STATUS_LABELS[r.status ?? ReservationStatus.CONFIRMED],
      plannedBy: plannedByLabel(r),
      mode,
      cancelled,
      pending: hasPendingChange(r),
      selfProblem,
      extensionActions,
    };
  }
}
