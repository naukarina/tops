import { Injectable, inject } from '@angular/core';
import {
  DocumentReference,
  QueryConstraint,
  Timestamp,
  collectionData,
  documentId,
  limit,
  query,
  where,
} from '@angular/fire/firestore';
import { Observable, combineLatest, firstValueFrom, of } from 'rxjs';
import { distinctUntilChanged, filter, map, switchMap, take } from 'rxjs/operators';

import { SalesOrder, SalesOrderStatus } from '../models/sales-order.model';
import { searchKeyFor, searchKeys } from '../../../core/utils/search-keys';
import { downPaymentProblem } from '../utils/down-payment.util';
import {
  SalesOrderSearch,
  filterSalesOrders,
  maxSearchEnd,
  typedOrderNumber,
} from '../utils/sales-order-search.util';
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

export interface SalesOrderSearchResult {
  orders: SalesOrder[];
  capped: boolean; // the read limit was reached: more orders may match
}

/** How many orders one file ref or guest name search reads at most. */
const TEXT_SEARCH_LIMIT = 300;
/** Firestore accepts at most 30 ids in one query. */
const IDS_PER_QUERY = 30;

@Injectable({
  providedIn: 'root',
})
export class SalesOrderService extends BaseService<SalesOrder> {
  private reservationService = inject(ReservationService);

  constructor() {
    super('sales-orders');
  }

  /**
   * Orders found by the search bar of the list. Reads only the matching orders,
   * never the whole collection. The date searches need the composite indexes of
   * firestore.indexes.json; the text searches use `searchKeys`.
   */
  search(search: SalesOrderSearch): Observable<SalesOrderSearchResult> {
    return this.searchQuery(search).pipe(
      map(({ orders, capped }) => ({ orders: filterSalesOrders(orders, search), capped })),
    );
  }

  private searchQuery(search: SalesOrderSearch): Observable<SalesOrderSearchResult> {
    const none = of({ orders: [], capped: false });
    const all = (orders$: Observable<SalesOrder[]>) => orders$.pipe(map((orders) => ({ orders, capped: false })));

    switch (search.type) {
      case 'orderNumber': {
        const orderNumber = typedOrderNumber(search.text);
        return orderNumber ? all(this.companyQuery(where('orderNumber', '==', orderNumber))) : none;
      }
      case 'fileRef':
      case 'guestName': {
        const key = searchKeyFor(search.text);
        if (!key) return none;
        return this.companyQuery(where('searchKeys', 'array-contains', key), limit(TEXT_SEARCH_LIMIT)).pipe(
          map((orders) => ({ orders, capped: orders.length >= TEXT_SEARCH_LIMIT })),
        );
      }
    }

    if (!search.from || !search.to) return none;
    const from = new Date(search.from);
    from.setHours(0, 0, 0, 0);
    const to = new Date(Math.min(search.to.getTime(), maxSearchEnd(search.type, from).getTime()));
    to.setHours(23, 59, 59, 999);
    const inPeriod = (field: string) => [
      where(field, '>=', Timestamp.fromDate(from)),
      where(field, '<=', Timestamp.fromDate(to)),
    ];

    switch (search.type) {
      case 'arrival':
        return all(this.companyQuery(...inPeriod('guestArrivalDate')));
      case 'departure':
        return all(this.companyQuery(...inPeriod('guestDepartureDate')));
      case 'created':
        return all(this.companyQuery(...inPeriod('createdAt')));
      case 'partner':
        return search.partnerId
          ? all(this.companyQuery(where('partnerId', '==', search.partnerId), ...inPeriod('guestArrivalDate')))
          : none;
      case 'activityDate':
        return all(
          this.reservationService.getByDateRange(from, to).pipe(
            map((reservations) => [...new Set(reservations.map((r) => r.salesOrderId).filter(Boolean))].sort()),
            // A change to a reservation does not read the orders again.
            distinctUntilChanged((a, b) => a.join() === b.join()),
            switchMap((ids) => this.getByIds(ids)),
          ),
        );
    }
  }

  private getByIds(ids: string[]): Observable<SalesOrder[]> {
    if (ids.length === 0) return of([]);
    const parts: Observable<SalesOrder[]>[] = [];
    for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
      parts.push(this.companyQuery(where(documentId(), 'in', ids.slice(i, i + IDS_PER_QUERY))));
    }
    return combineLatest(parts).pipe(map((lists) => lists.flat()));
  }

  /** Orders of the user's company (the Firestore rules require that filter). */
  private companyQuery(...constraints: QueryConstraint[]): Observable<SalesOrder[]> {
    return this.authService.userProfileState$.pipe(
      filter((profile) => !!profile?.companyId),
      take(1),
      switchMap((profile) => {
        const q = query(this.collection, where('companyId', '==', profile!.companyId), ...constraints);
        return collectionData(q, { idField: 'id' }) as Observable<SalesOrder[]>;
      }),
    );
  }

  // Every write keeps searchKeys in step with the guest name and file ref.

  override add(item: SalesOrder) {
    return super.add(withSearchKeys(item) as SalesOrder);
  }

  override update(id: string, item: Partial<SalesOrder>) {
    return super.update(id, withSearchKeys(item));
  }

  override createOp(item: Partial<SalesOrder>, ref?: DocumentReference): BatchWriteOp {
    return super.createOp(withSearchKeys(item), ref);
  }

  override updateOp(id: string, item: Partial<SalesOrder> | Record<string, unknown>): BatchWriteOp {
    return super.updateOp(id, withSearchKeys(item as Partial<SalesOrder>));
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
   * DRAFT → SEMI_FINALIZED: the booking is confirmed and waits for a down
   * payment of `amount` (order currency). Also changes the down payment of an
   * order that is already semi-finalized. The order stays editable.
   */
  async semiFinalize(order: SalesOrder, amount: number, dueDate: Date | null): Promise<void> {
    if (order.status !== SalesOrderStatus.DRAFT && order.status !== SalesOrderStatus.SEMI_FINALIZED) {
      throw new Error('Only draft orders can be semi-finalized');
    }
    if (order.cancellation) throw new Error('The order is cancelled');
    const reservations = await firstValueFrom(this.reservationService.getBySalesOrder(order.id));
    if (!reservations.some((r) => r.status !== ReservationStatus.CANCELLED)) {
      throw new Error('The order has no reservations');
    }
    const problem = downPaymentProblem(amount, order.totalPrice ?? 0);
    if (problem) throw new Error(problem);

    const profile = this.authService.currentUserProfile!;
    await this.commitBatch([
      this.updateOp(order.id, {
        status: SalesOrderStatus.SEMI_FINALIZED,
        downPayment: {
          amount: Math.round(amount * 100) / 100,
          dueDate: dueDate ? Timestamp.fromDate(dueDate) : null,
          setAt: Timestamp.now(),
          setBy: profile.id,
          setByName: profile.displayName,
        },
      }),
    ]);
  }

  /** SEMI_FINALIZED → DRAFT. The down payment asked is kept, to be offered again. */
  async backToDraft(order: SalesOrder): Promise<void> {
    if (order.status !== SalesOrderStatus.SEMI_FINALIZED) throw new Error('Only semi-finalized orders go back to draft');
    await this.commitBatch([this.updateOp(order.id, { status: SalesOrderStatus.DRAFT })]);
  }

  /**
   * FINALIZED → DRAFT (or SEMI_FINALIZED when it asked a down payment) so it can be changed again.
   * TODO: refuse once an invoice exists; corrections then go through a credit note.
   */
  async reopen(order: SalesOrder): Promise<void> {
    if (order.status !== SalesOrderStatus.FINALIZED) throw new Error('Only finalized orders can be reopened');
    if (order.groupInvoiceId) {
      throw new Error('The order is on a grouped invoice. Remove it from the draft (or cancel the invoice) first.');
    }
    await this.commitBatch([
      this.updateOp(order.id, {
        status: order.downPayment ? SalesOrderStatus.SEMI_FINALIZED : SalesOrderStatus.DRAFT,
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

/** Adds searchKeys when the write sets both texts (other partial writes leave them as they are). */
function withSearchKeys<T extends Partial<SalesOrder>>(item: T): T & { searchKeys?: string[] } {
  if (!('guestName' in item && 'fileRef' in item)) return item;
  return { ...item, searchKeys: searchKeys(item.guestName, item.fileRef) };
}
