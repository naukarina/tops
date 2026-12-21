import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
  RESERVATION_STATUS_LABELS,
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationChangeType,
  ReservationStatus,
  ReservationType,
} from '../models/reservation.model';
import { hasPendingChange, isBillable } from '../utils/reservation-change.util';
import { plannedByLabel } from '../utils/reservation-fulfillment.util';

const PENDING_LABELS: Record<ReservationChangeType, string> = {
  [ReservationChangeType.CREATE]: 'Awaiting confirmation',
  [ReservationChangeType.UPDATE]: 'Change awaiting confirmation',
  [ReservationChangeType.CANCEL]: 'Cancellation awaiting confirmation',
};

@Component({
  selector: 'app-reservation-table',
  standalone: true,
  imports: [CommonModule, MatTableModule, MatButtonModule, MatIconModule],
  templateUrl: './reservation-table.html',
  styleUrls: ['./reservation-table.scss'],
})
export class ReservationTableComponent {
  @Input({ required: true }) type!: ReservationType;
  @Input() reservations: Reservation[] = [];
  @Input() readonly = false; // hides edit/cancel, e.g. on finalized orders

  @Output() edit = new EventEmitter<Reservation>();
  @Output() remove = new EventEmitter<Reservation>();

  readonly displayedColumns = ['date', 'details', 'status', 'qty', 'price', 'actions'];
  readonly ReservationType = ReservationType;

  get label(): string {
    return RESERVATION_TYPE_LABELS[this.type];
  }

  get subtotal(): number {
    return this.reservations.filter(isBillable).reduce((sum, r) => sum + (r.totalPrice || 0), 0);
  }

  /** Unsaved reservations have no status yet; legacy ones without status count as confirmed. */
  statusLabel(r: Reservation): string {
    if (!r.id) return 'New';
    return RESERVATION_STATUS_LABELS[r.status ?? ReservationStatus.CONFIRMED];
  }

  pendingLabel(r: Reservation): string | null {
    return hasPendingChange(r) ? PENDING_LABELS[r.pendingChange!.type] : null;
  }

  /** Who plans it, for saved reservations. */
  plannedBy(r: Reservation): string | null {
    return r.id ? plannedByLabel(r) : null;
  }

  isCancelled(r: Reservation): boolean {
    return r.status === ReservationStatus.CANCELLED;
  }

  canRemove(r: Reservation): boolean {
    return !this.isCancelled(r) && r.pendingChange?.type !== ReservationChangeType.CANCEL;
  }

  details(r: Reservation): string {
    if (this.type === ReservationType.ACCOMMODATION) {
      return r.hotelName || '—';
    }
    const route = [r.fromLocation, r.toLocation].filter(Boolean).join(' → ');
    return r.productName ? `${r.productName}${route ? ` (${route})` : ''}` : route || '—';
  }

  /** Add-ons for the supplier; not part of the price. */
  addOns(r: Reservation): string {
    return (r.addons ?? [])
      .map((a) => `${a.qty} × ${a.name}${a.charged ? ` (${(a.totalPrice ?? 0).toFixed(2)})` : ''}`)
      .join(', ');
  }

  displayDate(r: Reservation): Date | null {
    if (this.type === ReservationType.ACCOMMODATION) {
      return r.startDate ? r.startDate.toDate() : null;
    }
    return r.date ? r.date.toDate() : null;
  }
}
