import { Injectable, inject } from '@angular/core';
import { Timestamp, collectionData, increment, query, where } from '@angular/fire/firestore';
import { Observable, firstValueFrom } from 'rxjs';
import { filter, switchMap, take } from 'rxjs/operators';

import { BaseService, BatchWriteOp } from '../../../core/services/base.service';
import { Payment, PaymentMethod } from '../../payments/models/payment.model';
import { PaymentService } from '../../payments/services/payment.service';
import { Reservation, ReservationStatus } from '../../reservations/models/reservation.model';
import {
  ReservationSaveOutcome,
  ReservationService,
} from '../../reservations/services/reservation.service';
import { SalesOrder, SalesOrderStatus } from '../../sales-orders/models/sales-order.model';
import { CreditNote, CreditNoteLine } from '../models/credit-note.model';

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Reservation id → amount already credited by these credit notes. */
export function creditedPerReservation(notes: CreditNote[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const n of notes) for (const l of n.lines) map.set(l.reservationId, round2((map.get(l.reservationId) ?? 0) + l.amount));
  return map;
}

export interface IssueCreditNote {
  order: SalesOrder;
  lines: { reservation: Reservation; amount: number }[];
  reason: string;
  cancelReservations: boolean;
  refund: {
    method: PaymentMethod;
    currencyName: Payment['currencyName'];
    amount: number; // positive; stored as a negative payment
    batchNumber: string | null;
  } | null;
}

export interface IssueResult {
  cancelled: number;
  pendingCancellations: number;
}

@Injectable({ providedIn: 'root' })
export class CreditNoteService extends BaseService<CreditNote> {
  private reservationService = inject(ReservationService);
  private paymentService = inject(PaymentService);

  constructor() {
    super('credit-notes');
  }

  getBySalesOrder(salesOrderId: string): Observable<CreditNote[]> {
    return this.authService.userProfileState$.pipe(
      filter((profile) => !!profile?.companyId),
      take(1),
      switchMap((profile) => {
        const q = query(
          this.collection,
          where('companyId', '==', profile!.companyId),
          where('salesOrderId', '==', salesOrderId),
        );
        return collectionData(q, { idField: 'id' }) as Observable<CreditNote[]>;
      }),
    );
  }

  /**
   * Issues a credit note on a finalized order, in one batch: the credit note,
   * the order's creditedTotal, optionally the cancellation of the credited
   * reservations (late ones become pending cancellations, as usual) and
   * optionally the refund as a negative payment.
   */
  async issue(input: IssueCreditNote): Promise<IssueResult> {
    const { order } = input;
    if (order.status !== SalesOrderStatus.FINALIZED) {
      throw new Error('Credit notes are for finalized (invoiced) orders. Edit a draft order directly.');
    }
    if (!input.reason.trim()) throw new Error('Give a reason.');
    const already = creditedPerReservation(await firstValueFrom(this.getBySalesOrder(order.id)));
    const lines: CreditNoteLine[] = input.lines
      .filter((l) => l.amount > 0)
      .map((l) => {
        const left = (l.reservation.totalPrice ?? 0) - (already.get(l.reservation.id) ?? 0);
        if (l.amount > left + 0.001) {
          throw new Error(
            `Cannot credit more than ${round2(left)} for ${l.reservation.productName ?? 'a line'} (invoiced, minus earlier credit notes).`,
          );
        }
        return {
          reservationId: l.reservation.id,
          description: l.reservation.productName || l.reservation.hotelName || l.reservation.type,
          serviceDate: l.reservation.date ?? l.reservation.startDate ?? null,
          invoicedAmount: l.reservation.totalPrice ?? 0,
          amount: round2(l.amount),
        };
      });
    if (lines.length === 0) throw new Error('Credit at least one line.');
    const total = round2(lines.reduce((s, l) => s + l.amount, 0));
    const open = round2((order.totalPrice ?? 0) - (order.creditedTotal ?? 0));
    if (total > open + 0.001) throw new Error(`The credit (${total}) is more than what remains invoiced (${open}).`);

    const ref = this.newRef();
    const ops: BatchWriteOp[] = [
      this.createOp(
        {
          creditNoteNumber: -1,
          salesOrderId: order.id,
          orderNumber: order.orderNumber > 0 ? order.orderNumber : null,
          guestName: order.guestName,
          partnerName: order.partnerName,
          currencyName: order.currencyName,
          lines,
          total,
          reason: input.reason.trim(),
          issuedAt: Timestamp.now(),
        },
        ref,
      ),
      { ...this.updateOp(order.id, { creditedTotal: increment(total) }), ref: this.refIn('sales-orders', order.id) },
    ];

    const outcomes: ReservationSaveOutcome[] = [];
    if (input.cancelReservations) {
      for (const l of input.lines.filter((x) => x.amount > 0 && x.reservation.status !== ReservationStatus.CANCELLED)) {
        const prepared = await this.reservationService.prepareCancel(l.reservation);
        outcomes.push(prepared.outcome);
        ops.push(...prepared.ops);
      }
    }

    if (input.refund && input.refund.amount > 0) {
      const r = input.refund;
      const rate = await this.paymentService.rateFor(r.currencyName);
      const me = this.authService.currentUserProfile;
      ops.push({
        ...this.paymentService.createOp({
          salesOrderId: order.id,
          orderNumber: order.orderNumber > 0 ? order.orderNumber : null,
          guestName: order.guestName,
          method: r.method,
          currencyName: r.currencyName,
          amount: -round2(r.amount),
          exchangeRate: rate,
          amountBase: -round2(r.amount * rate),
          batchNumber: r.batchNumber,
          paidAt: Timestamp.now(),
          remarks: `Refund: ${input.reason.trim()}`,
          collectedBy: order.salesRepUserId ?? me?.id ?? null,
          collectedByName: order.salesRepName ?? me?.displayName ?? null,
          remittanceId: null,
          creditNoteId: ref.id,
        } as Partial<Payment>),
      });
    }

    await this.commitBatch(ops);
    return {
      cancelled: outcomes.filter((o) => o === 'APPLIED').length,
      pendingCancellations: outcomes.filter((o) => o === 'PENDING').length,
    };
  }
}
