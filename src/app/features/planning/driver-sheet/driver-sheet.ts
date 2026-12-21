import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { CompanySettingsService } from '../../../core/services/company-settings.service';
import {
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationStatus,
} from '../../reservations/models/reservation.model';
import { ReservationService } from '../../reservations/services/reservation.service';
import { addOnsLabel } from '../../add-ons/utils/add-on.util';
import { Trip, TripStatus } from '../models/planning.model';
import { TripService } from '../services/planning.services';

interface SheetStop {
  no: number;
  time: string;
  reservation: Reservation;
  typeLabel: string;
}

interface SheetTrip {
  trip: Trip;
  stops: SheetStop[];
  pax: number;
}

interface DriverGroup {
  driverName: string;
  driverPhone: string | null;
  trips: SheetTrip[];
}

/** "2026-12-04" → local midnight. */
function parseDay(value: string | null): Date {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
}

/**
 * Printable driver sheet: one page per driver with their trips of the day in
 * pickup order. Query params: date (yyyy-MM-dd), and optionally tripId or driverId.
 */
@Component({
  selector: 'app-driver-sheet',
  standalone: true,
  imports: [CommonModule, RouterModule, MatButtonModule, MatIconModule],
  templateUrl: './driver-sheet.html',
  styleUrls: ['./driver-sheet.scss'],
})
export class DriverSheetComponent {
  private route = inject(ActivatedRoute);
  private tripService = inject(TripService);
  private reservationService = inject(ReservationService);

  companyName$ = inject(CompanySettingsService).company$.pipe(map((c) => c?.name ?? ''));

  vm$ = this.route.queryParamMap.pipe(
    switchMap((params) => {
      const date = parseDay(params.get('date'));
      const tripId = params.get('tripId');
      const driverId = params.get('driverId');
      return combineLatest([
        this.tripService.getByDate(date),
        this.reservationService.getByDateRange(date, date),
      ]).pipe(
        map(([trips, reservations]) => ({
          date,
          groups: this.build(
            trips.filter((t) => (!tripId || t.id === tripId) && (!driverId || t.driverId === driverId)),
            reservations,
          ),
        })),
      );
    }),
  );

  print(): void {
    window.print();
  }

  readonly addOnsLabel = addOnsLabel;

  paxLabel(r: Reservation): string {
    return `${r.pax?.adult ?? 0} A · ${r.pax?.child ?? 0} C · ${r.pax?.infant ?? 0} I`;
  }

  private build(trips: Trip[], reservations: Reservation[]): DriverGroup[] {
    const byId = new Map(reservations.map((r) => [r.id, r]));
    const groups = new Map<string, DriverGroup>();

    const sorted = trips
      .filter((t) => t.status !== TripStatus.CANCELLED)
      .sort((a, b) => (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99'));
    for (const trip of sorted) {
      const stops: SheetStop[] = trip.reservationIds
        .map((id) => byId.get(id))
        .filter(
          (r): r is Reservation =>
            !!r && r.status !== ReservationStatus.CANCELLED && r.fulfillment?.tripId === trip.id,
        )
        .map((r, i) => ({
          no: i + 1,
          time: r.fulfillment?.plannedPickupTime || r.pickupTime || trip.startTime || '',
          reservation: r,
          typeLabel: RESERVATION_TYPE_LABELS[r.type] ?? r.type,
        }));
      const pax = stops.reduce((s, st) => s + (st.reservation.pax?.total ?? 0), 0);

      const key = trip.driverId ?? `none-${trip.id}`;
      const group = groups.get(key) ?? {
        driverName: trip.driverName ?? 'No driver assigned',
        driverPhone: trip.driverPhone ?? null,
        trips: [],
      };
      group.trips.push({ trip, stops, pax });
      groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => a.driverName.localeCompare(b.driverName));
  }
}
