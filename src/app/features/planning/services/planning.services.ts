import { Injectable } from '@angular/core';
import { Timestamp, collectionData, query, where } from '@angular/fire/firestore';
import { Observable, of } from 'rxjs';
import { switchMap } from 'rxjs/operators';

import { BaseService, BatchWriteOp } from '../../../core/services/base.service';
import {
  FulfillmentMode,
  Reservation,
  ReservationStatus,
} from '../../reservations/models/reservation.model';
import {
  DEFAULT_TRIP_HOURS,
  Driver,
  Guide,
  Trip,
  TripStatus,
  Vehicle,
} from '../models/planning.model';

@Injectable({ providedIn: 'root' })
export class VehicleService extends BaseService<Vehicle> {
  constructor() {
    super('vehicles');
  }
}

@Injectable({ providedIn: 'root' })
export class DriverService extends BaseService<Driver> {
  constructor() {
    super('drivers');
  }
}

@Injectable({ providedIn: 'root' })
export class GuideService extends BaseService<Guide> {
  constructor() {
    super('guides');
  }
}

/** Midnight (local) of the given day, the key trips and reservations share. */
export function dayKey(date: Date): Timestamp {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return Timestamp.fromDate(d);
}

function paxOf(r: Reservation): number {
  return r.pax?.total ?? (r.pax?.adult ?? 0) + (r.pax?.child ?? 0) + (r.pax?.infant ?? 0);
}

/** Why the reservation cannot go on `trip`, or null when it can. */
export function tripAssignProblem(r: Reservation, trip: Pick<Trip, 'date' | 'id'> & Partial<Pick<Trip, 'status'>>): string | null {
  if (trip.status && trip.status !== TripStatus.PLANNED) return 'The trip is done or cancelled';
  if (r.status === ReservationStatus.CANCELLED) return 'Reservation is cancelled';
  if (r.fulfillment?.mode !== FulfillmentMode.SELF) return 'Not assigned to own planning';
  if (r.fulfillment.tripId && r.fulfillment.tripId !== trip.id) return 'Already on another trip';
  if (!r.date || !r.date.isEqual(trip.date)) return 'Service date is not the trip date';
  return null;
}

// --- Overlap checks: one driver, vehicle or guide on two trips at the same time ---

function minutes(time: string | null | undefined): number | null {
  const m = time ? /^(\d{1,2}):(\d{2})$/.exec(time) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** [start, end) in minutes of the day, or null when the trip has no start time. */
export function tripRange(t: Pick<Trip, 'startTime' | 'endTime'>): [number, number] | null {
  const start = minutes(t.startTime);
  if (start === null) return null;
  const end = minutes(t.endTime);
  return [start, end !== null && end > start ? end : start + DEFAULT_TRIP_HOURS * 60];
}

export type TripResources = Pick<Trip, 'id' | 'startTime' | 'endTime' | 'driverId' | 'driverName' | 'vehicleId' | 'vehicleName' | 'guideId' | 'guideName'>;

/**
 * Warnings for `trip` against the other trips of the same day: the same
 * driver, vehicle or guide on overlapping trips. Trips without a start time
 * and cancelled trips are not checked.
 */
export function tripConflicts(trip: TripResources, others: Trip[]): string[] {
  const range = tripRange(trip);
  if (!range) return [];
  const warnings: string[] = [];
  for (const o of others) {
    if (o.id === trip.id || o.status === TripStatus.CANCELLED) continue;
    const r = tripRange(o);
    if (!r || !(range[0] < r[1] && r[0] < range[1])) continue;
    const label = `${o.startTime}${o.name ? ' ' + o.name : ''}`;
    if (trip.driverId && trip.driverId === o.driverId) warnings.push(`Driver ${trip.driverName} is also on the ${label} trip`);
    if (trip.vehicleId && trip.vehicleId === o.vehicleId) warnings.push(`Vehicle ${trip.vehicleName} is also on the ${label} trip`);
    if (trip.guideId && trip.guideId === o.guideId) warnings.push(`Guide ${trip.guideName} is also on the ${label} trip`);
  }
  return warnings;
}

/** Trip fields a planner edits (the trip dialog). */
export type TripDetails = Pick<
  Trip,
  | 'startTime'
  | 'endTime'
  | 'name'
  | 'vehicleId'
  | 'vehicleName'
  | 'vehicleCapacity'
  | 'driverId'
  | 'driverName'
  | 'driverPhone'
  | 'guideId'
  | 'guideName'
  | 'guidePhone'
  | 'remarks'
>;

/**
 * Trips of the own planning. Every change that touches both a trip and its
 * reservations is written in one batch, so the two never disagree.
 */
@Injectable({ providedIn: 'root' })
export class TripService extends BaseService<Trip> {
  constructor() {
    super('trips');
  }

  /** Trips of the user's company on one day (equality filters only: no composite index needed). */
  getByDate(date: Date): Observable<Trip[]> {
    return this.authService.userProfileState$.pipe(
      switchMap((profile) => {
        if (!profile?.companyId) return of([]);
        const q = query(
          this.collection,
          where('companyId', '==', profile.companyId),
          where('date', '==', dayKey(date)),
        );
        return collectionData(q, { idField: 'id' }) as Observable<Trip[]>;
      }),
    );
  }

  /** Creates a trip, optionally with reservations already on it. Returns the new id. */
  async createTrip(data: TripDetails & Pick<Trip, 'date'>, reservations: Reservation[] = []): Promise<string> {
    const ref = this.newRef();
    const trip = { ...data, id: ref.id, status: TripStatus.PLANNED } as Trip;
    for (const r of reservations) {
      const problem = tripAssignProblem(r, trip);
      if (problem) throw new Error(`${r.guestName ?? r.id}: ${problem}`);
    }
    await this.commitBatch([
      this.createOp(
        {
          ...data,
          reservationIds: reservations.map((r) => r.id),
          totalPax: reservations.reduce((sum, r) => sum + paxOf(r), 0),
          status: TripStatus.PLANNED,
        },
        ref,
      ),
      ...reservations.map((r) => this.reservationOnTripOp(r, trip)),
    ]);
    return ref.id;
  }

  /**
   * Creates several trips (e.g. accepted suggestions) with their reservations
   * in one batch: either all trips are created or none. No driver or vehicle yet.
   */
  async createTrips(
    date: Timestamp,
    drafts: { name: string | null; startTime: string | null; reservations: Reservation[] }[],
  ): Promise<void> {
    const ops: BatchWriteOp[] = [];
    for (const draft of drafts) {
      const ref = this.newRef();
      const details: TripDetails = {
        name: draft.name,
        startTime: draft.startTime,
        endTime: null,
        vehicleId: null,
        vehicleName: null,
        vehicleCapacity: null,
        driverId: null,
        driverName: null,
        driverPhone: null,
        guideId: null,
        guideName: null,
        guidePhone: null,
        remarks: null,
      };
      const trip = { ...details, date, id: ref.id, status: TripStatus.PLANNED } as Trip;
      for (const r of draft.reservations) {
        const problem = tripAssignProblem(r, trip);
        if (problem) throw new Error(`${r.guestName ?? r.id}: ${problem}`);
      }
      ops.push(
        this.createOp(
          {
            ...details,
            date,
            reservationIds: draft.reservations.map((r) => r.id),
            totalPax: draft.reservations.reduce((sum, r) => sum + paxOf(r), 0),
            status: TripStatus.PLANNED,
          },
          ref,
        ),
        ...draft.reservations.map((r) => this.reservationOnTripOp(r, trip)),
      );
    }
    await this.commitBatch(ops);
  }

  /** Puts reservations on the trip, at `index` (default: the end). */
  async addReservations(trip: Trip, reservations: Reservation[], all: Reservation[], index?: number): Promise<void> {
    const toAdd = reservations.filter((r) => !trip.reservationIds.includes(r.id));
    for (const r of toAdd) {
      const problem = tripAssignProblem(r, trip);
      if (problem) throw new Error(`${r.guestName ?? r.id}: ${problem}`);
    }
    const ids = [...trip.reservationIds];
    ids.splice(index ?? ids.length, 0, ...toAdd.map((r) => r.id));
    await this.commitBatch([
      this.updateOp(trip.id, { reservationIds: ids, totalPax: this.totalPax(ids, all) }),
      ...toAdd.map((r) => this.reservationOnTripOp(r, trip)),
    ]);
  }

  /** Takes a reservation off the trip; it goes back to "to plan". */
  async removeReservation(trip: Trip, reservationId: string, all: Reservation[]): Promise<void> {
    const ids = trip.reservationIds.filter((id) => id !== reservationId);
    const ops: BatchWriteOp[] = [
      this.updateOp(trip.id, { reservationIds: ids, totalPax: this.totalPax(ids, all) }),
    ];
    // The reservation may be gone or moved; only clear it when it still points to this trip.
    const r = all.find((x) => x.id === reservationId);
    if (r?.fulfillment?.tripId === trip.id) ops.push(this.reservationOffTripOp(r.id));
    await this.commitBatch(ops);
  }

  /** Moves a reservation from one trip to another (at `index`) in one batch. */
  async moveBetweenTrips(from: Trip, to: Trip, reservationId: string, all: Reservation[], index?: number): Promise<void> {
    const r = all.find((x) => x.id === reservationId);
    if (!r) throw new Error('Reservation not found on this day');
    const problem = tripAssignProblem({ ...r, fulfillment: { ...r.fulfillment, tripId: null } }, to);
    if (problem) throw new Error(problem);

    const fromIds = from.reservationIds.filter((id) => id !== reservationId);
    const toIds = to.reservationIds.filter((id) => id !== reservationId);
    toIds.splice(index ?? toIds.length, 0, reservationId);
    await this.commitBatch([
      this.updateOp(from.id, { reservationIds: fromIds, totalPax: this.totalPax(fromIds, all) }),
      this.updateOp(to.id, { reservationIds: toIds, totalPax: this.totalPax(toIds, all) }),
      this.reservationOnTripOp(r, to),
    ]);
  }

  /** Sets the pickup order. */
  async reorder(trip: Trip, ids: string[]): Promise<void> {
    await this.commitBatch([this.updateOp(trip.id, { reservationIds: ids })]);
  }

  /** Moves a reservation one place up (-1) or down (+1) in the pickup order. */
  async move(trip: Trip, reservationId: string, delta: -1 | 1): Promise<void> {
    const ids = [...trip.reservationIds];
    const i = ids.indexOf(reservationId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await this.reorder(trip, ids);
  }

  /** Changes trip details; a new vehicle, driver or guide is copied to its reservations. */
  async updateTrip(trip: Trip, changes: Partial<TripDetails>): Promise<void> {
    const updated = { ...trip, ...changes };
    const ops: BatchWriteOp[] = [this.updateOp(trip.id, changes)];
    if ('vehicleName' in changes || 'driverName' in changes || 'guideName' in changes) {
      for (const id of trip.reservationIds) {
        ops.push(
          this.reservationUpdateOp(id, {
            'fulfillment.vehicleName': updated.vehicleName ?? null,
            'fulfillment.driverName': updated.driverName ?? null,
            'fulfillment.guideName': updated.guideName ?? null,
          }),
        );
      }
    }
    await this.commitBatch(ops);
  }

  /** Sets the planned pickup time of one reservation (shown on the driver sheet). */
  async setPickupTime(reservationId: string, time: string | null): Promise<void> {
    await this.commitBatch([
      this.reservationUpdateOp(reservationId, { 'fulfillment.plannedPickupTime': time || null }),
    ]);
  }

  /** PLANNED → DONE: its active reservations become DONE as well. */
  async markDone(trip: Trip, all: Reservation[]): Promise<void> {
    if (trip.status !== TripStatus.PLANNED) throw new Error('Only planned trips can be marked done');
    const ops: BatchWriteOp[] = [this.updateOp(trip.id, { status: TripStatus.DONE })];
    for (const id of trip.reservationIds) {
      const r = all.find((x) => x.id === id);
      if (r?.fulfillment?.tripId === trip.id && r.status === ReservationStatus.CONFIRMED) {
        ops.push(this.reservationUpdateOp(id, { status: ReservationStatus.DONE }));
      }
    }
    await this.commitBatch(ops);
  }

  /** DONE or CANCELLED → PLANNED. Reservations marked done go back to confirmed. */
  async reopen(trip: Trip, all: Reservation[]): Promise<void> {
    if (trip.status === TripStatus.PLANNED) return;
    const ops: BatchWriteOp[] = [this.updateOp(trip.id, { status: TripStatus.PLANNED })];
    if (trip.status === TripStatus.DONE) {
      for (const id of trip.reservationIds) {
        const r = all.find((x) => x.id === id);
        if (r?.fulfillment?.tripId === trip.id && r.status === ReservationStatus.DONE) {
          ops.push(this.reservationUpdateOp(id, { status: ReservationStatus.CONFIRMED }));
        }
      }
    }
    await this.commitBatch(ops);
  }

  /**
   * PLANNED → CANCELLED, e.g. a vehicle breakdown. The trip stays as a record
   * (driver, vehicle, time); its reservations go back to "to plan".
   */
  async cancelTrip(trip: Trip, all: Reservation[]): Promise<void> {
    if (trip.status !== TripStatus.PLANNED) throw new Error('Only planned trips can be cancelled');
    const ops: BatchWriteOp[] = [
      this.updateOp(trip.id, { status: TripStatus.CANCELLED, reservationIds: [], totalPax: 0 }),
    ];
    for (const id of trip.reservationIds) {
      const r = all.find((x) => x.id === id);
      if (r?.fulfillment?.tripId === trip.id) ops.push(this.reservationOffTripOp(id));
    }
    await this.commitBatch(ops);
  }

  /** Deletes the trip; its reservations go back to "to plan". */
  async deleteTrip(trip: Trip, all: Reservation[]): Promise<void> {
    const ops: BatchWriteOp[] = [{ kind: 'delete', ref: this.ref(trip.id), data: {} }];
    for (const id of trip.reservationIds) {
      const r = all.find((x) => x.id === id);
      if (r?.fulfillment?.tripId === trip.id) ops.push(this.reservationOffTripOp(id));
    }
    await this.commitBatch(ops);
  }

  // --- Reservation side of a trip ---

  private totalPax(ids: string[], all: Reservation[]): number {
    return ids.reduce((sum, id) => {
      const r = all.find((x) => x.id === id);
      return sum + (r && r.status !== ReservationStatus.CANCELLED ? paxOf(r) : 0);
    }, 0);
  }

  private reservationOnTripOp(
    r: Reservation,
    trip: Pick<Trip, 'id' | 'startTime' | 'vehicleName' | 'driverName'> & Partial<Pick<Trip, 'guideName'>>,
  ): BatchWriteOp {
    return this.reservationUpdateOp(r.id, {
      'fulfillment.tripId': trip.id,
      'fulfillment.vehicleName': trip.vehicleName ?? null,
      'fulfillment.driverName': trip.driverName ?? null,
      'fulfillment.guideName': trip.guideName ?? null,
      'fulfillment.plannedPickupTime':
        r.fulfillment?.plannedPickupTime ?? r.pickupTime ?? trip.startTime ?? null,
    });
  }

  private reservationOffTripOp(reservationId: string): BatchWriteOp {
    return this.reservationUpdateOp(reservationId, {
      'fulfillment.tripId': null,
      'fulfillment.vehicleName': null,
      'fulfillment.driverName': null,
      'fulfillment.guideName': null,
    });
  }

  /** An update of a reservation document (planning fields only, not a DMC change request). */
  private reservationUpdateOp(reservationId: string, data: Record<string, unknown>): BatchWriteOp {
    const op = this.updateOp(reservationId, data);
    return { ...op, ref: this.refIn('reservations', reservationId) };
  }
}
