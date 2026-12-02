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

import { BaseService, BatchWriteOp } from '../../../core/services/base.service';
import { CompanyService } from '../../../core/services/company.service';
import { ExtensionService } from '../../../core/extension-points/extension.service';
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
  Fulfillment,
  FulfillmentMode,
  ReservationItemChoice,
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

/** A save or cancel worked out but not written yet (see prepareSave / prepareCancel). */
export interface PreparedReservationWrite {
  outcome: ReservationSaveOutcome;
  ops: BatchWriteOp[];
}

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
  private extensionService = inject(ExtensionService);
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
    const prepared = await this.prepareSave(original, edited);
    await this.commitBatch(prepared.ops);
    return prepared.outcome;
  }

  /**
   * Works out what saving `edited` means (see saveReservation) and returns the
   * writes instead of performing them, so a caller can commit them together
   * with other documents in one batch. Reads (products, company policy) happen here.
   */
  async prepareSave(original: Reservation | null, edited: Reservation): Promise<PreparedReservationWrite> {
    const by = this.requester();
    const products = await this.products(original, edited);
    let fulfillment: Fulfillment = original?.fulfillment as Fulfillment;
    if (!original?.id) {
      const product = products.find((p) => p.id === edited.productId) ?? null;
      const needsDispatch = await this.extensionService.productNeedsDispatch(product);
      fulfillment = initialFulfillment(edited, product, by, needsDispatch);
    }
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
      const op = this.createOp({
        ...data,
        fulfillment,
        status: decision.required ? ReservationStatus.REQUESTED : ReservationStatus.CONFIRMED,
        pendingChange: decision.required
          ? newChange(ReservationChangeType.CREATE, null, decision.reason, by)
          : null,
      } as Partial<Reservation>);
      return { outcome: decision.required ? 'PENDING' : 'APPLIED', ops: [op] };
    }

    // `edited` starts from the proposed values (see withPendingChange), so the
    // diff against the confirmed values is the complete new proposal.
    const patch = diffReservation(original, edited);
    const pending = hasPendingChange(original) ? original.pendingChange! : null;

    // A pending create is not live yet: edit its fields directly, it stays a request.
    if (pending?.type === ReservationChangeType.CREATE) {
      if (Object.keys(patch).length === 0) return { outcome: 'UNCHANGED', ops: [] };
      return { outcome: 'PENDING', ops: [this.updateOp(original.id, patch)] };
    }

    if (Object.keys(patch).length === 0) {
      // Edited back to the confirmed values: withdraw the open update request.
      if (pending?.type === ReservationChangeType.UPDATE) {
        return {
          outcome: 'APPLIED',
          ops: this.decideOps(original, ReservationChangeStatus.DENIED, 'Withdrawn by requester').ops,
        };
      }
      return { outcome: 'UNCHANGED', ops: [] };
    }

    if (pending?.type === ReservationChangeType.UPDATE && patchesEqual(pending.patch, patch)) {
      return { outcome: 'PENDING', ops: [] };
    }

    // --- Update ---
    if (!decision.required && !pending) {
      return { outcome: 'APPLIED', ops: [this.updateOp(original.id, patch)] };
    }

    // One open request per reservation: a new proposal replaces a pending update or cancel.
    return {
      outcome: 'PENDING',
      ops: [
        this.updateOp(original.id, {
          pendingChange: newChange(
            ReservationChangeType.UPDATE,
            patch,
            decision.reason ?? pending?.reason ?? null,
            by,
          ),
        }),
      ],
    };
  }

  /**
   * Cancels a reservation. Never deletes a saved reservation: a cancellation
   * inside the window becomes a pending CANCEL. Withdrawing a pending create
   * cancels it directly, as it was never confirmed.
   */
  async cancelReservation(reservation: Reservation): Promise<ReservationSaveOutcome> {
    const prepared = await this.prepareCancel(reservation);
    await this.commitBatch(prepared.ops);
    return prepared.outcome;
  }

  /** The writes of cancelReservation, for committing together with other documents. */
  async prepareCancel(reservation: Reservation): Promise<PreparedReservationWrite> {
    if (reservation.status === ReservationStatus.CANCELLED) return { outcome: 'UNCHANGED', ops: [] };

    if (reservation.pendingChange?.type === ReservationChangeType.CREATE && hasPendingChange(reservation)) {
      return {
        outcome: 'APPLIED',
        ops: this.decideOps(reservation, ReservationChangeStatus.DENIED, 'Withdrawn by requester').ops,
      };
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
      return {
        outcome: 'APPLIED',
        ops: [this.updateOp(reservation.id, { status: ReservationStatus.CANCELLED, pendingChange: null })],
      };
    }

    return {
      outcome: 'PENDING',
      ops: [
        this.updateOp(reservation.id, {
          pendingChange: newChange(ReservationChangeType.CANCEL, null, decision.reason, this.requester()),
        }),
      ],
    };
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
    const { ops, cancels } = this.decideOps(reservation, decisionStatus, note);
    // History entry and reservation update are written together.
    await this.commitBatch(ops);
    if (cancels) {
      await this.completeOrderCancellationIfDone(reservation.salesOrderId);
    }
  }

  /**
   * The writes of a decision: the history entry plus the reservation update.
   * `cancels` tells whether the decision leaves the reservation cancelled.
   */
  private decideOps(
    reservation: Reservation,
    decisionStatus: ReservationChangeStatus.ACCEPTED | ReservationChangeStatus.DENIED,
    note: string | null,
  ): { ops: BatchWriteOp[]; cancels: boolean } {
    const change = reservation.pendingChange;
    if (!change || change.status !== ReservationChangeStatus.PENDING) return { ops: [], cancels: false };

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

    const record: ReservationChangeRecord = {
      ...decided,
      reservationId: reservation.id,
      companyId: reservation.companyId,
    };
    const historyRef = doc(collection(this.firestore, this.collectionName, reservation.id, 'changes'));
    return {
      ops: [{ kind: 'set', ref: historyRef, data: record }, this.updateOp(reservation.id, update)],
      cancels: update.status === ReservationStatus.CANCELLED,
    };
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

  /**
   * Writes operational fields (e.g. meeting, departure letter) on several
   * reservations in one batch. Not for DMC-editable fields: those go through
   * saveReservation so late changes are confirmed.
   */
  async patchMany(updates: { id: string; data: Partial<Reservation> | Record<string, unknown> }[]): Promise<void> {
    await this.commitBatch(updates.map((u) => this.updateOp(u.id, u.data)));
  }

  // --- Item choices: which real item replaces each virtual item ---

  /**
   * Sets the chosen real item per virtual item on several reservations in one
   * batch. `decisions` maps a virtual item id to the chosen real item, or to
   * null to clear the choice; virtual items not in the map are left as they are,
   * as are reservations whose product does not contain that virtual item.
   * Planning data, not a DMC change: no confirmation is needed.
   */
  async setItemChoices(
    targets: { reservation: Reservation; virtualItems: { id: string; name: string }[] }[],
    decisions: Map<string, { id: string; name: string; partnerId: string | null; partnerName: string | null; costOn: (d: Date | null) => number | null } | null>,
  ): Promise<number> {
    const by = this.requester();
    const ops: BatchWriteOp[] = [];
    for (const { reservation, virtualItems } of targets) {
      const choices = [...(reservation.itemChoices ?? [])];
      let changed = false;
      for (const v of virtualItems) {
        if (!decisions.has(v.id)) continue;
        const chosen = decisions.get(v.id) ?? null;
        const i = choices.findIndex((c) => c.virtualItemId === v.id);
        if (chosen === null) {
          if (i >= 0) {
            choices.splice(i, 1);
            changed = true;
          }
          continue;
        }
        if (i >= 0 && choices[i].itemId === chosen.id) continue;
        const choice: ReservationItemChoice = {
          virtualItemId: v.id,
          virtualItemName: v.name,
          itemId: chosen.id,
          itemName: chosen.name,
          partnerId: chosen.partnerId,
          partnerName: chosen.partnerName,
          unitCost: chosen.costOn(reservation.date ? reservation.date.toDate() : null),
          chosenAt: Timestamp.now(),
          chosenBy: by.id,
          chosenByName: by.name,
        };
        if (i >= 0) choices[i] = choice;
        else choices.push(choice);
        changed = true;
      }
      if (changed) ops.push(this.updateOp(reservation.id, { itemChoices: choices }));
    }
    await this.commitBatch(ops);
    return ops.length;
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
