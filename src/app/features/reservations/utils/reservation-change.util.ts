import { Timestamp } from '@angular/fire/firestore';

import { ReservationConfirmationPolicy } from '../../../core/models/company.model';
import {
  RESERVATION_EDITABLE_FIELDS,
  Reservation,
  ReservationChange,
  ReservationChangeStatus,
  ReservationChangeType,
  ReservationPatch,
  ReservationStatus,
} from '../models/reservation.model';

const HOUR_MS = 60 * 60 * 1000;

/**
 * The moment the service starts: the service date (or accommodation start)
 * plus the pickup or flight time when known. Null when there is no date yet.
 */
export function serviceStart(r: Pick<Reservation, 'date' | 'startDate' | 'pickupTime' | 'flightTime'>): Date | null {
  const day = r.date ?? r.startDate;
  if (!day) return null;
  const start = day.toDate();
  const time = r.pickupTime || r.flightTime;
  const match = time ? /^(\d{1,2}):(\d{2})$/.exec(time) : null;
  if (match) {
    start.setHours(Number(match[1]), Number(match[2]), 0, 0);
  }
  return start;
}

export interface ConfirmationInput {
  original: Reservation | null; // null for a new reservation
  edited: Reservation | null; // null for a cancellation
  policy: ReservationConfirmationPolicy;
  userRoles: string[];
  alwaysRequiresConfirmation: boolean; // from the product of the original or edited reservation
  isAssigned: boolean; // someone (own planning or a supplier) already plans this reservation
  now?: Date;
}

export interface ConfirmationDecision {
  required: boolean;
  reason: string | null;
}

/**
 * Decides whether a create, update or cancel takes effect immediately or must
 * wait for the supplier's confirmation. A change is late when either the old
 * or the new service start falls inside the policy window, so moving a
 * booking out of (or into) the window both count.
 *
 * Runs in the browser for now; the same function should run in the
 * saveReservation Cloud Function once it exists, so it cannot be bypassed.
 */
export function needsConfirmation(input: ConfirmationInput): ConfirmationDecision {
  const { original, edited, policy, userRoles, alwaysRequiresConfirmation } = input;
  const now = input.now ?? new Date();

  // Creating, changing or cancelling a service that has already taken place
  // (or started) always needs confirmation: it affects costs and invoicing,
  // whoever planned it, whatever the user's role or the window setting.
  // Both the confirmed and the new start count, so moving a booking into the past is covered too.
  const hasPassed = (r: Reservation | null) => {
    const start = r ? serviceStart(r) : null;
    return !!start && start.getTime() <= now.getTime();
  };
  if (hasPassed(original) || hasPassed(edited)) {
    return { required: true, reason: 'Service date has passed' };
  }

  // Nobody plans it yet, so there is nobody who has to confirm.
  if (!input.isAssigned) {
    return { required: false, reason: null };
  }

  if (alwaysRequiresConfirmation) {
    return { required: true, reason: 'Product always requires confirmation' };
  }

  const autoAccept = (policy.autoAcceptRoles ?? []).some((role) => userRoles.includes(role));
  if (autoAccept || policy.lateChangeWindowHours <= 0) {
    return { required: false, reason: null };
  }

  const windowEnd = now.getTime() + policy.lateChangeWindowHours * HOUR_MS;
  const isLate = (r: Reservation | null) => {
    const start = r ? serviceStart(r) : null;
    return !!start && start.getTime() < windowEnd;
  };

  if (isLate(original) || isLate(edited)) {
    return { required: true, reason: `Within ${policy.lateChangeWindowHours}h of service` };
  }
  return { required: false, reason: null };
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Timestamp && b instanceof Timestamp) return a.isEqual(b);
  if (a instanceof Timestamp || b instanceof Timestamp) return false;
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Only the editable fields that differ between the confirmed and the edited reservation. */
export function diffReservation(original: Reservation, edited: Reservation): ReservationPatch {
  const patch: Record<string, unknown> = {};
  for (const field of RESERVATION_EDITABLE_FIELDS) {
    if (!sameValue(original[field], edited[field])) {
      patch[field] = edited[field] ?? null;
    }
  }
  return patch as ReservationPatch;
}

export interface ChangeRequester {
  id: string;
  name: string;
}

export function newChange(
  type: ReservationChangeType,
  patch: ReservationPatch | null,
  reason: string | null,
  by: ChangeRequester,
): ReservationChange {
  return {
    type,
    status: ReservationChangeStatus.PENDING,
    patch,
    reason,
    requestedAt: Timestamp.now(),
    requestedBy: by.id,
    requestedByName: by.name,
    decidedAt: null,
    decidedBy: null,
    decidedByName: null,
    decisionNote: null,
  };
}

/** True when two patches propose exactly the same values. */
export function patchesEqual(a: ReservationPatch | null, b: ReservationPatch | null): boolean {
  const keysA = Object.keys(a ?? {});
  const keysB = Object.keys(b ?? {});
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) =>
    sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}

/**
 * The reservation as it would look if the pending change were accepted.
 * Used to show proposed values next to the confirmed ones.
 */
export function withPendingChange(r: Reservation): Reservation {
  const change = r.pendingChange;
  if (!change || change.status !== ReservationChangeStatus.PENDING) return r;
  switch (change.type) {
    case ReservationChangeType.CREATE:
      return { ...r, status: ReservationStatus.CONFIRMED };
    case ReservationChangeType.UPDATE:
      return { ...r, ...(change.patch ?? {}) };
    case ReservationChangeType.CANCEL:
      return { ...r, status: ReservationStatus.CANCELLED };
  }
}

/** True for reservations that count towards the sales order total. */
export function isBillable(r: Reservation): boolean {
  return r.status !== ReservationStatus.CANCELLED;
}

export function hasPendingChange(r: Reservation): boolean {
  return r.pendingChange?.status === ReservationChangeStatus.PENDING;
}
