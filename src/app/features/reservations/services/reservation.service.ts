import { Injectable, inject } from '@angular/core';
import {
  Timestamp,
  addDoc,
  collection,
  collectionData,
  doc,
  getDoc,
  query,
  updateDoc,
  where,
} from '@angular/fire/firestore';
import {
  SalesOrder,
  SalesOrderStatus,
} from '../../sales-orders/models/sales-order.model';
import { Observable, firstValueFrom, of } from 'rxjs';
import { filter, map, switchMap, take } from 'rxjs/operators';

import { BaseService } from '../../../core/services/base.service';
import { CompanyService } from '../../../core/services/company.service';
import {
  DEFAULT_RESERVATION_CONFIRMATION_POLICY,
  ReservationConfirmationPolicy,
} from '../../../core/models/company.model';
import { ProductService } from '../../products/services/product.service';
import { Product } from '../../products/models/product.model';
import {
  dispatchProblem,
  initialFulfillment,
  isAssigned,
  needsDispatch,
  newFulfillment,
  reassignProblem,
  SupplierRef,
} from '../utils/reservation-fulfillment.util';
import {
  FulfillmentMode,
  Reservation,
  ReservationChange,
  ReservationChangeStatus,
  ReservationChangeType,
  ReservationStatus,
} from '../models/reservation.model';
import {
  ChangeRequester,
  diffReservation,
  hasPendingChange,
  needsConfirmation,
  newChange,
  patchesEqual,
} from '../utils/reservation-change.util';

/** What happened to a save or cancel. */
export type ReservationSaveOutcome = 'APPLIED' | 'PENDING' | 'UNCHANGED';

/** A decided change, as stored in `reservations/{id}/changes`. */
export interface ReservationChangeRecord extends ReservationChange {
  reservationId: string;
  companyId: string;
}

@Injectable({
  providedIn: 'root',
})
export class ReservationService extends BaseService<Reservation> {
  private companyService = inject(CompanyService);
  private productService = inject(ProductService);

  constructor() {
    super('reservations');
  }

  getBySalesOrder(salesOrderId: string): Observable<Reservation[]> {
    // The companyId filter is required by the Firestore rules (lists must be limited to the own company).
    return this.authService.userProfileState$.pipe(
      filter((profile) => !!profile?.companyId),
      take(1),
      switchMap((profile) => {
        const q = query(
          this.collection,
          where('companyId', '==', profile!.companyId),
          where('salesOrderId', '==', salesOrderId),
        );
        return collectionData(q, { idField: 'id' }) as Observable<Reservation[]>;
      }),
    );
  }

  /**
   * Reservations of the user's company with a change waiting for confirmation.
   * Needs a composite index on (companyId, pendingChange.status).
   */
  getPending(): Observable<Reservation[]> {
    return this.authService.userProfileState$.pipe(
      switchMap((profile) => {
        if (!profile?.companyId) return of([]);
        const q = query(
          this.collection,
          where('companyId', '==', profile.companyId),
          where('pendingChange.status', '==', ReservationChangeStatus.PENDING),
        );
        return collectionData(q, { idField: 'id' }) as Observable<Reservation[]>;
      }),
    );
  }

  /**
   * Creates or updates a reservation. Inside the late-change window (or for
   * products that always need confirmation) a create is stored as REQUESTED
   * and an update is stored as a pending patch, leaving the confirmed values
   * untouched.
   *
   * `original` is the reservation as last loaded from Firestore (null for new).
   */
  async saveReservation(
    original: Reservation | null,
    edited: Reservation,
  ): Promise<ReservationSaveOutcome> {
    const by = this.requester();
    const products = await this.products(original, edited);
    const fulfillment = original?.id
      ? original.fulfillment
      : initialFulfillment(edited, products.find((p) => p.id === edited.productId) ?? null, by);
    const decision = needsConfirmation({
      original,
      edited,
      policy: await this.policy(),
      userRoles: this.authService.currentUserProfile?.roles ?? [],
      alwaysRequiresConfirmation: products.some((p) => !!p.alwaysRequiresConfirmation),
      isAssigned: isAssigned({ fulfillment }),
    });

    // --- New reservation ---
    if (!original?.id) {
      const { id, ...data } = edited;
      await this.add({
        ...data,
        fulfillment,
        status: decision.required ? ReservationStatus.REQUESTED : ReservationStatus.CONFIRMED,
        pendingChange: decision.required
          ? newChange(ReservationChangeType.CREATE, null, decision.reason, by)
          : null,
      } as Reservation);
      return decision.required ? 'PENDING' : 'APPLIED';
    }

    // `edited` starts from the proposed values (see withPendingChange), so the
    // diff against the confirmed values is the complete new proposal.
    const patch = diffReservation(original, edited);
    const pending = hasPendingChange(original) ? original.pendingChange! : null;

    // A pending create is not live yet: edit its fields directly, it stays a request.
    if (pending?.type === ReservationChangeType.CREATE) {
      if (Object.keys(patch).length === 0) return 'UNCHANGED';
      await this.update(original.id, patch);
      return 'PENDING';
    }

    if (Object.keys(patch).length === 0) {
      // Edited back to the confirmed values: withdraw the open update request.
      if (pending?.type === ReservationChangeType.UPDATE) {
        await this.decide(original, ReservationChangeStatus.DENIED, 'Withdrawn by requester');
        return 'APPLIED';
      }
      return 'UNCHANGED';
    }

    if (pending?.type === ReservationChangeType.UPDATE && patchesEqual(pending.patch, patch)) {
      return 'PENDING';
    }

    // --- Update ---
    if (!decision.required && !pending) {
      await this.update(original.id, patch);
      return 'APPLIED';
    }

    // One open request per reservation: a new proposal replaces a pending update or cancel.
    await this.update(original.id, {
      pendingChange: newChange(
        ReservationChangeType.UPDATE,
        patch,
        decision.reason ?? pending?.reason ?? null,
        by,
      ),
    });
    return 'PENDING';
  }

  /**
   * Cancels a reservation. Never deletes a saved reservation: a cancellation
   * inside the window becomes a pending CANCEL. Withdrawing a pending create
   * cancels it directly, as it was never confirmed.
   */
  async cancelReservation(reservation: Reservation): Promise<ReservationSaveOutcome> {
    if (reservation.status === ReservationStatus.CANCELLED) return 'UNCHANGED';

    if (reservation.pendingChange?.type === ReservationChangeType.CREATE && hasPendingChange(reservation)) {
      await this.decide(reservation, ReservationChangeStatus.DENIED, 'Withdrawn by requester');
      return 'APPLIED';
    }

    const products = await this.products(reservation, null);
    const decision = needsConfirmation({
      original: reservation,
      edited: null,
      policy: await this.policy(),
      userRoles: this.authService.currentUserProfile?.roles ?? [],
      alwaysRequiresConfirmation: products.some((p) => !!p.alwaysRequiresConfirmation),
      isAssigned: isAssigned(reservation),
    });

    if (!decision.required) {
      await this.update(reservation.id, {
        status: ReservationStatus.CANCELLED,
        pendingChange: null,
      });
      return 'APPLIED';
    }

    await this.update(reservation.id, {
      pendingChange: newChange(ReservationChangeType.CANCEL, null, decision.reason, this.requester()),
    });
    return 'PENDING';
  }

  /**
   * Accepts or denies the pending change: applies it (or not), clears
   * `pendingChange` and keeps the decided change in the history subcollection.
   *
   * TODO: move into a Cloud Function and restrict it to the supplier/approver
   * role with Firestore rules; any user can call it from the browser for now.
   */
  async decide(
    reservation: Reservation,
    decisionStatus: ReservationChangeStatus.ACCEPTED | ReservationChangeStatus.DENIED,
    note: string | null = null,
  ): Promise<void> {
    const change = reservation.pendingChange;
    if (!change || change.status !== ReservationChangeStatus.PENDING) return;

    const accepted = decisionStatus === ReservationChangeStatus.ACCEPTED;
    const by = this.requester();
    const decided: ReservationChange = {
      ...change,
      status: decisionStatus,
      decidedAt: Timestamp.now(),
      decidedBy: by.id,
      decidedByName: by.name,
      decisionNote: note,
    };

    const update: Partial<Reservation> = { pendingChange: null };
    switch (change.type) {
      case ReservationChangeType.CREATE:
        update.status = accepted ? ReservationStatus.CONFIRMED : ReservationStatus.CANCELLED;
        break;
      case ReservationChangeType.UPDATE:
        if (accepted) Object.assign(update, change.patch ?? {});
        break;
      case ReservationChangeType.CANCEL:
        if (accepted) update.status = ReservationStatus.CANCELLED;
        break;
    }

    await this.addHistory(reservation, decided);
    await this.update(reservation.id, update);

    if (update.status === ReservationStatus.CANCELLED) {
      await this.completeOrderCancellationIfDone(reservation.salesOrderId);
    }
  }

  /**
   * A sales order whose cancellation was requested becomes CANCELLED once
   * every one of its reservations is cancelled (late ones only after the
   * supplier accepted). Returns true when the order is (now) cancelled.
   */
  async completeOrderCancellationIfDone(salesOrderId: string | null | undefined): Promise<boolean> {
    if (!salesOrderId) return false;
    const orderRef = doc(this.firestore, 'sales-orders', salesOrderId);
    const order = (await getDoc(orderRef)).data() as SalesOrder | undefined;
    if (!order?.cancellation) return false;
    if (order.cancellation.completedAt) return true;

    const reservations = await firstValueFrom(this.getBySalesOrder(salesOrderId));
    if (reservations.some((r) => r.status !== ReservationStatus.CANCELLED)) return false;

    await updateDoc(orderRef, {
      status: SalesOrderStatus.CANCELLED,
      'cancellation.completedAt': Timestamp.now(),
      updatedAt: new Date(),
    });
    return true;
  }

  getHistory(reservationId: string): Observable<ReservationChangeRecord[]> {
    const ref = collection(this.firestore, this.collectionName, reservationId, 'changes');
    return collectionData(ref, { idField: 'id' }) as Observable<ReservationChangeRecord[]>;
  }

  private async addHistory(reservation: Reservation, change: ReservationChange): Promise<void> {
    const parent = doc(this.firestore, this.collectionName, reservation.id);
    const record: ReservationChangeRecord = {
      ...change,
      reservationId: reservation.id,
      companyId: reservation.companyId,
    };
    await addDoc(collection(parent, 'changes'), record);
  }

  private requester(): ChangeRequester {
    const profile = this.authService.currentUserProfile;
    if (!profile) throw new Error('User not logged in or profile not loaded');
    return { id: profile.id, name: profile.displayName };
  }

  private async policy(): Promise<ReservationConfirmationPolicy> {
    const companyId = this.authService.currentUserProfile?.companyId;
    if (!companyId) return DEFAULT_RESERVATION_CONFIRMATION_POLICY;
    const company = await firstValueFrom(this.companyService.get(companyId));
    return company?.reservationConfirmation ?? DEFAULT_RESERVATION_CONFIRMATION_POLICY;
  }

  /** The products of the original and the edited reservation (deduplicated). */
  private async products(
    original: Reservation | null,
    edited: Reservation | null,
  ): Promise<Product[]> {
    const ids = [...new Set([original?.productId, edited?.productId].filter((id): id is string => !!id))];
    const products = await Promise.all(ids.map((id) => firstValueFrom(this.productService.get(id))));
    return products.filter((p): p is Product => !!p);
  }

  /**
   * Reservations of the user's company with a service date between `from` and
   * `to` (both days included). Accommodation has no `date`, so it is not included.
   * Needs a composite index on (companyId, date).
   */
  getByDateRange(from: Date, to: Date): Observable<Reservation[]> {
    const start = new Date(from);
    start.setHours(0, 0, 0, 0);
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);

    return this.authService.userProfileState$.pipe(
      switchMap((profile) => {
        if (!profile?.companyId) return of([]);
        const q = query(
          this.collection,
          where('companyId', '==', profile.companyId),
          where('date', '>=', Timestamp.fromDate(start)),
          where('date', '<=', Timestamp.fromDate(end)),
        );
        return collectionData(q, { idField: 'id' }) as Observable<Reservation[]>;
      }),
    );
  }

  // --- Dispatch: who plans the reservation ---

  /**
   * Reservations of the user's company that still need someone to plan them.
   * Needs a composite index on (companyId, fulfillment.mode). Reservations
   * saved before fulfillment existed have no mode and do not show up here.
   */
  getUnassigned(): Observable<Reservation[]> {
    return this.authService.userProfileState$.pipe(
      switchMap((profile) => {
        if (!profile?.companyId) return of([]);
        const q = query(
          this.collection,
          where('companyId', '==', profile.companyId),
          where('fulfillment.mode', '==', FulfillmentMode.UNASSIGNED),
        );
        return collectionData(q, { idField: 'id' }) as Observable<Reservation[]>;
      }),
      map((reservations) =>
        reservations.filter((r) => r.status !== ReservationStatus.CANCELLED && needsDispatch(r)),
      ),
    );
  }

  /**
   * Hands the reservation to our own planning or to a supplier (or back to
   * UNASSIGNED). Refused while it sits on a trip or is already sent to a supplier.
   */
  async assignFulfillment(
    reservation: Reservation,
    mode: FulfillmentMode,
    supplier: SupplierRef | null = null,
    extensionData: { key: string; data: unknown } | null = null,
  ): Promise<void> {
    const problem = reassignProblem(reservation);
    if (problem) throw new Error(problem);
    if (mode !== FulfillmentMode.UNASSIGNED) {
      const dispatch = dispatchProblem(reservation);
      if (dispatch) throw new Error(dispatch);
    }
    if (mode === FulfillmentMode.SUPPLIER && !supplier?.id) {
      throw new Error('Choose a supplier');
    }
    const update: Partial<Reservation> = {
      fulfillment: newFulfillment(mode, supplier, this.requester()),
    };
    if (extensionData) {
      // Written by the extension that performed the assignment; the core never reads it.
      update.extensions = { ...(reservation.extensions ?? {}), [extensionData.key]: extensionData.data };
    }
    await this.update(reservation.id, update);
  }
}
