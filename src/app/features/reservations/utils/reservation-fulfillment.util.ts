import { Timestamp } from '@angular/fire/firestore';

import { Product } from '../../products/models/product.model';
import {
  DISPATCH_TYPES,
  Fulfillment,
  FulfillmentMode,
  Reservation,
  ReservationType,
} from '../models/reservation.model';

export interface Assigner {
  id: string;
  name: string;
}

export interface SupplierRef {
  id: string | null;
  name: string | null;
}

export function newFulfillment(
  mode: FulfillmentMode,
  supplier: SupplierRef | null = null,
  by: Assigner | null = null,
): Fulfillment {
  const assigned = mode !== FulfillmentMode.UNASSIGNED;
  return {
    mode,
    supplierId: mode === FulfillmentMode.SUPPLIER ? (supplier?.id ?? null) : null,
    supplierName: mode === FulfillmentMode.SUPPLIER ? (supplier?.name ?? null) : null,
    assignedAt: assigned ? Timestamp.now() : null,
    assignedBy: assigned ? (by?.id ?? null) : null,
    assignedByName: assigned ? (by?.name ?? null) : null,
    tripId: null,
    syncStatus: mode === FulfillmentMode.SUPPLIER ? 'NOT_SENT' : null,
    externalRef: null,
    plannedPickupTime: null,
    driverName: null,
    vehicleName: null,
  };
}

/**
 * Fulfillment of a new reservation:
 * 1. accommodation goes to the hotel;
 * 2. the product's own default (Product.defaultFulfillment), if set;
 * 3. products an enabled extension can hand to its supplier (e.g. paired with
 *    an ATS product) wait on the Dispatch page;
 * 4. everything else goes straight to own planning.
 */
export function initialFulfillment(
  r: Pick<Reservation, 'type' | 'hotelName'>,
  product: Product | null,
  by: Assigner,
  needsDispatch = false,
): Fulfillment {
  if (r.type === ReservationType.ACCOMMODATION) {
    return newFulfillment(FulfillmentMode.SUPPLIER, { id: null, name: r.hotelName }, by);
  }
  const preset = product?.defaultFulfillment;
  if (preset?.mode === 'SELF') {
    return newFulfillment(FulfillmentMode.SELF, null, by);
  }
  if (preset?.mode === 'SUPPLIER') {
    return newFulfillment(
      FulfillmentMode.SUPPLIER,
      { id: preset.supplierId ?? null, name: preset.supplierName ?? null },
      by,
    );
  }
  if (needsDispatch) return newFulfillment(FulfillmentMode.UNASSIGNED);
  return newFulfillment(FulfillmentMode.SELF, null, by);
}

/** Reservations saved before fulfillment existed count as not assigned. */
export function fulfillmentMode(r: Pick<Reservation, 'fulfillment'>): FulfillmentMode {
  return r.fulfillment?.mode ?? FulfillmentMode.UNASSIGNED;
}

export function isAssigned(r: Pick<Reservation, 'fulfillment'> | null): boolean {
  return !!r && fulfillmentMode(r) !== FulfillmentMode.UNASSIGNED;
}

export function needsDispatch(r: Reservation): boolean {
  return DISPATCH_TYPES.includes(r.type) && !isAssigned(r);
}

/** Why the reservation cannot be dispatched yet, or null when it can. */
export function dispatchProblem(r: Reservation): string | null {
  if (!r.date) return 'Service date missing';
  if (r.type === ReservationType.ARRIVAL || r.type === ReservationType.DEPARTURE) {
    if (!r.flightNumber) return 'Flight number missing';
    if (!r.flightTime) return 'Flight time missing';
    if (!/^\d{1,2}:\d{2}$/.test(r.flightTime)) return 'Flight time must be HH:mm';
  }
  if (r.type === ReservationType.ARRIVAL && !r.toLocation) return 'Drop-off location missing';
  if (r.type === ReservationType.DEPARTURE && !r.fromLocation) return 'Pickup location missing';
  return null;
}

/**
 * Why the planner cannot be changed right now, or null when it can.
 * A planned trip must be undone first; a job already sent to a supplier must
 * be cancelled there first (the supplier sync does that once it exists).
 */
export function reassignProblem(r: Reservation): string | null {
  const f = r.fulfillment;
  if (!f) return null;
  if (f.mode === FulfillmentMode.SELF && f.tripId) return 'Remove it from its trip first';
  if (f.mode === FulfillmentMode.SUPPLIER && (f.syncStatus === 'SENT' || f.syncStatus === 'ACKNOWLEDGED')) {
    return `Already sent to ${f.supplierName ?? 'the supplier'}; cancel it there first`;
  }
  return null;
}

export function plannedByLabel(r: Pick<Reservation, 'fulfillment'>): string {
  const f = r.fulfillment;
  switch (fulfillmentMode(r)) {
    case FulfillmentMode.SELF:
      return 'Own planning';
    case FulfillmentMode.SUPPLIER:
      return f?.supplierName || 'Supplier';
    default:
      return 'Not assigned';
  }
}
