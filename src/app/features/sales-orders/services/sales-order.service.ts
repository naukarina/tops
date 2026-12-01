import { Injectable, inject } from '@angular/core';
import { Timestamp } from '@angular/fire/firestore';
import { firstValueFrom } from 'rxjs';

import { SalesOrder, SalesOrderStatus } from '../models/sales-order.model';
import { BaseService } from '../../../core/services/base.service';
import { ReservationStatus } from '../../reservations/models/reservation.model';
import {
  ReservationSaveOutcome,
  ReservationService,
} from '../../reservations/services/reservation.service';

export interface SalesOrderCancelResult {
  cancelled: number; // reservations cancelled right away
  pending: number; // late cancellations waiting for the supplier's confirmation
  orderCancelled: boolean; // the order itself is CANCELLED now
}

@Injectable({
  providedIn: 'root',
})
export class SalesOrderService extends BaseService<SalesOrder> {
  private reservationService = inject(ReservationService);

  constructor() {
    super('sales-orders');
  }

  /**
   * Cancels the order and all its reservations; nothing is deleted.
   * Reservations follow the normal rules: inside the late-change window a
   * cancellation becomes a pending request, and the order turns CANCELLED
   * only once all of them are cancelled.
   */
  async cancelSalesOrder(order: SalesOrder): Promise<SalesOrderCancelResult> {
    if (order.status === SalesOrderStatus.CANCELLED) {
      return { cancelled: 0, pending: 0, orderCancelled: true };
    }

    const profile = this.authService.currentUserProfile;
    if (!profile) throw new Error('User not logged in or profile not loaded');

    // Record the request first, so accepted late cancellations can finish it later.
    if (!order.cancellation) {
      await this.update(order.id, {
        cancellation: {
          requestedAt: Timestamp.now(),
          requestedBy: profile.id,
          requestedByName: profile.displayName,
          completedAt: null,
        },
      });
    }

    const reservations = await firstValueFrom(this.reservationService.getBySalesOrder(order.id));
    const outcomes: ReservationSaveOutcome[] = [];
    for (const reservation of reservations) {
      if (reservation.status === ReservationStatus.CANCELLED) continue;
      outcomes.push(await this.reservationService.cancelReservation(reservation));
    }

    const orderCancelled = await this.reservationService.completeOrderCancellationIfDone(order.id);
    return {
      cancelled: outcomes.filter((o) => o === 'APPLIED').length,
      pending: outcomes.filter((o) => o === 'PENDING').length,
      orderCancelled,
    };
  }
}
