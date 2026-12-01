import { Timestamp } from '@angular/fire/firestore';
import { BaseDocument } from '../../../core/models/base-document.model';

/** A vehicle of the company's own fleet. */
export interface Vehicle extends BaseDocument {
  name: string; // e.g. "Minibus 3"
  plateNumber: string | null;
  vehicleCategoryId: string | null;
  vehicleCategoryName: string | null;
  capacity: number; // guest seats
  isActive: boolean;
  remarks: string | null;
}

/** A driver of the company. */
export interface Driver extends BaseDocument {
  name: string;
  phone: string | null;
  licenseNumber: string | null;
  defaultVehicleId: string | null; // preselected when creating a trip for this driver
  isActive: boolean;
  remarks: string | null;
}

/** A guide of the company (excursions, meet & greet). */
export interface Guide extends BaseDocument {
  name: string;
  phone: string | null;
  languages: string[]; // e.g. ['EN', 'FR', 'DE']
  isActive: boolean;
  remarks: string | null;
}

export enum TripStatus {
  PLANNED = 'PLANNED',
  DONE = 'DONE',
  CANCELLED = 'CANCELLED',
}

/**
 * One run of one vehicle with one driver on one day, carrying one or more
 * reservations that the company plans itself (fulfillment.mode = SELF).
 * The order of `reservationIds` is the pickup order on the driver sheet.
 * Each reservation points back with fulfillment.tripId and carries its
 * planned pickup time, driver and vehicle names.
 */
export interface Trip extends BaseDocument {
  date: Timestamp; // service day, 00:00 local time (same convention as reservation.date)
  startTime: string | null; // 'HH:mm'
  endTime: string | null; // 'HH:mm'; unset = startTime + DEFAULT_TRIP_HOURS for overlap checks
  name: string | null; // optional label, e.g. "North arrivals"

  vehicleId: string | null;
  vehicleName: string | null;
  vehicleCapacity: number | null;

  driverId: string | null;
  driverName: string | null;
  driverPhone: string | null;

  guideId: string | null;
  guideName: string | null;
  guidePhone: string | null;

  reservationIds: string[]; // in pickup order
  totalPax: number;

  status: TripStatus;
  remarks: string | null;
}

/** Assumed trip length when no end time is set (overlap checks only). */
export const DEFAULT_TRIP_HOURS = 2;

export const TRIP_STATUS_LABELS: Record<TripStatus, string> = {
  [TripStatus.PLANNED]: 'Planned',
  [TripStatus.DONE]: 'Done',
  [TripStatus.CANCELLED]: 'Cancelled',
};
