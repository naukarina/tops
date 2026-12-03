import { Timestamp } from '@angular/fire/firestore';
import { BaseDocument } from '../../../core/models/base-document.model';

export type FlightDirection = 'ARRIVAL' | 'DEPARTURE';

/** 0 = Sunday … 6 = Saturday (same as Date.getDay()). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * One scheduled flight: a flight number on one weekday, at one time, during
 * one validity period. A schedule line valid in several periods becomes
 * several flights. Used to fill flight number and time on reservations.
 */
export interface Flight extends BaseDocument {
  season: string; // e.g. "WINTER 2026/27"
  direction: FlightDirection; // ARRIVAL = lands here, DEPARTURE = leaves from here
  weekday: Weekday;
  flightNumber: string; // "MK015"
  airline: string; // "AIR MAURITIUS"
  time: string; // 'HH:mm', local time at this airport
  route: string; // other airport: origin of arrivals, destination of departures ("CDG")
  aircraft: string | null; // "359"
  validFrom: Timestamp; // first day (00:00 local)
  validTo: Timestamp; // last day (00:00 local), inclusive
  source: 'IMPORT' | 'MANUAL';
  remarks: string | null;
}

/** A flight before it is saved (import preview / edit form). */
export type FlightDraft = Omit<Flight, keyof BaseDocument | 'validFrom' | 'validTo'> & {
  validFrom: Date;
  validTo: Date;
};
