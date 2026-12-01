import { Timestamp } from '@angular/fire/firestore';
import { BaseDocument } from '../../../core/models/base-document.model';
import { CurrencyName } from '../../../core/models/currency.model';
import { ItemCategory } from '../../items/models/item.model';

export enum ReservationType {
  ARRIVAL = 'ARRIVAL',
  DEPARTURE = 'DEPARTURE',
  INTER = 'INTER',
  SHUTTLE = 'SHUTTLE',
  EXCURSION = 'EXCURSION',
  ACCOMMODATION = 'ACCOMMODATION',
}

export interface ReservationPax {
  adult: number | null;
  child: number | null;
  infant: number | null;
  total: number | null;
}

/**
 * Lifecycle of a reservation. A late create waits in REQUESTED until the
 * supplier (e.g. the planning company) confirms it.
 */
export enum ReservationStatus {
  REQUESTED = 'REQUESTED',
  CONFIRMED = 'CONFIRMED',
  CANCELLED = 'CANCELLED',
  NO_SHOW = 'NO_SHOW',
  DONE = 'DONE',
}

export const RESERVATION_STATUS_LABELS: Record<ReservationStatus, string> = {
  [ReservationStatus.REQUESTED]: 'Requested',
  [ReservationStatus.CONFIRMED]: 'Confirmed',
  [ReservationStatus.CANCELLED]: 'Cancelled',
  [ReservationStatus.NO_SHOW]: 'No show',
  [ReservationStatus.DONE]: 'Done',
};

export enum ReservationChangeType {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  CANCEL = 'CANCEL',
}

export enum ReservationChangeStatus {
  PENDING = 'PENDING',
  ACCEPTED = 'ACCEPTED',
  DENIED = 'DENIED',
}

/**
 * Fields a DMC user may change on a reservation. Everything else is either
 * system-owned (ids, audit fields, status) or owned by the supplier.
 */
export const RESERVATION_EDITABLE_FIELDS = [
  'type',
  'guestId',
  'guestName',
  'tourOperatorId',
  'date',
  'flightNumber',
  'flightTime',
  'pickupTime',
  'fromLocation',
  'toLocation',
  'productId',
  'productName',
  'qty',
  'pax',
  'unitPrice',
  'priceOverridden',
  'totalPrice',
  'currencyName',
  'hotelName',
  'startDate',
  'endDate',
  'accommodationId',
  'remarks',
] as const;

export type ReservationEditableField = (typeof RESERVATION_EDITABLE_FIELDS)[number];
export type ReservationPatch = Partial<Pick<Reservation, ReservationEditableField>>;

/**
 * A change that needs the supplier's confirmation before it takes effect.
 * While PENDING, the reservation's live fields keep the confirmed values and
 * the proposed values wait in `patch`. Decided changes are moved to the
 * `reservations/{id}/changes` subcollection and `pendingChange` is cleared.
 */
export interface ReservationChange {
  type: ReservationChangeType;
  status: ReservationChangeStatus;
  patch: ReservationPatch | null; // UPDATE only
  reason: string | null; // why confirmation was needed, e.g. 'Within 48h of service'
  requestedAt: Timestamp;
  requestedBy: string;
  requestedByName: string;
  decidedAt: Timestamp | null;
  decidedBy: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
}

/** Who plans and carries out the service. */
export enum FulfillmentMode {
  UNASSIGNED = 'UNASSIGNED', // waiting for dispatch
  SELF = 'SELF', // planned by the DMC in its own planning module
  SUPPLIER = 'SUPPLIER', // planned by another company (planning company, hotel, excursion supplier)
}

export const FULFILLMENT_MODE_LABELS: Record<FulfillmentMode, string> = {
  [FulfillmentMode.UNASSIGNED]: 'Not assigned',
  [FulfillmentMode.SELF]: 'Own planning',
  [FulfillmentMode.SUPPLIER]: 'Supplier',
};

export type FulfillmentSyncStatus = 'NOT_SENT' | 'SENT' | 'ACKNOWLEDGED' | 'FAILED';

export interface Fulfillment {
  mode: FulfillmentMode;
  supplierId: string | null; // partner id (SUPPLIER only)
  supplierName: string | null;
  assignedAt: Timestamp | null;
  assignedBy: string | null;
  assignedByName: string | null;

  // SELF: set by the planning module
  tripId: string | null;

  // SUPPLIER: sync with the supplier's system (bridge / API)
  syncStatus: FulfillmentSyncStatus | null;
  externalRef: string | null; // the supplier's id for this job

  // Planning result, from our own trip or the supplier's status webhook
  plannedPickupTime: string | null; // 'HH:mm'
  driverName: string | null;
  vehicleName: string | null;
  guideName?: string | null;
}

/** Reservation types that need planning and therefore go through dispatch. */
export const DISPATCH_TYPES: ReservationType[] = [
  ReservationType.ARRIVAL,
  ReservationType.DEPARTURE,
  ReservationType.INTER,
  ReservationType.SHUTTLE,
  ReservationType.EXCURSION,
];

export interface Reservation extends BaseDocument {
  salesOrderId: string;
  type: ReservationType;

  status: ReservationStatus;
  pendingChange: ReservationChange | null; // at most one open change at a time
  fulfillment: Fulfillment;

  // Denormalized guest (from the Sales Order)
  guestId: string | null;
  guestName: string | null;
  tourOperatorId: string | null;

  date: Timestamp | null; // service date (accommodation uses startDate/endDate)
  flightNumber: string | null; // ARRIVAL/DEPARTURE only
  flightTime: string | null; // 'HH:mm'
  pickupTime: string | null; // 'HH:mm'
  fromLocation: string | null; // 'AIRPORT' default for ARRIVAL
  toLocation: string | null; // 'AIRPORT' default for DEPARTURE

  // Product + pricing (not used for ACCOMMODATION)
  productId: string | null;
  productName: string | null;
  qty: number; // default 1
  pax: ReservationPax | null;
  unitPrice: number; // auto from pricelist, overridable
  priceOverridden: boolean; // true once the user edits the price manually
  totalPrice: number; // unitPrice * qty
  currencyName: CurrencyName;

  // ACCOMMODATION only
  hotelName: string | null;
  startDate: Timestamp | null;
  endDate: Timestamp | null;
  accommodationId: string | null; // optional link to an existing accommodations doc (future)

  remarks: string | null;
}

/**
 * Maps a reservation type to the product categories whose products are
 * eligible for that type. ACCOMMODATION has no product and is omitted.
 */
export const RESERVATION_TYPE_CATEGORIES: Record<ReservationType, ItemCategory[]> = {
  [ReservationType.ARRIVAL]: [ItemCategory.AIRPORT_TRANSFER],
  [ReservationType.DEPARTURE]: [ItemCategory.AIRPORT_TRANSFER],
  [ReservationType.INTER]: [ItemCategory.INTER_HOTEL_TRANSFER],
  [ReservationType.SHUTTLE]: [ItemCategory.SHUTTLE],
  [ReservationType.EXCURSION]: [
    ItemCategory.EXCURSION,
    ItemCategory.EXCURSION_TRANSFER,
    ItemCategory.CAR_RENTAL,
  ],
  [ReservationType.ACCOMMODATION]: [],
};

export const RESERVATION_TYPE_LABELS: Record<ReservationType, string> = {
  [ReservationType.ARRIVAL]: 'Arrival',
  [ReservationType.DEPARTURE]: 'Departure',
  [ReservationType.INTER]: 'Inter-hotel',
  [ReservationType.SHUTTLE]: 'Shuttle',
  [ReservationType.EXCURSION]: 'Excursion',
  [ReservationType.ACCOMMODATION]: 'Accommodation',
};
