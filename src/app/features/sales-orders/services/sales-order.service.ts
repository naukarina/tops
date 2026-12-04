import { Injectable, inject } from '@angular/core';
import { Timestamp, collectionData, query, where } from '@angular/fire/firestore';
import { Observable, firstValueFrom } from 'rxjs';
import { filter, switchMap, take } from 'rxjs/operators';

import { SalesOrder, SalesOrderStatus } from '../models/sales-order.model';
import { BaseService, BatchWriteOp } from '../../../core/services/base.service';
import { Reservation, ReservationStatus } from '../../reservations/models/reservation.model';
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

  /** Sales-rep bookings of one rep (equality filters only: no composite index needed). */
  getBySalesRep(salesRepUserId: string): Observable<SalesOrder[]> {
    return this.authService.userProfileState$.pipe(
      filter((profile) => !!profile?.companyId),
      take(1),
      switchMap((profile) => {
        const q = query(
          this.collection,
          where('companyId', '==', profile!.companyId),
          where('salesRepUserId', '==', salesRepUserId),
        );
        return collectionData(q, { idField: 'id' }) as Observable<SalesOrder[]>;
      }),
    );
  }

  /**
   * Why the order cannot be finalized, or null when it can. Finalizing locks
   * the order for invoicing, so every reservation must be settled first.
   */
  finalizeProblem(order: SalesOrder, reservations: Reservation[]): string | null {
    if (order.status === SalesOrderStatus.FINALIZED) return 'Already finalized';
    if (order.status === SalesOrderStatus.CANCELLED || order.cancellation) {
      return 'The order is cancelled';
    }
    const active = reservations.filter((r) => r.status !== ReservationStatus.CANCELLED);
    if (active.length === 0) return 'The order has no reservations';
    if (active.some((r) => r.status === ReservationStatus.REQUESTED)) {
      return 'Some reservations are still waiting for confirmation';
    }
    if (reservations.some((r) => r.pendingChange?.status === 'PENDING')) {
      return 'Some reservation changes are still waiting for confirmation';
    }
    return null;
  }

  /** DRAFT → FINALIZED: the order is complete and ready for invoicing. */
  async finalize(order: SalesOrder): Promise<void> {
    const reservations = await firstValueFrom(this.reservationService.getBySalesOrder(order.id));
    const problem = this.finalizeProblem(order, reservations);
    if (problem) throw new Error(problem);

    const profile = this.authService.currentUserProfile!;
    await this.commitBatch([
      this.updateOp(order.id, {
        status: SalesOrderStatus.FINALIZED,
        finalizedAt: Timestamp.now(),
        finalizedBy: profile.id,
        finalizedByName: profile.displayName,
      }),
    ]);
  }

  /**
   * FINALIZED → DRAFT so it can be changed again.
   * TODO: refuse once an invoice exists; corrections then go through a credit note.
   */
  async reopen(order: SalesOrder): Promise<void> {
    if (order.status !== SalesOrderStatus.FINALIZED) throw new Error('Only finalized orders can be reopened');
    if (order.groupInvoiceId) {
      throw new Error('The order is on a grouped invoice. Remove it from the draft (or cancel the invoice) first.');
    }
    await this.commitBatch([
      this.updateOp(order.id, {
        status: SalesOrderStatus.DRAFT,
        finalizedAt: null,
        finalizedBy: null,
        finalizedByName: null,
        invoiceSentAt: null,
        invoiceSentByName: null,
      }),
    ]);
  }

  /** Records (or, with sent = false, clears) that the invoice of a finalized order was sent. */
  async setInvoiceSent(order: SalesOrder, sent: boolean): Promise<void> {
    if (order.status !== SalesOrderStatus.FINALIZED) throw new Error('Only finalized orders are invoiced.');
    if (order.groupInvoiceId) throw new Error('The order is invoiced on a grouped invoice: mark that one as sent.');
    const profile = this.authService.currentUserProfile!;
    await this.commitBatch([
      this.updateOp(order.id, {
        invoiceSentAt: sent ? Timestamp.now() : null,
        invoiceSentByName: sent ? profile.displayName : null,
      }),
    ]);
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
    // TODO: once invoicing exists, a finalized and invoiced order is cancelled with a credit note.

    const profile = this.authService.currentUserProfile;
    if (!profile) throw new Error('User not logged in or profile not loaded');

    // The cancellation request and every reservation cancellation are written in one batch.
    const ops: BatchWriteOp[] = [];
    if (!order.cancellation) {
      ops.push(
        this.updateOp(order.id, {
          cancellation: {
            requestedAt: Timestamp.now(),
            requestedBy: profile.id,
            requestedByName: profile.displayName,
            completedAt: null,
          },
        }),
      );
    }

    const reservations = await firstValueFrom(this.reservationService.getBySalesOrder(order.id));
    const outcomes: ReservationSaveOutcome[] = [];
    for (const reservation of reservations) {
      if (reservation.status === ReservationStatus.CANCELLED) continue;
      const prepared = await this.reservationService.prepareCancel(reservation);
      outcomes.push(prepared.outcome);
      ops.push(...prepared.ops);
    }
    await this.commitBatch(ops);

    const orderCancelled = await this.reservationService.completeOrderCancellationIfDone(order.id);
    return {
      cancelled: outcomes.filter((o) => o === 'APPLIED').length,
      pending: outcomes.filter((o) => o === 'PENDING').length,
      orderCancelled,
    };
  }
}
