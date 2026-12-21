import { Component, inject } from '@angular/core';
import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Timestamp } from '@angular/fire/firestore';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { ReservationAddOn } from '../../add-ons/models/add-on.model';
import { addOnsLabel } from '../../add-ons/utils/add-on.util';

import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { HasAccessDirective } from '../../../shared/directives/has-access.directive';
import { NotificationService } from '../../../core/services/notification.service';
import {
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationChangeStatus,
  ReservationChangeType,
  ReservationEditableField,
  ReservationPax,
} from '../models/reservation.model';
import { ReservationService } from '../services/reservation.service';
import { serviceStart } from '../utils/reservation-change.util';

/** Feature key for routing, menu and permissions ('readonly' to view, 'admin' to decide). */
export const RESERVATION_CHANGES_FEATURE = 'reservation-changes';

const CHANGE_TYPE_LABELS: Record<ReservationChangeType, string> = {
  [ReservationChangeType.CREATE]: 'New reservation',
  [ReservationChangeType.UPDATE]: 'Change',
  [ReservationChangeType.CANCEL]: 'Cancellation',
};

const FIELD_LABELS: Partial<Record<ReservationEditableField, string>> = {
  type: 'Type',
  guestName: 'Guest',
  date: 'Date',
  flightNumber: 'Flight',
  flightTime: 'Flight time',
  pickupTime: 'Pickup time',
  fromLocation: 'From',
  toLocation: 'To',
  productName: 'Product',
  qty: 'Qty',
  pax: 'Pax',
  unitPrice: 'Unit price',
  totalPrice: 'Total',
  currencyName: 'Currency',
  hotelName: 'Hotel',
  startDate: 'Check-in',
  endDate: 'Check-out',
  addons: 'Add-ons',
  remarks: 'Remarks',
};

export interface FieldChange {
  label: string;
  from: string;
  to: string;
}

interface PendingRow {
  reservation: Reservation;
  changeLabel: string;
  typeLabel: string;
  start: Date | null;
  hoursToService: number | null;
  changes: FieldChange[];
}

@Component({
  selector: 'app-reservation-change-list',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    ListPageComponent,
    HasAccessDirective,
  ],
  templateUrl: './reservation-change-list.html',
  styleUrls: ['./reservation-change-list.scss'],
  providers: [DatePipe, DecimalPipe],
})
export class ReservationChangeListComponent {
  private reservationService = inject(ReservationService);
  private notificationService = inject(NotificationService);
  private datePipe = inject(DatePipe);
  private decimalPipe = inject(DecimalPipe);

  readonly feature = RESERVATION_CHANGES_FEATURE;
  readonly ChangeType = ReservationChangeType;

  /** Ids currently being decided, to disable their buttons. */
  busy = new Set<string>();

  // Most urgent first: the earliest service start at the top.
  rows$: Observable<PendingRow[]> = this.reservationService.getPending().pipe(
    map((reservations) =>
      reservations
        .map((r) => this.toRow(r))
        .sort((a, b) => (a.start?.getTime() ?? Infinity) - (b.start?.getTime() ?? Infinity)),
    ),
  );

  async accept(row: PendingRow): Promise<void> {
    await this.decide(row, ReservationChangeStatus.ACCEPTED, null);
  }

  async deny(row: PendingRow): Promise<void> {
    const note = prompt('Reason for denying (shown to the requester):', '');
    if (note === null) return; // dialog cancelled
    await this.decide(row, ReservationChangeStatus.DENIED, note.trim() || null);
  }

  urgencyClass(row: PendingRow): string {
    if (row.hoursToService === null) return '';
    if (row.hoursToService < 0) return 'urgency-past';
    if (row.hoursToService < 24) return 'urgency-high';
    return '';
  }

  urgencyLabel(row: PendingRow): string {
    const h = row.hoursToService;
    if (h === null) return '';
    if (h < 0) return 'Service already started';
    if (h < 48) return `in ${Math.max(1, Math.round(h))}h`;
    return `in ${Math.round(h / 24)} days`;
  }

  private async decide(
    row: PendingRow,
    status: ReservationChangeStatus.ACCEPTED | ReservationChangeStatus.DENIED,
    note: string | null,
  ): Promise<void> {
    const id = row.reservation.id;
    this.busy.add(id);
    try {
      await this.reservationService.decide(row.reservation, status, note);
      this.notificationService.showSuccess(
        status === ReservationChangeStatus.ACCEPTED ? 'Change accepted.' : 'Change denied.',
      );
    } catch (error) {
      console.error('Error deciding reservation change:', error);
      this.notificationService.showError('Failed to save the decision.');
    } finally {
      this.busy.delete(id);
    }
  }

  private toRow(r: Reservation): PendingRow {
    const change = r.pendingChange!;
    // For an update the proposed start counts, as that is what has to be planned.
    const proposed =
      change.type === ReservationChangeType.UPDATE ? { ...r, ...(change.patch ?? {}) } : r;
    const start = serviceStart(proposed);
    return {
      reservation: r,
      changeLabel: CHANGE_TYPE_LABELS[change.type],
      typeLabel: RESERVATION_TYPE_LABELS[proposed.type] ?? proposed.type,
      start,
      hoursToService: start ? (start.getTime() - Date.now()) / 3_600_000 : null,
      changes: change.type === ReservationChangeType.UPDATE ? this.fieldChanges(r) : [],
    };
  }

  private fieldChanges(r: Reservation): FieldChange[] {
    const patch = (r.pendingChange?.patch ?? {}) as Record<string, unknown>;
    return Object.keys(patch)
      .filter((field) => FIELD_LABELS[field as ReservationEditableField])
      .map((field) => ({
        label: FIELD_LABELS[field as ReservationEditableField]!,
        from: this.format((r as unknown as Record<string, unknown>)[field]),
        to: this.format(patch[field]),
      }));
  }

  private format(value: unknown): string {
    if (value === null || value === undefined || value === '') return '—';
    if (value instanceof Timestamp) return this.datePipe.transform(value.toDate(), 'dd MMM yyyy') ?? '';
    if (Array.isArray(value)) return addOnsLabel(value as ReservationAddOn[]) || '—';
    if (typeof value === 'number') return this.decimalPipe.transform(value, '1.0-2') ?? String(value);
    if (typeof value === 'object' && 'adult' in (value as object)) {
      const pax = value as ReservationPax;
      return `${pax.adult ?? 0} A / ${pax.child ?? 0} C / ${pax.infant ?? 0} I`;
    }
    return String(value);
  }
}
