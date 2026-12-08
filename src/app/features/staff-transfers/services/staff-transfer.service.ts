import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

import { ReservationService, ReservationSaveOutcome } from '../../reservations/services/reservation.service';
import { Reservation, ReservationPurpose } from '../../reservations/models/reservation.model';

/**
 * Staff transfers are reservations with purpose STAFF and no sales order.
 * They go through the normal reservation save, so dispatch, supplier
 * confirmation and planning work as for any other reservation.
 */
@Injectable({ providedIn: 'root' })
export class StaffTransferService {
  private reservations = inject(ReservationService);

  /** Staff transfers with a service date between `from` and `to` (both included). */
  getByDateRange(from: Date, to: Date): Observable<Reservation[]> {
    return this.reservations
      .getByDateRange(from, to)
      .pipe(map((list) => list.filter((r) => r.purpose === ReservationPurpose.STAFF)));
  }

  save(original: Reservation | null, edited: Reservation): Promise<ReservationSaveOutcome> {
    return this.reservations.saveReservation(original, {
      ...edited,
      purpose: ReservationPurpose.STAFF,
      salesOrderId: '',
      guestId: null,
      tourOperatorId: null,
    });
  }

  cancel(reservation: Reservation): Promise<ReservationSaveOutcome> {
    return this.reservations.cancelReservation(reservation);
  }
}
